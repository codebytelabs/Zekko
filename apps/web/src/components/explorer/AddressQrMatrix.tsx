// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo } from 'react';

const GRID_SIZE = 15;
const FINDER_SIZE = 4;

function isFinderCell(row: number, col: number): boolean {
 const inTopLeft = row < FINDER_SIZE && col < FINDER_SIZE;
 const inTopRight = row < FINDER_SIZE && col >= GRID_SIZE - FINDER_SIZE;
 const inBottomLeft = row >= GRID_SIZE - FINDER_SIZE && col < FINDER_SIZE;
 return inTopLeft || inTopRight || inBottomLeft;
}

function finderPixel(row: number, col: number): boolean {
 const localR = row >= GRID_SIZE - FINDER_SIZE ? row - (GRID_SIZE - FINDER_SIZE) : row;
 const localC = col >= GRID_SIZE - FINDER_SIZE ? col - (GRID_SIZE - FINDER_SIZE) : col;
 return (
 localR === 0 ||
 localR === FINDER_SIZE - 1 ||
 localC === 0 ||
 localC === FINDER_SIZE - 1
  );
}

/**
 * Pure client-side deterministic SVG visual fingerprint matrix for a Zekko address.
 * Zero external image API calls.
 */
export function AddressQrMatrix({
 address,
}: {
 address: string;
}): React.ReactElement {
 const cells = useMemo(() => {
 const clean = address.trim().toLowerCase();
 const seedBytes: number[] = [];
 for (let i = 0; i < clean.length; i++) {
 seedBytes.push(clean.charCodeAt(i));
    }
 if (seedBytes.length === 0) {
 seedBytes.push(42);
    }

 const active: { x: number; y: number }[] = [];
 const half = Math.ceil(GRID_SIZE / 2);

 for (let row = 0; row < GRID_SIZE; row++) {
 for (let col = 0; col < GRID_SIZE; col++) {
 if (isFinderCell(row, col)) {
 if (finderPixel(row, col)) {
 active.push({ x: col, y: row });
          }
 continue;
        }
 const mirrorCol = col < half ? col : GRID_SIZE - 1 - col;
 const idx = row * half + mirrorCol;
 const byteA = seedBytes[idx % seedBytes.length] ?? 0;
 const byteB = seedBytes[(idx * 7 + 3) % seedBytes.length] ?? 0;
 const hash = ((byteA * 31 + byteB * 17 + row * 13 + mirrorCol * 29) ^ (idx * 5)) & 0xff;
 if (hash % 2 === 0) {
 active.push({ x: col, y: row });
        }
      }
    }
 return active;
  }, [address]);

 const cellSize = 8;
 const pad = 12;
 const size = GRID_SIZE * cellSize + pad * 2;

 return (
    <figure className="inline-flex flex-col items-center gap-1.5 rounded-sm border border-hairline bg-surface p-2.5">
      <svg
 width={size}
 height={size}
 viewBox={`0 0 ${size} ${size}`}
 role="img"
 aria-label={`Visual hash matrix fingerprint for address ${address}`}
 className="rounded-xs bg-[#F8FAFC]"
      >
        <rect x="0" y="0" width={size} height={size} fill="#F8FAFC" />
        {cells.map((cell) => (
          <rect
 key={`${cell.x}-${cell.y}`}
 x={pad + cell.x * cellSize}
 y={pad + cell.y * cellSize}
 width={cellSize - 1}
 height={cellSize - 1}
 rx="1"
 fill="#0B1220"
          />
        ))}
        <rect
 x={pad + Math.floor(GRID_SIZE / 2) * cellSize - 1}
 y={pad + Math.floor(GRID_SIZE / 2) * cellSize - 1}
 width={cellSize + 1}
 height={cellSize + 1}
 rx="1.5"
 fill="#0D9488"
        />
      </svg>
      <figcaption className="font-mono text-[10px] text-ink-secondary">
 Address Matrix
      </figcaption>
    </figure>
  );
}
