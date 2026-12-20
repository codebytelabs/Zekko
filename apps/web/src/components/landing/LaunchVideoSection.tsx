// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

export interface LaunchVideoSectionProps {
  /**
   * Keep false on the landing page while the existing `/media/zekko-launch.mp4`
   * asset contains superseded custody/tokenomics framing. The file remains on
   * disk at `/media/zekko-launch.mp4`.
   */
  hasLaunchVideo?: boolean;
}

export function LaunchVideoSection({
  hasLaunchVideo = false,
}: LaunchVideoSectionProps): React.ReactElement | null {
  if (!hasLaunchVideo) {
    return null;
  }

  return (
    <section className="border-b border-hairline bg-void py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h2 className="font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              Developer preview walkthrough
            </h2>
            <p className="mt-3 text-base leading-relaxed text-ink-secondary">
              Legacy walkthrough media archived at{' '}
              <code className="text-ink-primary">/media/zekko-launch.mp4</code>.
              Use the interactive verification lab and scanner docs for current
              preview behavior.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/docs/cbom-scanner"
                prefetch={false}
                className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
              >
                <span>Run the scanner</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                href="/playground"
                prefetch={false}
                className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-semibold text-ink-primary hover:border-brand-primary/60"
              >
                <span>Try browser verification</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="lg:col-span-7">
            <div className="overflow-hidden rounded-md border border-hairline bg-surface shadow-panel">
              <video
                controls
                muted
                playsInline
                preload="metadata"
                autoPlay={false}
                poster="/media/zekko-launch-poster.png"
                aria-label="Zekko archived walkthrough video"
                className="aspect-video w-full bg-void object-cover"
              >
                <source src="/media/zekko-launch.mp4" type="video/mp4" />
                Your browser does not support embedded MP4 playback.
              </video>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
