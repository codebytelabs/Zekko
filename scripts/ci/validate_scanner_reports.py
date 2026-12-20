#!/usr/bin/env python3
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Validate zekko-scan CycloneDX 1.6 CBOM and SARIF 2.1.0 outputs against pinned schemas."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

from jsonschema import Draft7Validator
from referencing import Registry, Resource

SCHEMA_DIR = Path(__file__).resolve().parent / "schemas"

PINNED_SHA256: dict[str, str] = {
    "bom-1.6.schema.json": "3e92dddbc30cf7f6a02b80f0942b1a4cfd4fb1c26f1dfc4310afa9d613cafb93",
    "jsf-0.82.schema.json": "8bae002c25e723db7ee1f26afde680ae1a2b1a8f6b4b4b0fd65dc3becb090aae",
    "sarif-schema-2.1.0.json": "c3b4bb2d6093897483348925aaa73af03b3e3f4bd4ca38cef26dcb4212a2682e",
    "spdx.schema.json": "baa9d3bd1ed57b6751b0887edead6b5063ff53ff7429cf85d476c6c94af0166e",
}

EXPECTED_LAUNCH_FIXTURE_FINDINGS: set[tuple[str, str, str]] = {
    ("ZK-DEP-CLS-002", "Cargo.toml:7", "k256"),
    ("ZK-DEP-CLS-002", "package.json:6", "@noble/secp256k1"),
    ("ZK-EXP-SECP256K1-001", "src/auth.ts:6", "secp256k1"),
    ("ZK-EXP-SECP256K1-001", "src/lib.rs:5", "secp256k1"),
}


def verify_and_load_schema(filename: str) -> dict[str, Any]:
    path = SCHEMA_DIR / filename
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    expected = PINNED_SHA256[filename]
    if digest != expected:
        raise ValueError(
            f"schema checksum mismatch for {filename}: expected {expected}, got {digest}"
        )
    return json.loads(raw.decode("utf-8"))


def build_cyclonedx_validator() -> Draft7Validator:
    bom_schema = verify_and_load_schema("bom-1.6.schema.json")
    spdx_schema = verify_and_load_schema("spdx.schema.json")
    jsf_schema = verify_and_load_schema("jsf-0.82.schema.json")

    registry = Registry()
    for name, data in (
        ("bom-1.6.schema.json", bom_schema),
        ("spdx.schema.json", spdx_schema),
        ("jsf-0.82.schema.json", jsf_schema),
    ):
        res = Resource.from_contents(data)
        registry = registry.with_resource(name, res)
        registry = registry.with_resource(f"http://cyclonedx.org/schema/{name}", res)

    return Draft7Validator(bom_schema, registry=registry)


def build_sarif_validator() -> Draft7Validator:
    sarif_schema = verify_and_load_schema("sarif-schema-2.1.0.json")
    return Draft7Validator(sarif_schema)


def format_errors(validator: Draft7Validator, doc: Any) -> list[str]:
    errors = sorted(validator.iter_errors(doc), key=lambda e: list(e.path))
    return [f"{'/'.join(str(p) for p in e.path) or '<root>'}: {e.message}" for e in errors]


def extract_cbom_findings(doc: dict[str, Any]) -> set[tuple[str, str, str]]:
    found: set[tuple[str, str, str]] = set()
    for comp in doc.get("components", []):
        algo = comp.get("name", "")
        props = {p.get("name"): p.get("value") for p in comp.get("properties", [])}
        rule_id = props.get("zekko:findingId")
        loc = props.get("zekko:location")
        if rule_id and loc:
            found.add((rule_id, loc, algo))
    return found


def extract_sarif_findings(doc: dict[str, Any]) -> tuple[set[tuple[str, str, str]], list[str]]:
    found: set[tuple[str, str, str]] = set()
    location_errors: list[str] = []
    for run in doc.get("runs", []):
        for res in run.get("results", []):
            rule_id = res.get("ruleId", "")
            algo = res.get("properties", {}).get("algorithm", "")
            locations = res.get("locations", [])
            if not locations:
                location_errors.append(f"{rule_id}: missing location")
                continue
            phys = locations[0].get("physicalLocation", {})
            uri = phys.get("artifactLocation", {}).get("uri", "")
            start_line = phys.get("region", {}).get("startLine")
            if not uri or uri.startswith("/") or ".." in uri or "\\" in uri or ":" in uri:
                location_errors.append(f"{rule_id}: non-relative or invalid URI '{uri}'")
            if not isinstance(start_line, int) or start_line < 1:
                location_errors.append(f"{rule_id}: missing or invalid startLine '{start_line}'")
            else:
                found.add((rule_id, f"{uri}:{start_line}", algo))
    return found, location_errors


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate zekko-scan CycloneDX 1.6 CBOM and SARIF 2.1.0 outputs."
    )
    parser.add_argument("--cbom", type=Path, help="Path to CycloneDX 1.6 CBOM JSON report")
    parser.add_argument("--sarif", type=Path, help="Path to SARIF 2.1.0 JSON report")
    parser.add_argument(
        "--expect-fixture",
        action="store_true",
        help="Assert the launch-repo fixture's exact known findings appear in both reports",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Verify that an unrelated valid JSON object ({}) fails both schema validators",
    )
    args = parser.parse_args()

    cdx_validator = build_cyclonedx_validator()
    sarif_validator = build_sarif_validator()

    if args.self_test:
        empty_cdx_errors = format_errors(cdx_validator, {})
        empty_sarif_errors = format_errors(sarif_validator, {})
        if not empty_cdx_errors:
            print("FAIL: self-test expected {} to fail CycloneDX 1.6 validation", file=sys.stderr)
            return 1
        if not empty_sarif_errors:
            print("FAIL: self-test expected {} to fail SARIF 2.1.0 validation", file=sys.stderr)
            return 1
        print(
            f"OK: self-test rejected unrelated JSON {{}} "
            f"(CycloneDX errors={len(empty_cdx_errors)}, SARIF errors={len(empty_sarif_errors)})"
        )

    cbom_findings: set[tuple[str, str, str]] | None = None
    sarif_findings: set[tuple[str, str, str]] | None = None

    if args.cbom:
        cbom_doc = json.loads(args.cbom.read_text(encoding="utf-8"))
        cdx_errors = format_errors(cdx_validator, cbom_doc)
        if cdx_errors:
            print(f"FAIL: CycloneDX 1.6 validation failed for {args.cbom}:", file=sys.stderr)
            for err in cdx_errors[:20]:
                print(f"  - {err}", file=sys.stderr)
            return 1
        cbom_findings = extract_cbom_findings(cbom_doc)
        print(f"OK: {args.cbom} matches pinned CycloneDX 1.6 schema ({len(cbom_findings)} findings)")

    if args.sarif:
        sarif_doc = json.loads(args.sarif.read_text(encoding="utf-8"))
        sarif_errors = format_errors(sarif_validator, sarif_doc)
        if sarif_errors:
            print(f"FAIL: SARIF 2.1.0 validation failed for {args.sarif}:", file=sys.stderr)
            for err in sarif_errors[:20]:
                print(f"  - {err}", file=sys.stderr)
            return 1
        sarif_findings, loc_errors = extract_sarif_findings(sarif_doc)
        if loc_errors:
            print(f"FAIL: SARIF location assertions failed for {args.sarif}:", file=sys.stderr)
            for err in loc_errors[:20]:
                print(f"  - {err}", file=sys.stderr)
            return 1
        print(f"OK: {args.sarif} matches pinned SARIF 2.1.0 schema ({len(sarif_findings)} findings)")

    if args.expect_fixture:
        if cbom_findings is None or sarif_findings is None:
            print("FAIL: --expect-fixture requires both --cbom and --sarif", file=sys.stderr)
            return 1
        if cbom_findings != EXPECTED_LAUNCH_FIXTURE_FINDINGS:
            print(
                f"FAIL: CBOM findings mismatch\n  expected: {sorted(EXPECTED_LAUNCH_FIXTURE_FINDINGS)}\n  actual:   {sorted(cbom_findings)}",
                file=sys.stderr,
            )
            return 1
        if sarif_findings != EXPECTED_LAUNCH_FIXTURE_FINDINGS:
            print(
                f"FAIL: SARIF findings mismatch\n  expected: {sorted(EXPECTED_LAUNCH_FIXTURE_FINDINGS)}\n  actual:   {sorted(sarif_findings)}",
                file=sys.stderr,
            )
            return 1
        print("OK: both CBOM and SARIF contain exact pinned launch-repo fixture evidence")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
