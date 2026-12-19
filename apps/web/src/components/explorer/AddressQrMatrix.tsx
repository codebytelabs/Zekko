// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo } from 'react';
import QRCode from 'qrcode';

const QUIET_ZONE_MODULES = 4;

interface QrRenderData {
  moduleCount: number;
  pathData: string;
}

function buildQrSvgPath(value: string): QrRenderData | null {
  const clean = value.trim();
  if (!clean) return null;

  try {
    const qr = QRCode.create(clean, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const data = qr.modules.data;
    const parts: string[] = [];

    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        const isDark = Boolean(data[row * count + col]);
        if (isDark) {
          const x = col + QUIET_ZONE_MODULES;
          const y = row + QUIET_ZONE_MODULES;
          parts.push(`M${x},${y}h1v1h-1z`);
        }
      }
    }

    return {
      moduleCount: count,
      pathData: parts.join(''),
    };
  } catch {
    return null;
  }
}

/**
 * Real ISO/IEC 18004 scannable QR code rendered as crisp inline SVG (no external API calls).
 */
export function AddressQrMatrix({
  address,
  size = 152,
  label = 'Scan Address QR',
}: {
  address: string;
  size?: number;
  label?: string;
}): React.ReactElement {
  const cleanAddress = address.trim();
  const qrData = useMemo(() => buildQrSvgPath(cleanAddress), [cleanAddress]);

  const totalModules = qrData
    ? qrData.moduleCount + QUIET_ZONE_MODULES * 2
    : 29;

  return (
    <figure
      data-testid="address-qr-code"
      data-qr-value={cleanAddress}
      className="inline-flex flex-col items-center gap-1.5 rounded-sm border border-hairline bg-surface p-2.5"
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${totalModules} ${totalModules}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`Scannable QR code for Zekko address ${cleanAddress}`}
        className="rounded-xs bg-[#FFFFFF]"
      >
        <rect x="0" y="0" width={totalModules} height={totalModules} fill="#FFFFFF" />
        {qrData && <path d={qrData.pathData} fill="#0B1220" />}
      </svg>
      <figcaption className="font-mono text-[10px] text-ink-secondary">
        {label}
      </figcaption>
    </figure>
  );
}
