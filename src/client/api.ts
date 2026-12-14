/**
 * Client API surface used by the renderer: report fetching, persisted
 * preferences, and the small translation helper.
 *
 * The Client never computes statistics. It asks the Host for a document that
 * already carries the window + dimension aggregation, then renders it.
 *
 * @module dsh-usage-charts/client/api
 */

import type { DimensionKey, UsageReport, WindowKey } from '../shared/types.js';

/** Bound translate function injected by the slot runtime (`locale` registration). */
export interface Translate {
  (key: string, params?: Record<string, string | number>): string;
}

/** Props every slot component of this plugin may receive. */
export interface SlotProps {
  /** Bound translator, supplied by the slot runtime for a `locale` registration. */
  t?: Translate;
  /** Sidebar shell share (icon cells only). */
  wide?: boolean;
  /** Settings section shell share. */
  close?: () => void;
}

/** Windows in display order. */
export const WINDOWS: WindowKey[] = ['7d', '30d', '90d', '365d', 'all'];

/** Dimensions in display order. */
export const DIMENSIONS: DimensionKey[] = ['model', 'session', 'workspace', 'tool'];

/** Main-chart rendering mode: stacked bars or per-category lines. */
export type ChartMode = 'bar' | 'line';

/** Chart modes in display order. */
export const CHART_MODES: ChartMode[] = ['bar', 'line'];

/** Persisted UI state: the window, dimension and chart mode survive a reload. */
export interface Prefs {
  window: WindowKey;
  dimension: DimensionKey;
  /** Main-chart mode; defaults to the stacked bars. */
  chart: ChartMode;
}

/** The localStorage key holding {@link Prefs}. Versioned for safe migration. */
const PREFS_KEY = 'dsh-usage-panel:prefs.v1';

/** Default preferences on a first visit. */
export const DEFAULT_PREFS: Prefs = { window: '30d', dimension: 'model', chart: 'bar' };

/**
 * Read persisted preferences.
 *
 * The panel stores them in `localStorage`, which survives a page refresh and a
 * desktop-app restart because the embedded WebView keeps its origin storage.
 * Unknown/invalid values fall back to the defaults; prefs written before the
 * chart mode existed simply get the default mode.
 */
export function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw === null) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    const windowValue = WINDOWS.includes(parsed.window as WindowKey) ? (parsed.window as WindowKey) : DEFAULT_PREFS.window;
    const dimensionValue = DIMENSIONS.includes(parsed.dimension as DimensionKey)
      ? (parsed.dimension as DimensionKey)
      : DEFAULT_PREFS.dimension;
    const chartValue = CHART_MODES.includes(parsed.chart as ChartMode) ? (parsed.chart as ChartMode) : DEFAULT_PREFS.chart;
    return { window: windowValue, dimension: dimensionValue, chart: chartValue };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Persist preferences; storage failures (private mode, quota) are non-fatal. */
export function savePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Rendering must keep working without persistence.
  }
}

/**
 * Interpolate `{name}` placeholders in a translated string.
 *
 * @param text - template text.
 * @param params - values by placeholder name.
 */
export function interpolate(text: string, params?: Record<string, string | number>): string {
  if (params === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Build a translator over the slot-bound `t`.
 *
 * @param t - translator injected by the slot runtime, when available.
 */
export function makeTranslator(t?: Translate): Translate {
  if (typeof t !== 'function') return (key: string) => key;
  return (key: string, params?: Record<string, string | number>) => interpolate(t(key), params);
}

/** Query accepted by {@link fetchReport}. */
export interface ReportRequest {
  window: WindowKey;
  dimension: DimensionKey;
  drill: string | null;
  /** Bypass the Host's scan TTL (explicit user refresh). */
  refresh?: boolean;
}

/**
 * Fetch one report document from the Host.
 *
 * @param request - window / dimension / drill target.
 * @param signal - abort signal owned by the caller's effect.
 * @returns the aggregated document.
 */
export async function fetchReport(request: ReportRequest, signal: AbortSignal): Promise<UsageReport> {
  const params = new URLSearchParams({
    window: request.window,
    dim: request.dimension,
  });
  if (request.drill !== null && request.drill.length > 0) params.set('drill', request.drill);
  if (request.refresh === true) params.set('refresh', '1');
  const response = await fetch(`/api/usage-panel/report?${params.toString()}`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error.length > 0) detail = body.error;
    } catch {
      // keep the status-only message
    }
    throw new Error(detail);
  }
  return (await response.json()) as UsageReport;
}
