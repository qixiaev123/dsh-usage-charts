/**
 * Display formatting helpers for dsh-usage-charts.
 *
 * @module dsh-usage-charts/client/format
 */

/** Token formatter: compact units for cards/charts. */
const compact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
/** Exact integer formatter for tooltips and table details. */
const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Format an integer with thousands separators. */
export function fmtInt(value: number): string {
  return exact.format(Math.round(value));
}

/**
 * Format a token count compactly: `987`, `12.3K`, `4.56M`, `1.2B`.
 *
 * @param value - token count.
 */
export function fmtTokens(value: number): string {
  const rounded = Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  const abs = Math.abs(rounded);
  if (abs >= 1_000_000_000) return `${compact.format(rounded / 1_000_000_000)}B`;
  if (abs >= 1_000_000) return `${compact.format(rounded / 1_000_000)}M`;
  if (abs >= 10_000) return `${compact.format(rounded / 1_000)}K`;
  return exact.format(rounded);
}

/**
 * Format an estimated cost.
 *
 * @param value - cost in the report currency.
 * @param symbol - currency symbol.
 */
export function fmtCost(value: number, symbol: string): string {
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 1 ? 2 : 3;
  return `${symbol}${value.toFixed(digits)}`;
}

/** Format a 0-100 percentage with one decimal. */
export function fmtPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

/**
 * Format a timestamp as a short local time `HH:mm:ss`.
 *
 * @param time - epoch millis.
 */
export function fmtClock(time: number): string {
  const date = new Date(time);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Format a `YYYY-MM-DD` day as `M/D` for axis labels. */
export function fmtDayShort(day: string): string {
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return `${month}/${date}`;
}

/** Format a `YYYY-MM-DD` day as `YYYY年M月D日`-ish text used in tooltips. */
export function fmtDayLong(day: string): string {
  return `${day.slice(0, 4)}-${day.slice(5, 7)}-${day.slice(8, 10)}`;
}

/** Very small hash used to derive a stable color index from a category key. */
export function hashKey(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}
