/**
 * Plugin configuration for dsh-usage-charts.
 *
 * The Cordis row's `config` object is trusted but not type-checked: this module
 * validates and normalizes it into {@link HostSettings}, so a typo in
 * `cordis.patch.yml` degrades to a documented default instead of crashing the
 * plugin's activation (a throwing Host plugin would take the whole composition
 * row down).
 *
 * Everything is overridable from the profile's own `cordis.patch.yml`:
 *
 * ```yaml
 * - id: usage-panel
 *   name: dsh-usage-charts
 *   config:
 *     topN: 15
 *     pricing:
 *       deepseek-flash: { input: 2, output: 3, cacheRead: 0.2, cacheWrite: 2 }
 *     holidays: ['2026-01-01', '2026-02-17']
 * ```
 *
 * @module dsh-usage-charts/host/config
 */

import os from 'node:os';
import path from 'node:path';
import type { PriceEntry } from '../shared/types.js';

/** Resolved DSH home (`$DSH_HOME`, else `~/.dsh`) — the same convention the Harness uses. */
export function dshHome(): string {
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  return path.join(os.homedir(), '.dsh');
}

/** Fully resolved settings used by the scanner, aggregator, and route handlers. */
export interface HostSettings {
  /** Persistence root holding `<workspace>/<session>/session*.jsonl[.zstd]`. */
  sessionRoot: string;
  /** Incremental cache file. */
  cacheFile: string;
  /** Milliseconds a scan result is reused. */
  cacheTtlMs: number;
  /** Ranking rows returned to the Client. */
  topN: number;
  /** Weekly columns in the calendar heatmap (52 = one year). */
  maxHeatmapWeeks: number;
  /** Safety cap for a daily series (days); older days are folded into one bar. */
  maxSeriesDays: number;
  /** Off-peak price divisor: off-peak = peak × offPeakRatio. */
  offPeakRatio: number;
  /** Beijing-time peak hour ranges, `[start, end)`. */
  peakWindows: Array<[number, number]>;
  /** Beijing holiday dates (off-peak all day). */
  holidays: string[];
  /** Currency code shown with estimates. */
  currency: string;
  /** Currency symbol for compact display. */
  currencySymbol: string;
  /** Price unit phrase. */
  priceUnit: string;
  /** Peak price per 1M tokens for each model. */
  pricing: Record<string, PriceEntry>;
  /** Explanation attached to the pricing view. */
  pricingNote: string;
  /** Delay before the first background warm-up scan. */
  warmupDelayMs: number;
}

/**
 * Example default prices, in CNY per 1,000,000 tokens at PEAK time.
 *
 * These are **placeholders**, not an official price list: session logs carry
 * token counts but no price, and the Harness exposes no text-token price sheet
 * to plugins. Override them in `cordis.patch.yml` with the values from your own
 * billing statement. Models without an entry are reported as unpriced and are
 * excluded from the estimate instead of being priced at zero.
 */
const EXAMPLE_PRICING: Record<string, PriceEntry> = {
  'deepseek-flash': { input: 2, cacheRead: 0.2, cacheWrite: 2, output: 3 },
  'deepseek-v4-flash': { input: 2, cacheRead: 0.2, cacheWrite: 2, output: 3 },
  'deepseek-chat': { input: 4, cacheRead: 0.4, cacheWrite: 4, output: 12 },
  'deepseek-reasoner': { input: 4, cacheRead: 1, cacheWrite: 4, output: 16 },
};

/** Build the default settings, derived from `$DSH_HOME`. */
export function defaultSettings(): HostSettings {
  const home = dshHome();
  return {
    sessionRoot: path.join(home, 'sessions'),
    cacheFile: path.join(home, 'storages', 'usage-panel', 'cache.json'),
    cacheTtlMs: 8_000,
    topN: 10,
    maxHeatmapWeeks: 52,
    maxSeriesDays: 800,
    offPeakRatio: 0.5,
    peakWindows: [
      [9, 12],
      [14, 18],
    ],
    holidays: [],
    currency: 'CNY',
    currencySymbol: '¥',
    priceUnit: '1M tokens',
    pricing: { ...EXAMPLE_PRICING },
    pricingNote:
      '费用为估算值：会话日志只记录 token 数，不含价格。单价来自插件配置 pricing（默认值为示例，请按实际账单在 cordis.patch.yml 覆盖）；未配置单价的模型不计入估算。',
    warmupDelayMs: 1_500,
  };
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function asNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  return list.map((item) => item.trim());
}

function normalizePeakWindows(value: unknown): Array<[number, number]> | undefined {
  if (!Array.isArray(value)) return undefined;
  const windows: Array<[number, number]> = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const start = item[0];
    const end = item[1];
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    const a = Math.max(0, Math.min(23, Math.trunc(start)));
    const b = Math.max(1, Math.min(24, Math.trunc(end)));
    if (b > a) windows.push([a, b]);
  }
  return windows;
}

function normalizePrice(value: unknown): PriceEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const read = (key: string): number => {
    const raw = record[key];
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 0;
  };
  return {
    input: read('input'),
    output: read('output'),
    cacheRead: read('cacheRead'),
    cacheWrite: read('cacheWrite'),
  };
}

function normalizePricing(value: unknown, fallback: Record<string, PriceEntry>): Record<string, PriceEntry> {
  const pricing: Record<string, PriceEntry> = { ...fallback };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return pricing;
  for (const [model, raw] of Object.entries(value as Record<string, unknown>)) {
    if (model.length === 0) continue;
    if (raw === null) {
      delete pricing[model];
      continue;
    }
    const price = normalizePrice(raw);
    if (price !== null) pricing[model] = price;
  }
  return pricing;
}

/** ISO `YYYY-MM-DD` validation used for the holiday list. */
function isDayString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * Validate and normalize the raw Loader row config.
 *
 * @param raw - the row's `config` object as parsed from the patch layer.
 * @returns complete settings; unknown keys are ignored, invalid values fall
 *   back to the documented default.
 */
export function normalizeConfig(raw: unknown): HostSettings {
  const defaults = defaultSettings();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return defaults;
  const config = raw as Record<string, unknown>;

  const holidays = asStringList(config.holidays) ?? [];
  const peakWindows = normalizePeakWindows(config.peakWindows);

  return {
    sessionRoot: asString(
      config.sessionRoot,
      typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
        ? path.join(process.env.DSH_HOME, 'sessions')
        : defaults.sessionRoot,
    ),
    cacheFile: asString(config.cacheFile, defaults.cacheFile),
    cacheTtlMs: asNumber(config.cacheTtlMs, defaults.cacheTtlMs, 0, 600_000),
    topN: Math.trunc(asNumber(config.topN, defaults.topN, 1, 50)),
    maxHeatmapWeeks: Math.trunc(asNumber(config.maxHeatmapWeeks, defaults.maxHeatmapWeeks, 1, 104)),
    maxSeriesDays: Math.trunc(asNumber(config.maxSeriesDays, defaults.maxSeriesDays, 31, 5_000)),
    offPeakRatio: asNumber(config.offPeakRatio, defaults.offPeakRatio, 0, 1),
    peakWindows: peakWindows !== undefined && peakWindows.length > 0 ? peakWindows : defaults.peakWindows,
    holidays: holidays.filter(isDayString),
    currency: asString(config.currency, defaults.currency),
    currencySymbol: asString(config.currencySymbol, defaults.currencySymbol),
    priceUnit: asString(config.priceUnit, defaults.priceUnit),
    pricing: normalizePricing(config.pricing, defaults.pricing),
    pricingNote: asString(config.pricingNote, defaults.pricingNote),
    warmupDelayMs: asNumber(config.warmupDelayMs, defaults.warmupDelayMs, 0, 60_000),
  };
}
