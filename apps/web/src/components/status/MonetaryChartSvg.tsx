// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo, useState } from 'react';

export const ZEK_PER_ZKO = 1_000_000_000_000_000_000n;
export const MAX_SUPPLY_ZKO = 21_000_000_000_000n;
export const MAX_SUPPLY_ZEK = MAX_SUPPLY_ZKO * ZEK_PER_ZKO;
export const GENESIS_REWARD_ZKO = 50_000_000n;
export const GENESIS_REWARD_ZEK = GENESIS_REWARD_ZKO * ZEK_PER_ZKO;
export const HALVING_INTERVAL = 210_000;
export const MAX_HALVINGS = 64;

const DISPLAY_EPOCHS = 10;

interface HalvingEpochPoint {
  epoch: number;
  startBlock: number;
  endBlock: number;
  rewardZko: number;
  rewardZek: bigint;
  epochIssuedZko: number;
  cumulativeZko: number;
  cumulativePct: number;
}

function formatSupplyCompact(value: number): string {
  if (value >= 1_000_000_000_000) {
    return `${(value / 1_000_000_000_000).toFixed(3)}T`;
  }
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return value.toFixed(0);
}

function formatBlockCompact(block: number): string {
  if (block >= 1_000_000) {
    const val = block / 1_000_000;
    return `${Number.isInteger(val) ? val.toFixed(0) : val.toFixed(2)}M`;
  }
  if (block >= 1_000) {
    return `${Math.round(block / 1_000)}k`;
  }
  return String(block);
}

function formatGroupedInt(value: bigint | number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function computeBlockRewardZek(height: number): bigint {
  if (!Number.isFinite(height) || height < 0) return GENESIS_REWARD_ZEK;
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= MAX_HALVINGS) return 0n;
  return GENESIS_REWARD_ZEK >> BigInt(halvings);
}

function buildEpochSchedule(epochs: number): HalvingEpochPoint[] {
  const points: HalvingEpochPoint[] = [];
  let cumulativeZek = 0n;
  const intervalBig = BigInt(HALVING_INTERVAL);

  for (let epoch = 0; epoch < epochs; epoch++) {
    const startBlock = epoch * HALVING_INTERVAL;
    const endBlock = startBlock + HALVING_INTERVAL - 1;
    const rewardZek = GENESIS_REWARD_ZEK >> BigInt(epoch);
    const epochIssuedZek = rewardZek * intervalBig;
    cumulativeZek += epochIssuedZek;

    const rewardZko = Number(rewardZek / ZEK_PER_ZKO);
    const epochIssuedZko = Number(epochIssuedZek / ZEK_PER_ZKO);
    const cumulativeZko = Number(cumulativeZek / ZEK_PER_ZKO);
    const cumulativePct = (cumulativeZko / Number(MAX_SUPPLY_ZKO)) * 100;

    points.push({
      epoch,
      startBlock,
      endBlock,
      rewardZko,
      rewardZek,
      epochIssuedZko,
      cumulativeZko,
      cumulativePct,
    });
  }

  return points;
}

interface MonetaryChartSvgProps {
  liveHeight: number | null;
}

export function MonetaryChartSvg({
  liveHeight,
}: MonetaryChartSvgProps): React.ReactElement {
  const epochs = useMemo(() => buildEpochSchedule(DISPLAY_EPOCHS), []);
  const liveEpoch =
    liveHeight !== null && Number.isFinite(liveHeight) && liveHeight >= 0
      ? Math.min(DISPLAY_EPOCHS - 1, Math.floor(liveHeight / HALVING_INTERVAL))
      : null;

  const [selectedEpoch, setSelectedEpoch] = useState<number>(0);
  const activeEpoch = epochs[selectedEpoch] ?? epochs[0];

  const width = 760;
  const height = 290;
  const padLeft = 58;
  const padRight = 60;
  const padTop = 28;
  const padBottom = 46;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxReward = Number(GENESIS_REWARD_ZKO);
  const maxSupply = Number(MAX_SUPPLY_ZKO);
  const colW = plotW / epochs.length;

  const xForIndex = (idx: number): number => padLeft + idx * colW;
  const yForReward = (reward: number): number =>
    padTop + plotH - (reward / maxReward) * plotH;
  const yForSupply = (supply: number): number =>
    padTop + plotH - (supply / maxSupply) * plotH;

  const cumulativeLinePath = useMemo(() => {
    const startX = padLeft;
    const startY = yForSupply(0);
    const segments = [`M ${startX.toFixed(1)} ${startY.toFixed(1)}`];
    epochs.forEach((pt, idx) => {
      const x = padLeft + (idx + 1) * colW;
      const y = yForSupply(pt.cumulativeZko);
      segments.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
    });
    return segments.join(' ');
  }, [epochs, colW]);

  const liveMarkerX = useMemo(() => {
    if (liveHeight === null || !Number.isFinite(liveHeight) || liveHeight < 0) {
      return null;
    }
    const maxDisplayedBlocks = DISPLAY_EPOCHS * HALVING_INTERVAL;
    const clamped = Math.min(maxDisplayedBlocks, liveHeight);
    return padLeft + (clamped / maxDisplayedBlocks) * plotW;
  }, [liveHeight, plotW]);

  const rewardTicks = [0, 12_500_000, 25_000_000, 50_000_000];
  const supplyTicks = [0, 5_250_000_000_000, 10_500_000_000_000, 15_750_000_000_000, 21_000_000_000_000];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-ink-secondary">
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-3.5 rounded-xs border border-brand-primary bg-brand-primary-subtle"
              aria-hidden="true"
            />
            <span>Block Reward (left axis, ZKO)</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-0.5 w-4 bg-brand-signal"
              aria-hidden="true"
            />
            <span>Cumulative Supply (right axis, ZKO)</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="inline-block h-0 w-4 border-t border-dashed border-border-strong"
              aria-hidden="true"
            />
            <span>21T Hard Cap</span>
          </span>
        </div>

        <span className="font-mono text-xs text-ink-muted tabular-nums">
          Epochs E0–E{DISPLAY_EPOCHS - 1} · {formatGroupedInt(HALVING_INTERVAL)} blocks/epoch
        </span>
      </div>

      <div className="overflow-x-auto rounded-sm border border-hairline bg-void p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[600px]"
          role="img"
          aria-labelledby="monetary-chart-title monetary-chart-desc"
        >
          <title id="monetary-chart-title">
            Testnet issuance curve (not a token plan) — includes idle block issuance
          </title>
          <desc id="monetary-chart-desc">
            Step bar chart of raw testnet block rewards halving every 210,000 blocks from 50,000,000 ZKO in epoch 0, overlaid with the cumulative issuance curve. Includes idle heartbeat block issuance; epoch math is arithmetic, not a calendar schedule.
          </desc>

          {/* Horizontal gridlines aligned with supply quartiles */}
          {supplyTicks.map((tick) => {
            const y = yForSupply(tick);
            const isCap = tick === maxSupply;
            return (
              <line
                key={tick}
                x1={padLeft}
                y1={y}
                x2={padLeft + plotW}
                y2={y}
                stroke={isCap ? 'var(--border-strong)' : 'var(--border-hairline)'}
                strokeWidth={isCap ? 1.25 : 1}
                strokeDasharray={isCap ? '5 4' : undefined}
              />
            );
          })}

          {/* 21T cap annotation */}
          <text
            x={padLeft + 6}
            y={padTop - 8}
            fill="var(--ink-secondary)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            TESTNET CAP · 21,000,000,000,000 ZKO (includes idle block issuance)
          </text>

          {/* Epoch block reward bars */}
          {epochs.map((pt, idx) => {
            const x = xForIndex(idx) + 3;
            const barW = Math.max(8, colW - 6);
            const y = yForReward(pt.rewardZko);
            const barH = Math.max(2, padTop + plotH - y);
            const isSelected = selectedEpoch === pt.epoch;
            const isLiveEpoch = liveEpoch === pt.epoch;

            return (
              <g
                key={pt.epoch}
                role="button"
                tabIndex={0}
                aria-label={`Epoch ${pt.epoch}, blocks ${formatGroupedInt(pt.startBlock)} to ${formatGroupedInt(pt.endBlock)}, reward ${formatGroupedInt(pt.rewardZko)} ZKO`}
                onClick={() => setSelectedEpoch(pt.epoch)}
                onMouseEnter={() => setSelectedEpoch(pt.epoch)}
                onFocus={() => setSelectedEpoch(pt.epoch)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    setSelectedEpoch(pt.epoch);
                  }
                }}
                className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
              >
                {/* Invisible full-height hit target for tiny later-epoch bars */}
                <rect
                  x={xForIndex(idx)}
                  y={padTop}
                  width={colW}
                  height={plotH}
                  fill="transparent"
                />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={2}
                  fill="var(--brand-primary)"
                  fillOpacity={isSelected ? 0.55 : isLiveEpoch ? 0.42 : 0.24}
                  stroke={isSelected || isLiveEpoch ? 'var(--brand-primary)' : 'var(--brand-primary-strong)'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
              </g>
            );
          })}

          {/* Cumulative supply polyline */}
          <path
            d={cumulativeLinePath}
            fill="none"
            stroke="var(--brand-signal)"
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Cumulative supply epoch nodes */}
          {epochs.map((pt, idx) => {
            const cx = padLeft + (idx + 1) * colW;
            const cy = yForSupply(pt.cumulativeZko);
            const isSelected = selectedEpoch === pt.epoch;
            return (
              <circle
                key={`node-${pt.epoch}`}
                cx={cx}
                cy={cy}
                r={isSelected ? 4.2 : 2.6}
                fill={isSelected ? 'var(--brand-signal)' : 'var(--bg-void)'}
                stroke="var(--brand-signal)"
                strokeWidth={1.6}
              />
            );
          })}

          {/* Optional live block height marker */}
          {liveMarkerX !== null && liveHeight !== null && (
            <g>
              <line
                x1={liveMarkerX}
                y1={padTop}
                x2={liveMarkerX}
                y2={padTop + plotH}
                stroke="var(--semantic-ok)"
                strokeWidth={1.5}
                strokeDasharray="3 3"
              />
              <rect
                x={Math.min(width - padRight - 84, Math.max(padLeft, liveMarkerX + 4))}
                y={padTop + 6}
                width={80}
                height={18}
                rx={2}
                fill="var(--bg-surface)"
                stroke="var(--semantic-ok)"
                strokeWidth={1}
              />
              <text
                x={Math.min(width - padRight - 44, Math.max(padLeft + 40, liveMarkerX + 44))}
                y={padTop + 18}
                textAnchor="middle"
                fill="var(--semantic-ok)"
                fontSize="9.5"
                fontFamily="var(--font-mono)"
              >
                LIVE #{formatBlockCompact(liveHeight)}
              </text>
            </g>
          )}

          {/* Left Y-axis ticks (Block reward) */}
          {rewardTicks.map((tick) => {
            const y = yForReward(tick);
            return (
              <text
                key={`r-${tick}`}
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--ink-secondary)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {tick === 0 ? '0' : `${formatSupplyCompact(tick)}`}
              </text>
            );
          })}

          {/* Right Y-axis ticks (Cumulative supply) */}
          {supplyTicks.map((tick) => {
            const y = yForSupply(tick);
            return (
              <text
                key={`s-${tick}`}
                x={padLeft + plotW + 8}
                y={y + 3.5}
                textAnchor="start"
                fill="var(--ink-secondary)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {tick === 0 ? '0' : formatSupplyCompact(tick)}
              </text>
            );
          })}

          {/* X-axis epoch & block height labels */}
          {epochs.map((pt, idx) => {
            const cx = padLeft + idx * colW + colW / 2;
            const isSelected = selectedEpoch === pt.epoch;
            return (
              <g key={`x-${pt.epoch}`}>
                <text
                  x={cx}
                  y={padTop + plotH + 17}
                  textAnchor="middle"
                  fill={isSelected ? 'var(--ink-primary)' : 'var(--ink-secondary)'}
                  fontSize="10"
                  fontWeight={isSelected ? '600' : '400'}
                  fontFamily="var(--font-mono)"
                >
                  E{pt.epoch}
                </text>
                {idx % 2 === 0 && (
                  <text
                    x={cx}
                    y={padTop + plotH + 31}
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontSize="9"
                    fontFamily="var(--font-mono)"
                  >
                    {formatBlockCompact(pt.startBlock)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Axes baselines */}
          <line
            x1={padLeft}
            y1={padTop}
            x2={padLeft}
            y2={padTop + plotH}
            stroke="var(--border-strong)"
            strokeWidth={1}
          />
          <line
            x1={padLeft + plotW}
            y1={padTop}
            x2={padLeft + plotW}
            y2={padTop + plotH}
            stroke="var(--border-strong)"
            strokeWidth={1}
          />
          <line
            x1={padLeft}
            y1={padTop + plotH}
            x2={padLeft + plotW}
            y2={padTop + plotH}
            stroke="var(--border-strong)"
            strokeWidth={1}
          />
        </svg>
      </div>

      {/* Selected Epoch Inspector */}
      {activeEpoch && (
        <div className="grid gap-3 rounded-sm border border-hairline bg-void px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-ink-muted">Selected Halving Epoch</p>
            <p className="mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
              Epoch E{activeEpoch.epoch}
              {liveEpoch === activeEpoch.epoch ? ' (Active)' : ''}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-muted">Block Height Range</p>
            <p className="mt-0.5 font-mono text-sm text-ink-primary tabular-nums">
              {formatGroupedInt(activeEpoch.startBlock)} – {formatGroupedInt(activeEpoch.endBlock)}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-muted">Reward per Block</p>
            <p className="mt-0.5 font-mono text-sm text-brand-primary tabular-nums">
              {formatGroupedInt(activeEpoch.rewardZko)} ZKO
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-muted">Cumulative End-of-Epoch</p>
            <p className="mt-0.5 font-mono text-sm text-brand-signal tabular-nums">
              {formatSupplyCompact(activeEpoch.cumulativeZko)} ZKO ({activeEpoch.cumulativePct.toFixed(2)}%)
            </p>
          </div>
        </div>
      )}

      {/* Compact Audit Table */}
      <div className="overflow-x-auto rounded-sm border border-hairline">
        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
          <thead className="bg-raised text-ink-secondary">
            <tr>
              <th className="px-3 py-2 font-medium">Epoch</th>
              <th className="px-3 py-2 font-medium">Block Range</th>
              <th className="px-3 py-2 text-right font-medium">Block Reward</th>
              <th className="px-3 py-2 text-right font-medium">Epoch Issuance</th>
              <th className="px-3 py-2 text-right font-medium">Cumulative % of 21T</th>
            </tr>
          </thead>
          <tbody>
            {epochs.slice(0, 6).map((pt) => {
              const isLive = liveEpoch === pt.epoch;
              return (
                <tr
                  key={`row-${pt.epoch}`}
                  className={`border-t border-hairline ${isLive ? 'bg-brand-primary-subtle' : 'bg-surface'}`}
                >
                  <td className="px-3 py-2 font-mono text-ink-primary tabular-nums">
                    E{pt.epoch}
                    {isLive ? ' · Live' : ''}
                  </td>
                  <td className="px-3 py-2 font-mono text-ink-secondary tabular-nums">
                    {formatGroupedInt(pt.startBlock)} – {formatGroupedInt(pt.endBlock)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-ink-primary tabular-nums">
                    {formatGroupedInt(pt.rewardZko)} ZKO
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-ink-secondary tabular-nums">
                    {formatSupplyCompact(pt.epochIssuedZko)} ZKO
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-ink-primary tabular-nums">
                    {pt.cumulativePct.toFixed(2)}%
                  </td>
                </tr>
              );
            })}
            <tr className="border-t border-hairline bg-surface">
              <td className="px-3 py-2 font-mono text-ink-muted tabular-nums">
                E{MAX_HALVINGS}+
              </td>
              <td className="px-3 py-2 font-mono text-ink-muted tabular-nums">
                {formatGroupedInt(MAX_HALVINGS * HALVING_INTERVAL)}+
              </td>
              <td className="px-3 py-2 text-right font-mono text-ink-muted tabular-nums">
                0 ZKO
              </td>
              <td className="px-3 py-2 text-right font-mono text-ink-muted tabular-nums">
                0 ZKO
              </td>
              <td className="px-3 py-2 text-right font-mono text-ink-muted tabular-nums">
                &le; 100.00%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
