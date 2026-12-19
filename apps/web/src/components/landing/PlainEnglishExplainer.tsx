// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { AlertTriangle, CheckCircle2, Lock, Unlock } from 'lucide-react';

export function PlainEnglishExplainer(): React.ReactElement {
  return (
    <section className="border-b border-hairline bg-void py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
            The quantum threat in 30 seconds
          </h2>
          <p className="mt-3 text-base leading-relaxed text-ink-secondary">
            Every time you spend from a conventional crypto address, your public
            key is recorded permanently on-chain. A large quantum computer
            running Shor&apos;s algorithm can derive your private key directly
            from that exposed public key.
          </p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-2">
          <article className="rounded-md border border-brand-signal/40 bg-surface p-6">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
              <div className="flex items-center gap-2.5">
                <Unlock
                  className="h-5 w-5 text-brand-signal"
                  aria-hidden="true"
                />
                <h3 className="font-display text-xl font-semibold text-ink-primary">
                  Today&apos;s Exposed Classical Key
                </h3>
              </div>
              <span className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle px-2 py-0.5 font-mono text-xs text-brand-signal">
                Vulnerable
              </span>
            </div>

            <div className="mt-5 rounded-sm border border-hairline bg-void p-4 font-mono text-xs">
              <div className="flex items-center justify-between text-ink-secondary">
                <span>Single Signature Layer</span>
                <span className="tabular-nums">64 B</span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="rounded-xs border border-hairline bg-surface p-2.5">
                  <div className="text-ink-secondary">1. Public Key</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    ECDSA / Ed25519
                  </div>
                </div>
                <div className="rounded-xs border border-brand-signal/40 bg-brand-signal-subtle p-2.5">
                  <div className="text-brand-signal">2. Shor Attack</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    Derives PrivKey
                  </div>
                </div>
                <div className="rounded-xs border border-semantic-danger/40 bg-semantic-danger-subtle p-2.5">
                  <div className="text-semantic-danger">3. Outcome</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    Forged Spend
                  </div>
                </div>
              </div>
            </div>

            <ul className="mt-5 space-y-2.5 text-sm text-ink-secondary">
              <li className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
                  aria-hidden="true"
                />
                <span>
                  Relies entirely on elliptic-curve discrete logarithm hardness
                  (secp256k1 or Ed25519).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-brand-signal"
                  aria-hidden="true"
                />
                <span>
                  Once a wallet sends a transaction or reuses an address, its
                  public key is harvestable forever.
                </span>
              </li>
            </ul>
          </article>

          <article className="rounded-md border border-brand-primary/50 bg-surface p-6">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-4">
              <div className="flex items-center gap-2.5">
                <Lock
                  className="h-5 w-5 text-brand-primary"
                  aria-hidden="true"
                />
                <h3 className="font-display text-xl font-semibold text-ink-primary">
                  Zekko Dual-Lattice Seal
                </h3>
              </div>
              <span className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle px-2 py-0.5 font-mono text-xs text-semantic-ok">
                Quantum-Hardened
              </span>
            </div>

            <div className="mt-5 rounded-sm border border-hairline bg-void p-4 font-mono text-xs">
              <div className="flex items-center justify-between text-ink-secondary">
                <span>Dual-Curve Envelope (ZEKKO_ENV_V1)</span>
                <span className="tabular-nums">64 B + 3,309 B</span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="rounded-xs border border-hairline bg-surface p-2.5">
                  <div className="text-ink-secondary">Leg A: Classical</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    Ed25519 / secp256k1
                  </div>
                </div>
                <div className="rounded-xs border border-brand-primary/50 bg-brand-primary-subtle p-2.5">
                  <div className="text-brand-primary">Leg B: Lattice</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    FIPS 204 ML-DSA-65
                  </div>
                </div>
                <div className="rounded-xs border border-semantic-ok/40 bg-semantic-ok-subtle p-2.5">
                  <div className="text-semantic-ok">3. Verification</div>
                  <div className="mt-1 font-semibold text-ink-primary">
                    Both Must Pass
                  </div>
                </div>
              </div>
            </div>

            <ul className="mt-5 space-y-2.5 text-sm text-ink-secondary">
              <li className="flex items-start gap-2">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
                <span>
                  Breaking the classical curve is not enough: an attacker must
                  also break NIST FIPS 204 Module-LWE lattice math.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-semantic-ok"
                  aria-hidden="true"
                />
                <span>
                  Retaining the classical leg ensures security never drops below
                  battle-tested Ed25519 or secp256k1 today.
                </span>
              </li>
            </ul>
          </article>
        </div>
      </div>
    </section>
  );
}
