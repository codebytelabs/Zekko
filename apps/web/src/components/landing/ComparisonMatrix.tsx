// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

interface BenchmarkRow {
  scheme: string;
  role: string;
  publicKeyBytes: string;
  signatureBytes: string;
  nativeVerifyUs: string;
  wasmVerifyUs: string;
  typeLabel: 'Classical' | 'ML-DSA' | 'Hybrid';
}

const BENCHMARK_ROWS: readonly BenchmarkRow[] = [
  {
    scheme: 'Ed25519',
    role: 'Classical baseline',
    publicKeyBytes: '32 B',
    signatureBytes: '64 B',
    nativeVerifyUs: '26.89 µs',
    wasmVerifyUs: '—',
    typeLabel: 'Classical',
  },
  {
    scheme: 'Secp256k1Ecdsa',
    role: 'Classical baseline (canonical low-S)',
    publicKeyBytes: '33 B',
    signatureBytes: '64 B',
    nativeVerifyUs: '39.26 µs',
    wasmVerifyUs: '—',
    typeLabel: 'Classical',
  },
  {
    scheme: 'MlDsa65',
    role: 'NIST FIPS 204 Cat 3 parameter set',
    publicKeyBytes: '1,952 B',
    signatureBytes: '3,309 B',
    nativeVerifyUs: '88.01 µs',
    wasmVerifyUs: '—',
    typeLabel: 'ML-DSA',
  },
  {
    scheme: 'HybridEd25519MlDsa65',
    role: 'Ed25519 + ML-DSA-65 envelope',
    publicKeyBytes: '1,984 B',
    signatureBytes: '3,373 B',
    nativeVerifyUs: '114.63 µs',
    wasmVerifyUs: '162.00 µs',
    typeLabel: 'Hybrid',
  },
  {
    scheme: 'HybridSecp256k1MlDsa65',
    role: 'secp256k1 + ML-DSA-65 envelope',
    publicKeyBytes: '1,985 B',
    signatureBytes: '3,373 B',
    nativeVerifyUs: '126.95 µs',
    wasmVerifyUs: '304.00 µs',
    typeLabel: 'Hybrid',
  },
];

export function ComparisonMatrix(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-surface py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Measured signature sizes and verification timings
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-secondary sm:text-base">
              Criterion native benchmarks (<code className="text-ink-primary">rustc 1.100.1</code>)
              and Node.js <code className="text-ink-primary">v22.20.0</code> WASM
              timings from{' '}
              <code className="text-ink-primary">docs/BENCHMARKS_PQ.md</code> on{' '}
              <strong className="font-medium text-ink-primary">
                Apple M3 Pro (11 cores, 18 GiB RAM, macOS 15.6.1)
              </strong>
              . Measurements cover standalone signature verification only, not
              consensus, finality, network TPS, or audit evidence.
            </p>
          </div>
          <Link
            href="/playground"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary hover:underline"
          >
            <span>Try browser verification</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-8 overflow-x-auto rounded-md border border-hairline bg-void">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface font-mono text-xs text-ink-secondary">
                <th className="px-4 py-3 font-medium">Scheme</th>
                <th className="px-4 py-3 font-medium">Parameter Role</th>
                <th className="px-4 py-3 text-right font-medium">Public Key</th>
                <th className="px-4 py-3 text-right font-medium">Signature</th>
                <th className="px-4 py-3 text-right font-medium">
                  Native Verify
                </th>
                <th className="px-4 py-3 text-right font-medium">
                  WASM Verify
                </th>
                <th className="px-4 py-3 font-medium">Category</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {BENCHMARK_ROWS.map((row) => (
                <tr key={row.scheme} className="hover:bg-surface/60">
                  <td className="px-4 py-3.5 font-mono text-xs font-semibold text-ink-primary">
                    {row.scheme}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-ink-secondary">
                    {row.role}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                    {row.publicKeyBytes}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                    {row.signatureBytes}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                    {row.nativeVerifyUs}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                    {row.wasmVerifyUs}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-block rounded-xs border px-2 py-0.5 font-mono text-xs ${
                        row.typeLabel === 'Hybrid'
                          ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                          : row.typeLabel === 'ML-DSA'
                            ? 'border-brand-primary/40 bg-brand-primary-subtle text-brand-primary'
                            : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                      }`}
                    >
                      {row.typeLabel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
