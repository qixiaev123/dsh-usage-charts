/**
 * Peak / off-peak cost estimation for dsh-usage-charts.
 *
 * The session log records token counts, never money. The panel therefore
 * estimates cost from a **price table supplied by configuration**:
 *
 *   cost = (input·p_in + cacheRead·p_read + cacheWrite·p_write + output·p_out) / 1e6 · factor
 *
 * where `factor` is 1 during peak hours and `offPeakRatio` (default 0.5) outside
 * them. Peak hours are defined by the product contract as Beijing time
 * (UTC+8), Monday–Friday, 09:00–12:00 and 14:00–18:00, excluding statutory
 * holidays. DSH does not ship a holiday calendar, so holidays are an explicit
 * configuration list (`holidays: ['2026-01-01', ...]`) instead of guessed data.
 *
 * Peak/off-peak only affects money. Both sides still contribute their full
 * token counts to every other figure.
 *
 * @module dsh-usage-charts/host/pricing
 */

import type { PriceEntry } from '../shared/types.js';

/** Tokens per price unit (`PriceEntry` is “per 1,000,000 tokens”). */
export const PRICE_UNIT_TOKENS = 1_000_000;

/** Milliseconds in one Beijing day. */
const DAY_MS = 86_400_000;

/** Beijing time is UTC+8 with no daylight saving. */
export const BEIJING_OFFSET_MS = 8 * 3_600_000;

/** A moment that the panel prices. */
export interface PricedSample {
  time: number;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Pricing policy resolved from plugin configuration. */
export interface PricingPolicy {
  /** Per-model peak prices; a missing model means "unpriced". */
  models: Record<string, PriceEntry>;
  /** Beijing-time hour ranges `[startHour, endHour)` priced at peak. */
  peakWindows: Array<[number, number]>;
  /** Off-peak price / peak price. */
  offPeakRatio: number;
  /** Beijing calendar days (`YYYY-MM-DD`) treated as off-peak. */
  holidays: Set<string>;
}

/** Result of pricing one sample or aggregate. */
export interface CostResult {
  /** Estimated cost; null when nothing priced contributed. */
  cost: number | null;
  /** Tokens that had a configured price. */
  pricedTokens: number;
  /** Tokens without a configured price. */
  unpricedTokens: number;
  /** Tokens priced at peak. */
  peakTokens: number;
  /** Tokens priced off-peak. */
  offPeakTokens: number;
}

/** Beijing calendar day (`YYYY-MM-DD`) for an epoch-millis instant. */
export function beijingDay(time: number): string {
  return new Date(time + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

/** Beijing weekday (`0` = Sunday … `6` = Saturday) for an epoch-millis instant. */
export function beijingWeekday(time: number): number {
  return new Date(time + BEIJING_OFFSET_MS).getUTCDay();
}

/** Beijing wall-clock hour (0–23) for an epoch-millis instant. */
export function beijingHour(time: number): number {
  return new Date(time + BEIJING_OFFSET_MS).getUTCHours();
}

/**
 * Epoch millis of the start of a Beijing calendar day.
 *
 * @param day - `YYYY-MM-DD` in Beijing time.
 */
export function beijingDayStart(day: string): number {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  return Date.UTC(year, month - 1, date) - BEIJING_OFFSET_MS;
}

/** Shift an epoch-millis instant by whole Beijing days. */
export function addDays(time: number, days: number): number {
  return time + days * DAY_MS;
}

/**
 * Whether an instant falls inside the configured peak windows.
 *
 * Weekends and configured holidays are always off-peak. When `peakWindows` is
 * empty (misconfiguration) every instant is off-peak rather than crashing.
 */
export function isPeakInstant(time: number, policy: PricingPolicy): boolean {
  const weekday = beijingWeekday(time);
  if (weekday === 0 || weekday === 6) return false;
  if (policy.holidays.has(beijingDay(time))) return false;
  const hour = beijingHour(time);
  for (const [start, end] of policy.peakWindows) {
    if (hour >= start && hour < end) return true;
  }
  return false;
}

/** Total tokens of a sample. */
export function tokensOf(sample: PricedSample): number {
  return sample.input + sample.output + sample.cacheRead + sample.cacheWrite;
}

/**
 * Estimated cost of one usage sample.
 *
 * @returns cost plus the token bookkeeping the UI shows; `cost` is null when the
 *   model has no configured price.
 */
export function priceSample(sample: PricedSample, policy: PricingPolicy): CostResult {
  const tokens = tokensOf(sample);
  const price = policy.models[sample.model];
  const peak = isPeakInstant(sample.time, policy);
  if (price === undefined) {
    return {
      cost: null,
      pricedTokens: 0,
      unpricedTokens: tokens,
      peakTokens: peak ? tokens : 0,
      offPeakTokens: peak ? 0 : tokens,
    };
  }
  const unit =
    (sample.input * price.input +
      sample.cacheRead * price.cacheRead +
      sample.cacheWrite * price.cacheWrite +
      sample.output * price.output) /
    PRICE_UNIT_TOKENS;
  const factor = peak ? 1 : policy.offPeakRatio;
  return {
    cost: unit * factor,
    pricedTokens: tokens,
    unpricedTokens: 0,
    peakTokens: peak ? tokens : 0,
    offPeakTokens: peak ? 0 : tokens,
  };
}

/** Add a cost result into an accumulator (mutating). */
export function accumulateCost(target: CostResult, source: CostResult): CostResult {
  target.cost = (target.cost ?? 0) + (source.cost ?? 0);
  if (target.cost === 0 && source.cost === null) target.cost = null;
  target.pricedTokens += source.pricedTokens;
  target.unpricedTokens += source.unpricedTokens;
  target.peakTokens += source.peakTokens;
  target.offPeakTokens += source.offPeakTokens;
  return target;
}

/** A zeroed cost accumulator. */
export function zeroCost(): CostResult {
  return {
    cost: null,
    pricedTokens: 0,
    unpricedTokens: 0,
    peakTokens: 0,
    offPeakTokens: 0,
  };
}
