// SPDX-License-Identifier: MIT OR Apache-2.0
import { useState } from 'react';
import { classifyAddressOrKey } from '../lib/quantumCheck';

const SAMPLES: { label: string; value: string }[] = [
  { label: 'BTC Legacy (1...)', value: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa' },
  { label: 'BTC SegWit (bc1q...)', value: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' },
  {
    label: 'BTC Taproot (bc1p...)',
    value: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
  },
  {
    label: 'Raw Pubkey (04...)',
    value:
      '0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8',
  },
  {
    label: 'ETH Address (0x...)',
    value: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  },
  {
    label: 'Solana (Ed25519)',
    value: 'So11111111111111111111111111111111111111112',
  },
  {
    label: 'Cosmos (cosmos1...)',
    value: 'cosmos1fl48vsnmsdzcv85q5d2q4z5ajdha8yu34mf0eh',
  },
  {
    label: 'Zekko PQ (zk1...)',
    value: 'zk1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu',
  },
];

export function ExposureTab() {
  const [input, setInput] = useState<string>(SAMPLES[2]?.value ?? '');

  const result = classifyAddressOrKey(input);

  const exportAssessmentJson = () => {
    if ('error' in result) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      ...result,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zekko-quantum-exposure.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Quantum Exposure Quick Check (100% Client-Side)</h2>
          <p className="panel-desc">
            Inspect Bitcoin, Ethereum, Solana, Cosmos, raw secp256k1, or Zekko addresses locally with zero network calls.
          </p>
        </div>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button
            type="button"
            className="btn"
            disabled={'error' in result}
            onClick={exportAssessmentJson}
          >
            Export Assessment JSON
          </button>
        </div>
      </div>

      <label htmlFor="exposure-input">Address or Raw Hex Public Key</label>
      <input
        id="exposure-input"
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Paste 1..., 3..., bc1q..., bc1p..., 04..., 0x..., Solana Base58, cosmos1..., or zk1..."
      />

      <div className="btn-row">
        {SAMPLES.map((s) => (
          <button key={s.label} type="button" className="btn" onClick={() => setInput(s.value)}>
            {s.label}
          </button>
        ))}
      </div>

      {'error' in result ? (
        <div className="banner warn" role="status">
          {result.error}
        </div>
      ) : (
        <div style={{ marginTop: 16 }}>
          <div className="kv-grid">
            <div className="kv-box">
              <div className="kv-label">Exposure Tier</div>
              <div className="kv-val">
                <span className={`tier-badge tier-${result.tier}`}>{result.tier}</span>
              </div>
            </div>
            <div className="kv-box">
              <div className="kv-label">Chain</div>
              <div className="kv-val">{result.chain}</div>
            </div>
            <div className="kv-box">
              <div className="kv-label">Format</div>
              <div className="kv-val">{result.format}</div>
            </div>
            <div className="kv-box">
              <div className="kv-label">Pubkey Exposed on Funding</div>
              <div className="kv-val">
                {result.pubkeyExposedOnFunding ? 'YES (Immediate)' : 'No (Hash-shielded until spend)'}
              </div>
            </div>
          </div>

          <div
            className={`banner ${result.tier === 'LOW' ? 'ok' : result.tier === 'CRITICAL' ? 'fail' : 'warn'}`}
            style={{ marginTop: 12 }}
          >
            <strong>Assessment:</strong> {result.summary}
          </div>
          <div className="banner ok" style={{ marginTop: 10 }}>
            <strong>Recommended Migration:</strong> {result.remediation}
          </div>
        </div>
      )}

      <div className="banner" style={{ marginTop: 14, background: 'var(--bg)' }}>
        Need full repository, dependency, CycloneDX 1.6 CBOM, or SARIF CI gates? Run{' '}
        <code>cargo run -p zekko-scan -- repo . --format cbom --out cbom.json</code> or{' '}
        <code>cargo run -p zekko-scan -- repo . --format sarif --fail-under 80</code> from the
        workspace root.
      </div>
    </div>
  );
}
