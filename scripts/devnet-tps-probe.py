#!/usr/bin/env python3
"""
Zekko devnet throughput probe.

Reports three distinct, frequently-conflated numbers:

  - faucet_submit_rps     : rate at which the RPC accepts faucet calls
                            (does NOT mean txs were confirmed)
  - master_to_sender_seconds : wall time to serially fund N senders from a
                            single master wallet (one block per sender,
                            because each tx must spend the previous change)
  - parallel_submit_rps   : rate at which the RPC accepts N parallel
                            transfer calls (RPC ingress only)
  - confirmed_tps         : N transfers / wall_seconds_until_all_confirmed
                            ^^^ this is the only honest "TPS" number ^^^

Why master + split? Parallel `devnet_faucet` calls all reference the same
faucet-pool UTXO, so only one wins per block. To get N senders each with
their own UTXO, we faucet a master once, then serially split from master
to N senders. Once every sender has a fresh UTXO, the N transfers can run
in parallel without conflicting.

Stdlib only. Hard-capped via HARD_TIMEOUT_SEC so the probe can never hang.

Usage:
    python3 scripts/devnet-tps-probe.py
    SENDERS=10 python3 scripts/devnet-tps-probe.py
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import os
import sys
import time
import urllib.request

URL = os.environ.get("ZEKKO_RPC", "http://localhost:26657")
SENDERS = int(os.environ.get("SENDERS", "8"))
MASTER_FUND_ZEK = int(os.environ.get("MASTER_FUND_ZEK", str(10**21)))   # 1000 ZKO
PER_SENDER_ZEK = int(os.environ.get("PER_SENDER_ZEK", str(2 * 10**18)))  # 2 ZKO
TRANSFER_ZEK = int(os.environ.get("TRANSFER_ZEK", str(5 * 10**17)))      # 0.5 ZKO
FEE_ZEK = int(os.environ.get("FEE_ZEK", str(10**15)))                    # 0.001 ZKO
HARD_TIMEOUT_SEC = int(os.environ.get("HARD_TIMEOUT_SEC", "180"))
BLOCK_TIME_MS = int(os.environ.get("BLOCK_TIME_MS", "3000"))


def rpc(method: str, params=None, timeout: float = 8.0):
    payload = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    ).encode()
    req = urllib.request.Request(
        URL, data=payload, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = json.loads(resp.read().decode())
    if "error" in body:
        raise RuntimeError(f"{method}: {body['error']}")
    return body["result"]


def get_balance(addr: str) -> int:
    return int(rpc("balance", {"address": addr})["balance_zek"])


def wait_balance_at_least(addr: str, value: int, t_total_start: float,
                          per_call_timeout: float = 30.0) -> bool:
    start = time.time()
    while time.time() - start < per_call_timeout:
        if time.time() - t_total_start > HARD_TIMEOUT_SEC:
            return False
        try:
            if get_balance(addr) >= value:
                return True
        except Exception:
            pass
        time.sleep(0.4)
    return False


def main() -> int:
    t0 = time.time()
    out: dict = {
        "config": {
            "url": URL,
            "senders": SENDERS,
            "master_fund_zek": str(MASTER_FUND_ZEK),
            "per_sender_zek": str(PER_SENDER_ZEK),
            "transfer_zek": str(TRANSFER_ZEK),
            "fee_zek": str(FEE_ZEK),
            "block_time_ms": BLOCK_TIME_MS,
        },
        "phases": {},
    }

    print(f"[t+ 0.00s] config: senders={SENDERS} block_time_ms={BLOCK_TIME_MS}",
          flush=True)

    # ---------------------------------------------------- phase 0: baseline
    tip0 = rpc("tip")
    out["baseline_height"] = tip0["height"]
    print(f"[t+{time.time()-t0:5.2f}s] baseline_height={tip0['height']}", flush=True)

    # ---------------------------------------------------- phase 1: derive
    t1 = time.time()
    seeds = [f"{int(time.time()):08x}{i:056x}" for i in range(SENDERS + 2)]
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        infos = list(ex.map(
            lambda s: rpc("devnet_derive_address", {"seed_hex": s}), seeds))
    master = {"seed": seeds[0], "addr": infos[0]["address"]}
    senders = [{"seed": seeds[i + 1], "addr": infos[i + 1]["address"]}
               for i in range(SENDERS)]
    sink = {"seed": seeds[-1], "addr": infos[-1]["address"]}
    out["phases"]["derive_seconds"] = round(time.time() - t1, 3)
    print(f"[t+{time.time()-t0:5.2f}s] derived master + {SENDERS} senders + sink "
          f"in {out['phases']['derive_seconds']}s", flush=True)

    # ---------------------------------------------------- phase 2: faucet master
    t2 = time.time()
    rpc("devnet_faucet", {"to": master["addr"],
                          "amount_zek": str(MASTER_FUND_ZEK)})
    if not wait_balance_at_least(master["addr"], MASTER_FUND_ZEK, t0):
        out["fatal"] = "master never funded"
        print(json.dumps(out, indent=2)); return 2
    out["phases"]["master_fund_seconds"] = round(time.time() - t2, 3)
    print(f"[t+{time.time()-t0:5.2f}s] master funded in "
          f"{out['phases']['master_fund_seconds']}s", flush=True)

    # ---------------------------------------------------- phase 3: split serially
    t3 = time.time()
    for i, s in enumerate(senders):
        if time.time() - t0 > HARD_TIMEOUT_SEC:
            out["fatal"] = f"timeout funding sender {i}"
            print(json.dumps(out, indent=2)); return 3
        rpc("devnet_transfer", {
            "from": master["addr"],
            "to": s["addr"],
            "amount_zek": str(PER_SENDER_ZEK),
            "fee_zek": str(FEE_ZEK),
            "seed_hex": master["seed"],
        })
        if not wait_balance_at_least(s["addr"], PER_SENDER_ZEK, t0):
            out["fatal"] = f"sender {i} never funded"
            print(json.dumps(out, indent=2)); return 3
    split_seconds = time.time() - t3
    out["phases"]["master_to_sender_seconds"] = round(split_seconds, 3)
    out["phases"]["master_to_sender_avg_block_seconds"] = round(
        split_seconds / max(SENDERS, 1), 3)
    print(f"[t+{time.time()-t0:5.2f}s] split master -> {SENDERS} senders in "
          f"{split_seconds:.2f}s "
          f"({out['phases']['master_to_sender_avg_block_seconds']}s/sender ≈ "
          f"~1 block per tx)", flush=True)

    # ---------------------------------------------------- phase 4: negative fee
    neg_ok, neg_err = False, None
    try:
        rpc("devnet_transfer", {
            "from": senders[0]["addr"],
            "to": sink["addr"],
            "amount_zek": str(10**16),
            "fee_zek": "0",
            "seed_hex": senders[0]["seed"],
        })
    except Exception as exc:
        neg_err = str(exc)
        neg_ok = "fee_zek too low" in neg_err
    out["phases"]["negative_fee_rejected"] = neg_ok
    out["phases"]["negative_fee_error"] = neg_err
    print(f"[t+{time.time()-t0:5.2f}s] negative-fee rejected={neg_ok}",
          flush=True)

    # ---------------------------------------------------- phase 5: parallel xfer
    t5 = time.time()
    with cf.ThreadPoolExecutor(max_workers=min(16, SENDERS)) as ex:
        tx_results = list(ex.map(
            lambda s: rpc("devnet_transfer", {
                "from": s["addr"],
                "to": sink["addr"],
                "amount_zek": str(TRANSFER_ZEK),
                "fee_zek": str(FEE_ZEK),
                "seed_hex": s["seed"],
            }),
            senders,
        ))
    submit_seconds = time.time() - t5
    out["phases"]["parallel_submit_seconds"] = round(submit_seconds, 3)
    out["phases"]["parallel_submit_rps"] = round(
        SENDERS / max(submit_seconds, 0.001), 2)
    print(f"[t+{time.time()-t0:5.2f}s] parallel transfer submit: {SENDERS} txs "
          f"in {submit_seconds:.2f}s "
          f"({out['phases']['parallel_submit_rps']} rps)", flush=True)

    # ---------------------------------------------------- phase 6: confirm
    txids = [r["tx_id"] for r in tx_results]
    t6 = time.time()
    confirmed: dict[str, int] = {}
    while time.time() - t6 < 30:
        if time.time() - t0 > HARD_TIMEOUT_SEC:
            break
        for txid in txids:
            if txid in confirmed:
                continue
            try:
                d = rpc("get_tx", {"txid": txid})
                if d.get("status") == "confirmed":
                    confirmed[txid] = d.get("block_height")
            except Exception:
                pass
        if len(confirmed) == len(txids):
            break
        time.sleep(0.3)
    confirm_seconds = time.time() - t6
    blocks_used = sorted({h for h in confirmed.values() if h is not None})
    out["phases"]["confirm_seconds"] = round(confirm_seconds, 3)
    out["phases"]["confirmed_count"] = len(confirmed)
    out["phases"]["confirmed_tps"] = round(
        len(confirmed) / max(confirm_seconds, 0.001), 2)
    out["phases"]["blocks_used"] = blocks_used
    out["phases"]["blocks_used_count"] = len(blocks_used)
    print(f"[t+{time.time()-t0:5.2f}s] confirmed {len(confirmed)}/{len(txids)} "
          f"in {confirm_seconds:.2f}s -> {out['phases']['confirmed_tps']} TPS "
          f"across {len(blocks_used)} block(s)", flush=True)

    # ---------------------------------------------------- final
    tip_n = rpc("tip")
    sink_bal = get_balance(sink["addr"])
    out["final_height"] = tip_n["height"]
    out["height_delta"] = tip_n["height"] - tip0["height"]
    out["sink_balance_zek"] = str(sink_bal)
    out["expected_sink_min_zek"] = str(SENDERS * TRANSFER_ZEK)
    out["sink_balance_matches_expected"] = sink_bal >= SENDERS * TRANSFER_ZEK
    out["theoretical_confirmed_tps_ceiling"] = round(
        100 / (BLOCK_TIME_MS / 1000), 2)
    out["total_seconds"] = round(time.time() - t0, 3)

    print("\n=== REPORT ===", flush=True)
    print(json.dumps(out, indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"FATAL: {exc}", flush=True)
        sys.exit(1)
