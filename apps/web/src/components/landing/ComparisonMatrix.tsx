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
  quantumStatus: 'Exposed' | 'Quantum-Safe' | 'Dual-Hardened';
}

const BENCHMARK_ROWS: readonly BenchmarkRow[] = [
  {
    scheme: 'Ed25519',
    role: 'Classical baseline (Solana / Sui / Cosmos)',
    publicKeyBytes: '32 B',
    signatureBytes: '64 B',
    nativeVerifyUs: '26.89 µs',
    wasmVerifyUs: '—',
    quantumStatus: 'Exposed',
  },
  {
    scheme: 'Secp256k1Ecdsa',
    role: 'Classical baseline (Bitcoin / Ethereum)',
    publicKeyBytes: '33 B',
    signatureBytes: '64 B',
    nativeVerifyUs: '39.26 µs',
    wasmVerifyUs: '—',
    quantumStatus: 'Exposed',
  },
  {
    scheme: 'MlDsa65',
    role: 'Pure NIST FIPS 204 Cat 3',
    publicKeyBytes: '1,952 B',
    signatureBytes: '3,309 B',
    nativeVerifyUs: '88.01 µs',
    wasmVerifyUs: '—',
    quantumStatus: 'Quantum-Safe',
  },
  {
    scheme: 'HybridEd25519MlDsa65',
    role: 'Zekko default dual-curve hybrid',
    publicKeyBytes: '1,984 B',
    signatureBytes: '3,373 B',
    nativeVerifyUs: '114.63 µs',
    wasmVerifyUs: '162.00 µs',
    quantumStatus: 'Dual-Hardened',
  },
  {
    scheme: 'HybridSecp256k1MlDsa65',
    role: 'EVM-compatible dual-curve hybrid',
    publicKeyBytes: '1,985 B',
    signatureBytes: '3,373 B',
    nativeVerifyUs: '126.95 µs',
    wasmVerifyUs: '304.00 µs',
    quantumStatus: 'Dual-Hardened',
  },
];

export function ComparisonMatrix(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-surface py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Measured signature footprint and verification speed
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-base">
              Reproducible Criterion and Node.js WASM measurements from{' '}
              <code className="text-ink-primary">docs/BENCHMARKS_PQ.md</code> on
              Apple M3 Pro. Post-quantum security trades 64-byte signatures for
              3,373-byte hybrid envelopes while keeping browser verification
              sub-millisecond.
            </p>
          </div>
          <Link
            href="/playground"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold text-brand-primary hover:underline"
          >
            <span>Run Live Browser Benchmark</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-8 overflow-x-auto rounded-md border border-hairline bg-void">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface font-mono text-xs text-ink-secondary">
                <th className="px-4 py-3 font-medium">Scheme</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 text-right font-medium">Public Key</th>
                <th className="px-4 py-3 text-right font-medium">Signature</th>
                <th className="px-4 py-3 text-right font-medium">
                  Native Verify
                </th>
                <th className="px-4 py-3 text-right font-medium">
                  WASM Verify
                </th>
                <th className="px-4 py-3 font-medium">Shor Resistance</th>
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
                        row.quantumStatus === 'Dual-Hardened'
                          ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                          : row.quantumStatus === 'Quantum-Safe'
                            ? 'border-brand-primary/40 bg-brand-primary-subtle text-brand-primary'
                            : 'border-brand-signal/40 bg-brand-signal-subtle text-brand-signal'
                      }`}
                    >
                      {row.quantumStatus}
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
