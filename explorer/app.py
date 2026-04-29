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
# Template Filters
# ---------------------------------------------------------------------------

_ZEK_PER_ZKO = 10 ** 18
_ZEKKO_ADDRESS_RE = re.compile(r"^zk1[023456789acdefghjklmnpqrstuvwxyz]{58}$")

def is_zk_address(value):
    return isinstance(value, str) and _ZEKKO_ADDRESS_RE.fullmatch(value.lower()) is not None

def is_rpc_error(value):
    return isinstance(value, dict) and "error" in value

@app.template_filter('format_zko')
def format_zko(val_zek):
    """Format a zek (base-unit) integer as exact ZKO with up to 18 decimals.

    Uses integer math so large supply numbers (e.g. 21M ZKO = 21e6 * 1e18 zek)
    stay precise. Trailing zeros and trailing '.' are trimmed.
    """
    try:
        n = int(str(val_zek).strip())
    except (ValueError, TypeError, AttributeError):
        return "0"
    if n == 0:
        return "0"
    sign = "-" if n < 0 else ""
    n = abs(n)
    whole, frac = divmod(n, _ZEK_PER_ZKO)
    frac_str = f"{frac:018d}".rstrip("0")
    whole_str = f"{whole:,}"  # add thousands separators
    return f"{sign}{whole_str}.{frac_str}" if frac_str else f"{sign}{whole_str}"

@app.template_filter('format_address')
def format_address(addr):
    if not addr:
        return addr
    return addr

# ---------------------------------------------------------------------------
# HTML pages (server-rendered)
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    """Dashboard with recent blocks, stats, and mempool."""
    return render_template("index.html", refresh_ms=REFRESH_MS)


@app.route("/blocks")
def blocks_page():
    """Recent blocks list."""
    return render_template("blocks.html", refresh_ms=REFRESH_MS)


@app.route("/txs")
def txs_page():
    """Recent transactions / mempool list."""
    return render_template("txs.html", refresh_ms=REFRESH_MS)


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
    if not is_zk_address(addr):
        return render_template(
            "error.html", message=f"Invalid Zekko address '{addr}'. Expected canonical zk1 address."
        ), 400
    balance = rpc_call("balance", {"address": addr})
    utxos = rpc_call("list_utxos", {"address": addr})
    txs = rpc_call("address_txs", {"address": addr, "limit": 20, "offset": 0})
    rpc_error = next((v["error"] for v in (balance, utxos, txs) if is_rpc_error(v)), None)
    if rpc_error:
        return render_template(
            "error.html", message=f"Unable to load address data: {rpc_error}"
        ), 502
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

    raw = query.lower()

    # Tx hash: 64 hex chars
    if re.fullmatch(r"[0-9a-f]{64}", raw):
        return redirect(url_for("tx_page", txid=raw))

    # Address: canonical Zekko bech32m form (checksum validated by RPC)
    if is_zk_address(raw):
        return redirect(url_for("address_page", addr=query))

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
    if not is_zk_address(addr):
        return jsonify({"error": "Invalid Zekko address. Expected canonical zk1 address."}), 400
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

