'use client';

import { useState } from 'react';

export default function Faucet() {
  const [address, setAddress] = useState('');
  const [txHash, setTxHash] = useState('');
  const [loading, setLoading] = useState(false);

  async function requestFunds() {
    setLoading(true);
    try {
      const res = await fetch('http://localhost:26657', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'devnet_faucet',
          params: { address }
        })
      });
      const data = await res.json();
      if (data.result) {
        setTxHash(data.result);
      }
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  }

  return (
    <main className="p-8 max-w-md mx-auto">
      <h1 className="text-3xl font-bold mb-6">Zekko Faucet</h1>
      
      <input
        type="text"
        placeholder="Enter zk1... address"
        value={address}
        onChange={e => setAddress(e.target.value)}
        className="w-full p-3 border rounded mb-4"
      />

      <button
        onClick={requestFunds}
        disabled={loading || !address.startsWith('zk1')}
        className="w-full bg-blue-600 text-white p-3 rounded disabled:bg-gray-400"
      >
        {loading ? 'Sending...' : 'Get 100 test-ZKO'}
      </button>

      {txHash && (
        <div className="mt-4 p-4 bg-green-50 rounded">
          <p className="text-green-800">Transaction sent!</p>
          <p className="font-mono text-sm break-all">{txHash}</p>
        </div>
      )}
    </main>
  );
}
