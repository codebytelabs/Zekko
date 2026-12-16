// SPDX-License-Identifier: MIT OR Apache-2.0
export const ZEK_PER_ZKO = 1000000000000000000n;
export const MIN_FEE_ZEK = '1000000000000000'; // 0.001 ZKO

export function formatZek(zekStr: string | null | undefined, fixed?: number): string {
  if (!zekStr) return '0';
  let n: bigint;
  try {
    n = BigInt(zekStr.replace(/\D.*$/, '') || '0');
  } catch {
    return '0';
  }
  const whole = n / ZEK_PER_ZKO;
  let frac = (n % ZEK_PER_ZKO).toString().padStart(18, '0');
  if (typeof fixed === 'number') {
    frac = frac.slice(0, Math.max(0, Math.min(18, fixed)));
  } else {
    frac = frac.replace(/0+$/, '');
  }
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

/** Parse ZKO decimal string → zek integer string. */
export function zkoToZek(amount: string): string {
  const [whole, fractional = ''] = amount.split('.');
  const padded = (fractional + '000000000000000000').slice(0, 18);
  return (BigInt(whole || '0') * ZEK_PER_ZKO + BigInt(padded)).toString();
}

export function feeZkoToZek(feeZko: number): string {
  return BigInt(Math.round(feeZko * 1e18)).toString();
}

export function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
