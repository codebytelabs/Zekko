'use client';

import { useState, useEffect } from 'react';

interface Block {
  height: number;
  hash: string;
  tx_count: number;
  timestamp: number;
}

export default function Explorer() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetch('http://localhost:26657/stats')
      .then(r => r.json())
      .then(data => {
        if (data.recent_blocks) {
          setBlocks(data.recent_blocks.slice(0, 20));
        }
      })
      .catch(console.error);
  }, []);

  return (
    <main className="p-8">
      <h1 className="text-3xl font-bold mb-6">Zekko Explorer</h1>
      
      <input
        type="text"
        placeholder="Search block hash / tx hash / address"
        value={search}
        onChange={e => setSearch(e.target.value)}
        className="w-full p-3 border rounded mb-6"
      />

      <h2 className="text-xl font-semibold mb-4">Recent Blocks</h2>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b">
            <th className="text-left p-2">Height</th>
            <th className="text-left p-2">Hash</th>
            <th className="text-left p-2">Txs</th>
            <th className="text-left p-2">Time</th>
          </tr>
        </thead>
        <tbody>
          {blocks.map(b => (
            <tr key={b.height} className="border-b hover:bg-gray-50">
              <td className="p-2">{b.height}</td>
              <td className="p-2 font-mono text-sm">{b.hash.slice(0, 16)}...</td>
              <td className="p-2">{b.tx_count}</td>
              <td className="p-2">{new Date(b.timestamp * 1000).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
