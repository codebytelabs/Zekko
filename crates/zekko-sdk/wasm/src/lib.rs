//! Zekko WASM Wallet — real fetch-backed RPC calls.

use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Request, RequestInit, RequestMode, Response};

const DEFAULT_RPC: &str = "http://localhost:3030";

#[wasm_bindgen]
pub struct WasmWallet {
    rpc:     String,
    address: String,
}

#[wasm_bindgen]
impl WasmWallet {
    /// `rpc_url` defaults to `http://localhost:3030` when `None`.
    #[wasm_bindgen(constructor)]
    pub fn new(rpc_url: Option<String>, address: String) -> WasmWallet {
        WasmWallet { rpc: rpc_url.unwrap_or_else(|| DEFAULT_RPC.to_string()), address }
    }

    pub fn address(&self) -> String { self.address.clone() }
    pub fn rpc_url(&self) -> String { self.rpc.clone() }

    /// Returns balance as a decimal string (u64 doesn't fit JS number safely).
    pub async fn get_balance(&self) -> Result<String, JsValue> {
        let url  = format!("{}/api/address/{}", self.rpc, self.address);
        let resp = fetch_json(&url).await?;
        let bal  = js_sys::Reflect::get(&resp, &JsValue::from_str("balance"))
            .unwrap_or(JsValue::from_f64(0.0));
        Ok(bal.as_f64().unwrap_or(0.0).to_string())
    }

    /// Returns JSON string of transaction array.
    pub async fn get_transactions(&self, limit: u32) -> Result<String, JsValue> {
        let url  = format!("{}/api/address/{}/txs?limit={}", self.rpc, self.address, limit);
        let resp = fetch_json(&url).await?;
        js_sys::JSON::stringify(&resp)
            .map(|s| s.as_string().unwrap_or_default())
            .map_err(|e| JsValue::from_str(&format!("stringify: {e:?}")))
    }

    /// Broadcast a hex-encoded raw transaction. Returns tx hash string.
    pub async fn broadcast_tx(&self, raw_hex: String) -> Result<String, JsValue> {
        let url  = format!("{}/api/broadcast_tx", self.rpc);
        let body = format!(r#"{{"raw_tx":"{}"}}"#, raw_hex);

        let mut opts = RequestInit::new();
        opts.method("POST");
        opts.mode(RequestMode::Cors);
        opts.body(Some(&JsValue::from_str(&body)));

        let req = Request::new_with_str_and_init(&url, &opts)
            .map_err(|e| JsValue::from_str(&format!("request: {e:?}")))?;
        req.headers().set("Content-Type", "application/json")
            .map_err(|e| JsValue::from_str(&format!("header: {e:?}")))?;

        let win  = web_sys::window().ok_or_else(|| JsValue::from_str("no window"))?;
        let rv   = JsFuture::from(win.fetch_with_request(&req)).await
            .map_err(|e| JsValue::from_str(&format!("fetch: {e:?}")))?;
        let res: Response = rv.dyn_into()?;
        if !res.ok() {
            return Err(JsValue::from_str(&format!("HTTP {}", res.status())));
        }
        let json = JsFuture::from(res.json().map_err(|e| JsValue::from_str(&format!("{e:?}")))?)
            .await?;
        let hash = js_sys::Reflect::get(&json, &JsValue::from_str("tx_hash"))
            .unwrap_or_default();
        Ok(hash.as_string().unwrap_or_default())
    }
}

async fn fetch_json(url: &str) -> Result<JsValue, JsValue> {
    let win = web_sys::window().ok_or_else(|| JsValue::from_str("no window"))?;
    let rv  = JsFuture::from(win.fetch_with_str(url)).await
        .map_err(|e| JsValue::from_str(&format!("fetch {url}: {e:?}")))?;
    let res: Response = rv.dyn_into()?;
    if !res.ok() {
        return Err(JsValue::from_str(&format!("HTTP {} from {url}", res.status())));
    }
    JsFuture::from(res.json().map_err(|e| JsValue::from_str(&format!("{e:?}")))?)
        .await
}
