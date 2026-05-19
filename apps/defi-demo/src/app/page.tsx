'use client';

import { useState } from 'react';

type Tab = 'swap' | 'lend' | 'stable';

export default function DeFiDemo() {
  const [tab, setTab] = useState<Tab>('swap');
  const [amount, setAmount] = useState('');

  return (
    <main className="p-8 max-w-2xl mx-auto">
      <h1 className="text-3xl font-bold mb-6">Zekko DeFi Demo</h1>
      
      <div className="flex gap-4 mb-6">
        {(['swap', 'lend', 'stable'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 rounded ${tab === t ? 'bg-blue-600 text-white' : 'bg-gray-200'}`}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {tab === 'swap' && (
        <div className="space-y-4">
          <h2 className="text-xl">Token Swap</h2>
          <select className="w-full p-3 border rounded">
            <option>ZKO → USDC</option>
            <option>USDC → ZKO</option>
          </select>
          <input
            type="number"
            placeholder="Amount"
            value={amount}
            onChange={e => setAmount(e.target.value)}
            className="w-full p-3 border rounded"
          />
          <button className="w-full bg-blue-600 text-white p-3 rounded">
            Swap (Constant Product AMM)
          </button>
        </div>
      )}

      {tab === 'lend' && (
        <div className="space-y-4">
          <h2 className="text-xl">Lending Market</h2>
          <div className="grid grid-cols-2 gap-4">
            <button className="p-4 bg-green-100 rounded">Deposit Collateral</button>
            <button className="p-4 bg-blue-100 rounded">Borrow</button>
            <button className="p-4 bg-yellow-100 rounded">Repay</button>
            <button className="p-4 bg-red-100 rounded">Liquidate</button>
          </div>
        </div>
      )}

      {tab === 'stable' && (
        <div className="space-y-4">
          <h2 className="text-xl">Stablecoin</h2>
          <button className="w-full bg-green-600 text-white p-3 rounded">Mint zUSD</button>
          <button className="w-full bg-red-600 text-white p-3 rounded mt-2">Burn zUSD</button>
        </div>
      )}
    </main>
  );
}
