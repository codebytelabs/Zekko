// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  BookOpen,
  Code2,
  ExternalLink,
  GitBranch,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  CONTRIBUTION_TRACKS,
  FOSS_GRANT_PROGRAMS,
  GITHUB_REPO_URL,
  REPO_DOC_LINKS,
  VERIFICATION_COMMANDS,
  WORKSPACE_MATRIX,
  type MatrixGroup,
} from '@/content/docs';
import { CodeCopyBlock } from './CodeCopyBlock';

type GroupFilter = 'all' | MatrixGroup;

const GROUP_FILTERS: readonly { id: GroupFilter; label: string }[] = [
  { id: 'all', label: 'All Components' },
  { id: 'rust', label: 'Rust Crates' },
  { id: 'package', label: 'TS Packages' },
  { id: 'app', label: 'Apps' },
  { id: 'infra', label: 'Infra & QA' },
];

export function ContributeHub(): React.ReactElement {
  const [activeGroup, setActiveGroup] = useState<GroupFilter>('all');

  const filteredEntries = useMemo(() => {
    if (activeGroup === 'all') return WORKSPACE_MATRIX;
    return WORKSPACE_MATRIX.filter((entry) => entry.group === activeGroup);
  }, [activeGroup]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      {/* Header */}
      <header className="border-b border-hairline pb-10">
        <div className="inline-flex items-center gap-2 rounded-xs border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-brand-primary">
          <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
          <span>MIT OR Apache-2.0 · Open Source</span>
        </div>

        <h1 className="mt-4 max-w-3xl font-display text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
          Contribute to Zekko PQ & Public Testnet
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-7 text-ink-secondary">
          Pure-Rust post-quantum hybrid cryptography, browser WebAssembly tooling,
          CycloneDX 1.6 CBOM scanning, and the optional <code className="rounded-xs border border-hairline bg-surface px-1.5 py-0.5 font-mono text-sm text-brand-primary">zekko-testnet-1</code> reference node.
          Zero C-FFI, zero non-test panics, and independent audit pending.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-sm bg-brand-primary px-4 py-2.5 font-mono text-xs font-semibold text-ink-on-brand transition-colors duration-150 hover:bg-brand-primary-strong"
          >
            <span>Open GitHub Repository</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <Link
            href="/docs/quickstart"
            prefetch={false}
            className="inline-flex items-center gap-2 rounded-sm border border-hairline bg-surface px-4 py-2.5 font-mono text-xs font-medium text-ink-primary transition-colors duration-150 hover:border-border-strong hover:bg-raised"
          >
            <BookOpen className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
            <span>Read Developer Docs</span>
          </Link>
        </div>
      </header>

      {/* Core Repository Documents */}
      <section className="py-10" aria-labelledby="repo-links-heading">
        <h2
          id="repo-links-heading"
          className="font-display text-xl font-semibold text-ink-primary"
        >
          Canonical Repository References
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {REPO_DOC_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex flex-col justify-between rounded-sm border border-hairline bg-surface p-4 transition-colors duration-150 hover:border-border-strong hover:bg-raised"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-ink-primary group-hover:text-brand-primary">
                    {item.label}
                  </span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 text-ink-muted group-hover:text-brand-primary"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-2 text-xs leading-5 text-ink-secondary">
                  {item.description}
                </p>
              </div>
              <span className="mt-3 font-mono text-[11px] text-ink-muted">
                {item.pathLabel}
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* Interactive Workspace Crate & Package Matrix */}
      <section
        className="border-t border-hairline py-10"
        aria-labelledby="matrix-heading"
      >
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2
              id="matrix-heading"
              className="flex items-center gap-2 font-display text-xl font-semibold text-ink-primary"
            >
              <Code2 className="h-5 w-5 text-brand-primary" aria-hidden="true" />
              <span>Workspace Crate & Package Matrix</span>
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Filter by layer to locate ownership paths and jump straight to GitHub source directories.
            </p>
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label="Filter workspace components"
          >
            {GROUP_FILTERS.map((filter) => {
              const active = activeGroup === filter.id;
              return (
                <button
                  key={filter.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveGroup(filter.id)}
                  className={`rounded-xs border px-2.5 py-1.5 font-mono text-xs transition-colors duration-150 ${
                    active
                      ? 'border-brand-primary bg-brand-primary-subtle font-semibold text-brand-primary'
                      : 'border-hairline bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 overflow-x-auto rounded-sm border border-hairline bg-surface">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-hairline bg-raised">
                <th scope="col" className="px-4 py-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                  Component
                </th>
                <th scope="col" className="px-4 py-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                  Layer
                </th>
                <th scope="col" className="px-4 py-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                  Responsibility & Key Evidence
                </th>
                <th scope="col" className="px-4 py-3 text-right font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                  Source
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {filteredEntries.map((entry) => (
                <tr key={entry.name} className="hover:bg-raised/40">
                  <td className="px-4 py-3 align-top">
                    <div className="font-mono text-xs font-semibold text-ink-primary">
                      {entry.name}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-ink-muted">
                      {entry.path}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top">
                    <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                      {entry.groupLabel}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top">
                    <span
                      className={`rounded-xs border px-2 py-0.5 font-mono text-[11px] font-medium ${
                        entry.status === 'Implemented'
                          ? 'border-semantic-ok/40 bg-semantic-ok-subtle text-semantic-ok'
                          : 'border-brand-primary/40 bg-brand-primary-subtle text-brand-primary'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <p className="text-xs leading-5 text-ink-secondary">
                      {entry.summary}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-ink-muted">
                      {entry.keyDetail}
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                    <a
                      href={entry.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs text-brand-primary hover:underline"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Local Setup & Verification Gates */}
      <section
        className="border-t border-hairline py-10"
        aria-labelledby="verify-heading"
      >
        <h2
          id="verify-heading"
          className="flex items-center gap-2 font-display text-xl font-semibold text-ink-primary"
        >
          <Terminal className="h-5 w-5 text-brand-primary" aria-hidden="true" />
          <span>Local Setup & PR Verification Gates</span>
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
          Run the matching workspace checks before opening a pull request. Use
          Conventional Commits (<code className="font-mono text-xs text-brand-primary">feat(crypto): ...</code>,{' '}
          <code className="font-mono text-xs text-brand-primary">fix(ledger): ...</code>,{' '}
          <code className="font-mono text-xs text-brand-primary">sec(wallet): ...</code>).
        </p>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {VERIFICATION_COMMANDS.map((group) => (
            <div
              key={group.id}
              className="rounded-sm border border-hairline bg-surface p-4"
            >
              <h3 className="font-display text-sm font-semibold text-ink-primary">
                {group.title}
              </h3>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                {group.description}
              </p>
              <CodeCopyBlock
                code={group.code}
                language={group.language}
                filename={group.filename}
              />
            </div>
          ))}
        </div>
      </section>

      {/* Curated Contribution Tracks */}
      <section
        className="border-t border-hairline py-10"
        aria-labelledby="tracks-heading"
      >
        <h2
          id="tracks-heading"
          className="font-display text-xl font-semibold text-ink-primary"
        >
          Curated Contribution Tracks
        </h2>
        <p className="mt-1 text-sm text-ink-secondary">
          High-impact engineering areas ready for external pull requests and research prototypes.
        </p>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          {CONTRIBUTION_TRACKS.map((track) => (
            <div
              key={track.id}
              className="flex flex-col justify-between rounded-sm border border-hairline bg-surface p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-brand-primary">
                    TRACK {track.number}
                  </span>
                  <span className="rounded-xs border border-hairline bg-void px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                    {track.difficulty}
                  </span>
                </div>
                <h3 className="mt-2 font-display text-lg font-semibold text-ink-primary">
                  {track.title}
                </h3>
                <p className="mt-2 text-sm leading-6 text-ink-secondary">
                  {track.summary}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {track.crates.map((crateName) => (
                    <span
                      key={crateName}
                      className="rounded-xs border border-hairline bg-raised px-2 py-0.5 font-mono text-[11px] text-ink-primary"
                    >
                      {crateName}
                    </span>
                  ))}
                </div>

                <ul className="mt-4 list-disc space-y-1.5 pl-4 text-xs leading-5 text-ink-secondary marker:text-brand-primary">
                  {track.deliverables.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>

              <div className="mt-5 border-t border-hairline pt-3">
                <a
                  href={track.issueSearchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-brand-primary hover:underline"
                >
                  <span>Explore related issues on GitHub</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Security Disclosure & FOSS Grants */}
      <section
        className="border-t border-hairline py-10"
        aria-labelledby="grants-heading"
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="rounded-sm border border-brand-signal/40 bg-brand-signal-subtle p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="h-5 w-5 text-brand-signal"
                aria-hidden="true"
              />
              <h2 className="font-display text-lg font-semibold text-ink-primary">
                Security Disclosure
              </h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-ink-secondary">
              Audit pending. Never open public GitHub issues for vulnerabilities.
              Report via GitHub Private Security Advisories or email{' '}
              <code className="rounded-xs border border-hairline bg-void px-1.5 py-0.5 font-mono text-xs text-ink-primary">
                codebyte.devs@gmail.com
              </code>
              .
            </p>
            <p className="mt-3 font-mono text-xs text-ink-secondary">
              Target SLA: 48h ack · 5 business days initial triage.
            </p>
            <div className="mt-4 flex flex-wrap gap-4">
              <a
                href={`${GITHUB_REPO_URL}/blob/main/SECURITY.md`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs font-medium text-brand-primary hover:underline"
              >
                <span>SECURITY.md</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <Link
                href="/docs/security-and-audit"
                prefetch={false}
                className="inline-flex items-center gap-1 font-mono text-xs font-medium text-brand-primary hover:underline"
              >
                <span>Security &amp; Audit</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-2">
            <h2
              id="grants-heading"
              className="font-display text-lg font-semibold text-ink-primary"
            >
              Proposed funding scopes
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Draft funding scopes documented in{' '}
              <a
                href={`${GITHUB_REPO_URL}/blob/main/docs/GRANT_APPLICATIONS.md`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-xs text-brand-primary hover:underline"
              >
                docs/GRANT_APPLICATIONS.md
              </a>
              . No awards are confirmed; timelines are excluded until funding is committed.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {FOSS_GRANT_PROGRAMS.map((grant) => (
                <div
                  key={grant.name}
                  className="rounded-sm border border-hairline bg-surface p-4"
                >
                  <h3 className="font-display text-sm font-semibold text-ink-primary">
                    {grant.name}
                  </h3>
                  <p className="mt-1 font-mono text-xs font-medium text-brand-primary tabular-nums">
                    {grant.targetAsk}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-brand-signal">
                    Target request · award not confirmed
                  </p>
                  <p className="mt-2 text-xs leading-5 text-ink-secondary">
                    {grant.focus}
                  </p>
                  <p className="mt-2 text-[11px] leading-4 text-ink-muted">
                    {grant.scope}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
