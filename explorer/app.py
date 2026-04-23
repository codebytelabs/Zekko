"""
Zekko Block Explorer - Etherscan-class explorer for devnet.
Server-rendered pages + JSON API for AJAX live updates.
"""

import os
import re
import requests
from flask import Flask, render_template, jsonify, request, redirect, url_for

app = Flask(__name__)

ZEKKO_RPC = os.environ.get("ZEKKO_RPC_URL", "http://localhost:26657")
REFRESH_MS = int(os.environ.get("REFRESH_INTERVAL", 3000))


def rpc_call(method, params=None):
    """Make a JSON-RPC 2.0 call to the Zekko node."""
    try:
        resp = requests.post(
            ZEKKO_RPC,
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            timeout=10,
        )
        data = resp.json()
        if "error" in data:
            return {"error": data["error"].get("message", str(data["error"]))}
        return data.get("result")
    except Exception as e:
        return {"error": str(e)}


# ---------------------------------------------------------------------------
# HTML pages (server-rendered)
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    """Dashboard with recent blocks, stats, and mempool."""
    return render_template("index.html", refresh_ms=REFRESH_MS)


@app.route("/block/<int:height>")
def block_page(height):
    """Block detail page."""
    block = rpc_call("block_by_height", {"height": height})
    if block is None or "error" in block:
        return render_template(
            "error.html", message=f"Block {height} not found."
        ), 404
    return render_template("block.html", block=block)


@app.route("/tx/<txid>")
def tx_page(txid):
    """Transaction detail page."""
    tx = rpc_call("get_tx", {"txid": txid})
    if tx is None or "error" in tx:
        return render_template(
            "error.html", message=f"Transaction {txid} not found."
        ), 404
    return render_template("tx.html", tx=tx)


@app.route("/address/<addr>")
def address_page(addr):
    """Address detail page with balance + tx history + UTXOs."""
    balance = rpc_call("balance", {"address": addr})
    utxos = rpc_call("list_utxos", {"address": addr})
    txs = rpc_call("address_txs", {"address": addr, "limit": 20, "offset": 0})
    return render_template(
        "address.html",
        address=addr,
        balance=balance,
        utxos=utxos,
        txs=txs,
    )


@app.route("/search", methods=["GET"])
def search():
    """Smart search: detects block height, tx hash, or address."""
    query = request.args.get("q", "").strip()
    if not query:
        return redirect(url_for("index"))

    # Block height (all digits)
    if query.isdigit():
        return redirect(url_for("block_page", height=int(query)))

    # Strip optional 0x prefix for hex checks
    raw = query[2:] if query.lower().startswith("0x") else query
    raw = raw.lower()

    # Tx hash: 64 hex chars
    if re.fullmatch(r"[0-9a-f]{64}", raw):
        return redirect(url_for("tx_page", txid=raw))

    # Address: 40 hex chars
    if re.fullmatch(r"[0-9a-f]{40}", raw):
        return redirect(url_for("address_page", addr=raw))

    # Fallback: try tx lookup, then block, then address
    tx = rpc_call("get_tx", {"txid": raw})
    if tx and "error" not in tx:
        return redirect(url_for("tx_page", txid=raw))
    blk = rpc_call("block_by_height", {"height": int(raw) if raw.isdigit() else -1})
    if blk and "error" not in blk:
        return redirect(url_for("block_page", height=int(raw)))

    return render_template(
        "error.html", message=f"No results for '{query}'. Try a block height, tx hash, or address."
    ), 404


# ---------------------------------------------------------------------------
# JSON API endpoints
# ---------------------------------------------------------------------------

@app.route("/api/stats")
def api_stats():
    """Chain stats for dashboard."""
    return jsonify(rpc_call("stats") or {})


@app.route("/api/recent_blocks")
def api_recent_blocks():
    """Recent blocks for dashboard list."""
    n = min(int(request.args.get("n", 20)), 100)
    return jsonify(rpc_call("recent_blocks", {"n": n}) or {})


@app.route("/api/mempool")
def api_mempool():
    """Current mempool snapshot."""
    return jsonify(rpc_call("mempool_pending") or {})


@app.route("/api/block/<int:height>")
def api_block(height):
    """Block detail JSON."""
    return jsonify(rpc_call("block_by_height", {"height": height}) or {})


@app.route("/api/tx/<txid>")
def api_tx(txid):
    """Transaction detail JSON."""
    return jsonify(rpc_call("get_tx", {"txid": txid}) or {})


@app.route("/api/address/<addr>")
def api_address(addr):
    """Address info JSON: balance, UTXOs, txs."""
    limit = min(int(request.args.get("limit", 20)), 100)
    offset = int(request.args.get("offset", 0))
    return jsonify(
        {
            "balance": rpc_call("balance", {"address": addr}),
            "utxos": rpc_call("list_utxos", {"address": addr}),
            "txs": rpc_call(
                "address_txs", {"address": addr, "limit": limit, "offset": offset}
            ),
        }
    )


@app.route("/api/health")
def api_health():
    """Health check."""
    stats = rpc_call("stats")
    healthy = stats is not None and "error" not in stats
    return jsonify(
        {"status": "healthy" if healthy else "unhealthy", "rpc_url": ZEKKO_RPC}
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)

