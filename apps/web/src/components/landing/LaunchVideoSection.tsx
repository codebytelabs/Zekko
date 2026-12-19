// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Play } from 'lucide-react';

export interface LaunchVideoSectionProps {
  hasLaunchVideo?: boolean;
}

export function LaunchVideoSection({
  hasLaunchVideo = true,
}: LaunchVideoSectionProps): React.ReactElement {
  const [prefersReducedMotion, setPrefersReducedMotion] =
    useState<boolean>(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      setPrefersReducedMotion(event.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return (
    <section className="border-b border-hairline bg-void py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              20-second protocol walkthrough
            </h2>
            <p className="mt-3 text-base leading-relaxed text-ink-secondary">
              See how a zk1 wallet signs a transfer in client-side WebAssembly,
              broadcasts a 3,373-byte hybrid envelope to zekko-testnet-1, and
              rejects cross-leg post-quantum key substitution locally in 0.50 ms.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/explorer"
                prefetch={false}
                className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
              >
                <span>Inspect Live Blocks</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                href="/playground"
                prefetch={false}
                className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
              >
                <span>Open Attack Lab</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="overflow-hidden rounded-md border border-hairline bg-surface shadow-panel">
              {hasLaunchVideo ? (
                <video
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  autoPlay={false}
                  poster="/media/zekko-launch-poster.png"
                  aria-label="Zekko post-quantum testnet 20-second walkthrough video"
                  className="aspect-video w-full bg-void object-cover"
                >
                  <source src="/media/zekko-launch.mp4" type="video/mp4" />
                  Your browser does not support embedded MP4 playback.
                </video>
              ) : (
                <div className="relative aspect-video w-full bg-void">
                  <img
                    src="/media/zekko-launch-poster.png"
                    alt="Zekko Post-Quantum Testnet overview frame"
                    width={1920}
                    height={1080}
                    className="h-full w-full object-cover opacity-85"
                  />
                  <div className="absolute inset-0 flex flex-col items-start justify-end bg-void/70 p-6">
                    <div className="inline-flex items-center gap-2 rounded-xs border border-brand-primary/50 bg-void px-3 py-1.5 font-mono text-xs text-brand-primary">
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Walkthrough Reel Slot (/media/zekko-launch.mp4)</span>
                    </div>
                    <p className="mt-2 max-w-lg text-xs text-ink-primary">
                      Try the interactive workflow directly now using the Web
                      Wallet, Faucet, Swap Sandbox, and WASM Dual-Seal Explorer.
                    </p>
                  </div>
                </div>
              )}
              {prefersReducedMotion && hasLaunchVideo ? (
                <p className="border-t border-hairline bg-surface px-4 py-2 font-mono text-xs text-ink-secondary">
                  Reduced motion preference detected — playback stays paused
                  until you press play.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
