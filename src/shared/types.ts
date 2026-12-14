/**
 * Shared wire types for dsh-usage-charts.
 *
 * The Host computes the full report and sends it to the Client; the Client
 * only renders. Every number here is already aggregated on the Host, so the
 * browser never receives raw session log records.
 *
 * All day buckets and peak/off-peak decisions use **Beijing time (UTC+8)**
 * regardless of the machine's local timezone, because the peak-hour contract is
 * defined in Beijing time.
 *
 * @module dsh-usage-charts/shared
 */

/** Supported time windows. `all` means every day that recorded usage. */
export type WindowKey = '7d' | '30d' | '365d' | '90d' | 'all';

/** Supported ranking / coloring dimensions. */
export type DimensionKey = 'model' | 'session' | 'workspace' | 'tool';

/** Per-token-kind bucket; every figure is a token count. */
export interface TokenBuckets {
  /** Prompt tokens that were cache misses. */
  input: number;
  /** Completion tokens (reasoning tokens included, as the provider reports them). */
  output: number;
  /** Prompt tokens served from the cache ("cache hit"). */
  cacheRead: number;
  /** Prompt tokens written to the cache. */
  cacheWrite: number;
}

/** Price for one model, in `currency` per 1,000,000 tokens, at PEAK time. */
export interface PriceEntry {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Pricing facts surfaced to the UI so the estimate is explainable. */
export interface PricingView {
  currency: string;
  /** Currency symbol for display. */
  symbol: string;
  /** Price unit phrase, e.g. "1M tokens". */
  unit: string;
  /** Peak-hour ranges in Beijing time, `[startHour, endHour)` pairs. */
  peakWindows: Array<[number, number]>;
  /** Off-peak price is this fraction of the peak price. */
  offPeakRatio: number;
  /** Model ids that have a configured price. */
  pricedModels: string[];
  /** Models observed in the data that have no configured price. */
  unpricedModels: string[];
  /** Number of configured holiday dates treated as off-peak. */
  holidayCount: number;
  /** Human-readable explanation of how the estimate is produced. */
  note: string;
}

/** One stacked-bar segment inside a day. */
export interface SeriesSegment {
  /** Stable category key (see `RankRow.key`). */
  key: string;
  label: string;
  /** Tokens attributed to this category on this day. */
  value: number;
}

/** One day of the main stacked bar chart. */
export interface DaySeriesPoint {
  /** Beijing calendar day, `YYYY-MM-DD`. */
  day: string;
  /** Epoch millis of the Beijing day start (for sorting / labels). */
  time: number;
  total: number;
  calls: number;
  segments: SeriesSegment[];
}

/** One cell of the 52-week calendar heatmap. */
export interface HeatmapDay {
  day: string;
  time: number;
  total: number;
  calls: number;
  /** Category breakdown for the hover tooltip, descending by value. */
  segments: SeriesSegment[];
}

/** One week column of the calendar heatmap (Monday-first, `null` = future). */
export interface HeatmapWeek {
  weekStart: string;
  days: Array<HeatmapDay | null>;
}

/** One ranking row under the current window + dimension. */
export interface RankRow {
  /** Stable category key; used as the drill-down token. */
  key: string;
  /** Primary display name (model / session title / workspace name / tool name). */
  label: string;
  /** Secondary display text (workspace path, session id, tool call count, ...). */
  sublabel: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** input + output + cacheRead + cacheWrite. */
  total: number;
  /** Requests for non-tool dimensions; tool calls for the tool dimension. */
  calls: number;
  /** Distinct sessions contributing to this row. */
  sessions: number;
  /** Estimated cost, `null` when no contributing token has a configured price. */
  cost: number | null;
  /** Percentage of the window's total tokens, 0-100. */
  share: number;
}

/** Window totals. */
export interface UsageTotals extends TokenBuckets {
  total: number;
  calls: number;
  sessions: number;
  cost: number | null;
  /** Tokens whose model has a configured price. */
  pricedTokens: number;
  /** Tokens whose model has no configured price (excluded from cost). */
  unpricedTokens: number;
  /** cacheRead / (input + cacheRead + cacheWrite) * 100, or null. */
  cacheHitRate: number | null;
  /** Tokens spent inside peak hours. */
  peakTokens: number;
  /** Tokens spent outside peak hours. */
  offPeakTokens: number;
}

/** Facts about the Host-side scan that produced the report. */
export interface ScanInfo {
  /** Session logs considered. */
  sessions: number;
  /** Session log files read this scan. */
  filesRead: number;
  /** Session logs served from the incremental cache. */
  cacheHits: number;
  /** Session logs that needed a full re-read (new/changed/format-migrated). */
  cacheMisses: number;
  durationMs: number;
  scannedAt: number;
  /** Non-fatal per-file diagnostics. */
  warnings: string[];
  totalWarnings: number;
}

/** The complete document rendered by the Client. */
export interface UsageReport {
  generatedAt: number;
  window: WindowKey;
  dimension: DimensionKey;
  /** Category key being drilled into, or null for the aggregate view. */
  drill: string | null;
  /** Label of the drilled category, for the breadcrumb. */
  drillLabel: string | null;
  range: {
    /** First day included (Beijing day string), or null when no data. */
    fromDay: string | null;
    /** Last day included (Beijing day string), or null when no data. */
    toDay: string | null;
    timezone: string;
  };
  totals: UsageTotals;
  series: DaySeriesPoint[];
  heatmap: {
    weeks: HeatmapWeek[];
    max: number;
    fromDay: string | null;
    toDay: string | null;
  };
  ranking: RankRow[];
  /** Explanations the UI must show (tool attribution, estimate, holidays, ...). */
  notes: string[];
  pricing: PricingView;
  scan: ScanInfo;
  /** Window/ranking metadata the Client needs for controls. */
  meta: {
    topN: number;
    /** Total categories in the window (ranking may be truncated to topN). */
    categoryCount: number;
    /** True when the ranking is truncated. */
    truncated: boolean;
  };
}

/** Query for the Host report endpoint. */
export interface ReportQuery {
  window: WindowKey;
  dimension: DimensionKey;
  drill: string | null;
  topN?: number;
  refresh?: boolean;
}
