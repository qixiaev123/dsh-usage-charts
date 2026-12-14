/**
 * Report aggregation for dsh-usage-charts.
 *
 * The Host folds the scanner's compact per-request records into ONE document for
 * the requested window + dimension. The Client receives only this document —
 * never raw log records — and re-renders it for another window by asking for a
 * different document.
 *
 * All bucketing is in Beijing time (UTC+8), matching the peak-hour contract.
 *
 * Dimension semantics (stated in the report's `notes`):
 *
 * - `model` / `session` / `workspace`: each usage sample is one request, so
 *   `calls` is the request count and the sample's tokens belong to exactly one
 *   category.
 * - `tool`: a step's tokens are attributed to the tools the model requested in
 *   that same (turn, step), split evenly across those calls, because the log
 *   records token usage per completion — not per tool call. `calls` is then the
 *   number of tool calls. A completion that requested no tool still consumed
 *   tokens, so it lands in the explicit “无工具调用” category with 0 calls.
 *
 * @module dsh-usage-charts/host/aggregate
 */

import path from 'node:path';
import type {
  DaySeriesPoint,
  DimensionKey,
  HeatmapDay,
  HeatmapWeek,
  PricingView,
  RankRow,
  ReportQuery,
  SeriesSegment,
  UsageReport,
  UsageTotals,
  WindowKey,
} from '../shared/types.js';
import type { HostSettings } from './config.js';
import {
  accumulateCost,
  beijingDay,
  beijingDayStart,
  beijingWeekday,
  isPeakInstant,
  priceSample,
  tokensOf,
  zeroCost,
  type CostResult,
  type PricingPolicy,
} from './pricing.js';
import type { CachedSessionState, CompactRecord, ScanInfo } from './scanner.js';

/** Milliseconds in one day. */
const DAY_MS = 86_400_000;

/** Category key used for the stacked bars beyond the top-N ranking. */
export const OTHER_CATEGORY = '__other__';

/** Category key for completions that requested no tool (tool dimension only). */
export const NO_TOOL_CATEGORY = 'tool:__none__';

/** Category key for sessions whose log has no workspace path. */
export const UNKNOWN_WORKSPACE_CATEGORY = 'workspace:__unknown__';

/** The five windows in display order. */
export const WINDOW_KEYS: WindowKey[] = ['7d', '30d', '90d', '365d', 'all'];

/** The four dimensions in display order. */
export const DIMENSION_KEYS: DimensionKey[] = ['model', 'session', 'workspace', 'tool'];

/** Window → number of Beijing days including today (`all` has no fixed size). */
const WINDOW_DAYS: Record<Exclude<WindowKey, 'all'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '365d': 365,
};

/** A category reference for one record under one dimension. */
interface CatRef {
  key: string;
  label: string;
  sublabel: string;
  /** Token weight of this category for the record (sums to 1 across a record). */
  weight: number;
  /** Calls contributed by this category for the record (dimension-specific). */
  calls: number;
}

/** Ranking accumulator for one category. */
interface RankBucket {
  key: string;
  label: string;
  sublabel: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  calls: number;
  sessions: Set<string>;
  cost: number;
  pricedTokens: number;
  unpricedTokens: number;
  providers: Set<string>;
}

/** Options for {@link buildReport}. */
export interface BuildOptions {
  /** Override “now” (tests / reproducible reports). */
  now?: number;
  /** Override the ranking size. */
  topN?: number;
}

function isWindowKey(value: string | null | undefined): value is WindowKey {
  return typeof value === 'string' && (WINDOW_KEYS as string[]).includes(value);
}

function isDimensionKey(value: string | null | undefined): value is DimensionKey {
  return typeof value === 'string' && (DIMENSION_KEYS as string[]).includes(value);
}

/**
 * Validate a raw `window` query value.
 *
 * @param value - raw value from the request.
 * @returns the parsed window, defaulting to `30d`.
 */
export function parseWindow(value: string | null | undefined): WindowKey {
  return isWindowKey(value) ? value : '30d';
}

/**
 * Validate a raw `dimension` query value.
 *
 * @param value - raw value from the request.
 * @returns the parsed dimension, defaulting to `model`.
 */
export function parseDimension(value: string | null | undefined): DimensionKey {
  return isDimensionKey(value) ? value : 'model';
}

/**
 * Parse a URL query object into a normalized report query.
 *
 * @param params - `URLSearchParams` or a plain record.
 */
export function parseQuery(params: URLSearchParams): ReportQuery {
  const windowValue = params.get('window');
  const dimensionValue = params.get('dim');
  const drillRaw = params.get('drill');
  const topRaw = params.get('top');
  const top = topRaw === null ? undefined : Number.parseInt(topRaw, 10);
  return {
    window: parseWindow(windowValue),
    dimension: parseDimension(dimensionValue),
    drill: drillRaw !== null && drillRaw.length > 0 ? drillRaw : null,
    topN: typeof top === 'number' && Number.isFinite(top) ? top : undefined,
    refresh: params.get('refresh') === '1',
  };
}

/** Shared per-report pricing policy. */
function policyOf(settings: HostSettings): PricingPolicy {
  return {
    models: settings.pricing,
    peakWindows: settings.peakWindows,
    offPeakRatio: settings.offPeakRatio,
    holidays: new Set(settings.holidays),
  };
}

/** Last path segment of a workspace path, handling both separators. */
function basenameOf(cwd: string | null): string {
  if (cwd === null || cwd.length === 0) return '';
  const trimmed = cwd.replace(/[\\/]+$/, '');
  const segment = trimmed.split(/[\\/]/).pop();
  return segment !== undefined && segment.length > 0 ? segment : trimmed;
}

/** Display title for a session: explicit title, first user text, then id. */
function sessionTitleOf(session: CachedSessionState): string {
  const title = session.title ?? session.fallbackTitle;
  if (title !== null && title.trim().length > 0) return title.trim();
  const id = session.header.id ?? session.key;
  const short = id.split(/[\\/]/).pop() ?? id;
  return `会话 ${short.slice(-8)}`;
}

/** Short identifier shown as the session row's sublabel. */
function sessionShortIdOf(session: CachedSessionState): string {
  const id = session.header.id ?? session.key;
  return id.split(/[\\/]/).pop() ?? id;
}

/** Resolve the categories a record contributes to under one dimension. */
function categoriesOf(
  record: CompactRecord,
  session: CachedSessionState,
  dimension: DimensionKey,
): CatRef[] {
  switch (dimension) {
    case 'model': {
      const provider = record.p ?? '';
      return [
        {
          key: `model:${record.m}`,
          label: record.m,
          sublabel: provider.length > 0 ? provider : '',
          weight: 1,
          calls: 1,
        },
      ];
    }
    case 'session': {
      const cwd = session.header.cwd;
      return [
        {
          key: `session:${session.key}`,
          label: sessionTitleOf(session),
          sublabel: [basenameOf(cwd), sessionShortIdOf(session)].filter((part) => part.length > 0).join(' · '),
          weight: 1,
          calls: 1,
        },
      ];
    }
    case 'workspace': {
      const cwd = session.header.cwd;
      if (cwd === null || cwd.length === 0) {
        return [
          {
            key: UNKNOWN_WORKSPACE_CATEGORY,
            label: '未知工作区',
            sublabel: '日志未记录 cwd',
            weight: 1,
            calls: 1,
          },
        ];
      }
      return [
        {
          key: `workspace:${cwd}`,
          label: basenameOf(cwd),
          sublabel: cwd,
          weight: 1,
          calls: 1,
        },
      ];
    }
    case 'tool': {
      const tools = record.tools;
      if (tools.length === 0) {
        return [
          {
            key: NO_TOOL_CATEGORY,
            label: '（无工具调用）',
            sublabel: '该次补全未请求工具',
            weight: 1,
            calls: 0,
          },
        ];
      }
      const weight = 1 / tools.length;
      const counts = new Map<string, number>();
      for (const tool of tools) counts.set(tool, (counts.get(tool) ?? 0) + 1);
      const refs: CatRef[] = [];
      for (const [tool, count] of counts) {
        refs.push({
          key: `tool:${tool}`,
          label: tool,
          sublabel: '工具调用',
          weight: weight * count,
          calls: count,
        });
      }
      return refs;
    }
    default:
      return [];
  }
}

function bucketOf(map: Map<string, RankBucket>, ref: CatRef): RankBucket {
  let bucket = map.get(ref.key);
  if (bucket === undefined) {
    bucket = {
      key: ref.key,
      label: ref.label,
      sublabel: ref.sublabel,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      calls: 0,
      sessions: new Set(),
      cost: 0,
      pricedTokens: 0,
      unpricedTokens: 0,
      providers: new Set(),
    };
    map.set(ref.key, bucket);
  }
  return bucket;
}

function addWeighted(bucket: RankBucket, record: CompactRecord, weight: number): void {
  bucket.input += record.input * weight;
  bucket.output += record.output * weight;
  bucket.cacheRead += record.cacheRead * weight;
  bucket.cacheWrite += record.cacheWrite * weight;
  bucket.total +=
    (record.input + record.output + record.cacheRead + record.cacheWrite) * weight;
}

function round(value: number): number {
  return Math.round(value);
}

function roundCost(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** A mutable heatmap accumulator. */
interface HeatBucket {
  total: number;
  calls: number;
  cats: Map<string, { label: string; value: number }>;
}

function heatOf(map: Map<string, HeatBucket>, day: string): HeatBucket {
  let bucket = map.get(day);
  if (bucket === undefined) {
    bucket = { total: 0, calls: 0, cats: new Map() };
    map.set(day, bucket);
  }
  return bucket;
}

function addHeat(bucket: HeatBucket, key: string, label: string, value: number, calls: number): void {
  bucket.total += value;
  bucket.calls += calls;
  if (value === 0) return;
  const entry = bucket.cats.get(key);
  if (entry === undefined) bucket.cats.set(key, { label, value });
  else entry.value += value;
}

/** Sort heat segments descending and keep the six largest plus "other". */
function heatSegments(bucket: HeatBucket | undefined): SeriesSegment[] {
  if (bucket === undefined) return [];
  const entries = [...bucket.cats.entries()]
    .map(([key, value]) => ({ key, label: value.label, value: Math.round(value.value) }))
    .filter((segment) => segment.value > 0)
    .sort((left, right) => right.value - left.value);
  if (entries.length <= 7) return entries;
  const head = entries.slice(0, 6);
  const rest = entries.slice(6).reduce((sum, segment) => sum + segment.value, 0);
  head.push({ key: OTHER_CATEGORY, label: '其他', value: rest });
  return head;
}

/**
 * Build the full report document.
 *
 * @param sessions - scanner output (compact per-request records).
 * @param settings - resolved plugin settings (pricing, topN, ...).
 * @param query - requested window / dimension / drill-down.
 * @param scanInfo - diagnostics from the scan that produced `sessions`.
 * @param options - optional clock override for tests.
 */
export function buildReport(
  sessions: readonly CachedSessionState[],
  settings: HostSettings,
  query: ReportQuery,
  scanInfo: ScanInfo,
  options: BuildOptions = {},
): UsageReport {
  const now = options.now ?? Date.now();
  const topN = Math.max(1, Math.min(50, options.topN ?? query.topN ?? settings.topN));
  const policy = policyOf(settings);
  const dimension = query.dimension;
  const window = query.window;
  const drill = query.drill;

  const todayDay = beijingDay(now);
  const todayStart = beijingDayStart(todayDay);

  // --- window range -------------------------------------------------------
  let fromStart: number;
  if (window === 'all') {
    let earliest: number | null = null;
    for (const session of sessions) {
      for (const record of session.records) {
        if (earliest === null || record.t < earliest) earliest = record.t;
      }
    }
    fromStart = earliest === null ? todayStart : beijingDayStart(beijingDay(earliest));
  } else {
    fromStart = todayStart - (WINDOW_DAYS[window] - 1) * DAY_MS;
  }
  const maxSeriesDays = settings.maxSeriesDays;
  const earliestAllowed = todayStart - (maxSeriesDays - 1) * DAY_MS;
  let truncated = false;
  if (fromStart < earliestAllowed) {
    fromStart = earliestAllowed;
    truncated = true;
  }

  // --- heatmap range (last N weeks aligned to Monday) ---------------------
  const heatWeeks = Math.max(1, settings.maxHeatmapWeeks);
  const weekday = beijingWeekday(todayStart); // 0 = Sunday
  const thisMonday = todayStart - ((weekday + 6) % 7) * DAY_MS;
  const heatStart = thisMonday - (heatWeeks - 1) * 7 * DAY_MS;

  // --- pass A: ranking ----------------------------------------------------
  const ranking = new Map<string, RankBucket>();
  const totals: UsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    calls: 0,
    sessions: 0,
    cost: null,
    pricedTokens: 0,
    unpricedTokens: 0,
    cacheHitRate: null,
    peakTokens: 0,
    offPeakTokens: 0,
  };
  const costAcc = zeroCost();
  costAcc.cost = 0;
  const sessionKeys = new Set<string>();
  const unpricedModels = new Set<string>();
  sessionKeys.clear();

  for (const session of sessions) {
    for (const record of session.records) {
      if (record.t < fromStart || record.t > now) continue;
      const tokens = record.input + record.output + record.cacheRead + record.cacheWrite;
      if (tokens === 0 && record.tools.length === 0) continue;
      const sampleCost: CostResult = priceSample(
        {
          time: record.t,
          model: record.m,
          input: record.input,
          output: record.output,
          cacheRead: record.cacheRead,
          cacheWrite: record.cacheWrite,
        },
        policy,
      );
      const peak = isPeakInstant(record.t, policy);
      totals.input += record.input;
      totals.output += record.output;
      totals.cacheRead += record.cacheRead;
      totals.cacheWrite += record.cacheWrite;
      totals.total += tokens;
      totals.calls += 1;
      totals.peakTokens += peak ? tokens : 0;
      totals.offPeakTokens += peak ? 0 : tokens;
      totals.pricedTokens += sampleCost.pricedTokens;
      totals.unpricedTokens += sampleCost.unpricedTokens;
      accumulateCost(costAcc, sampleCost);
      if (sampleCost.unpricedTokens > 0) unpricedModels.add(record.m);
      sessionKeys.add(session.key);

      for (const ref of categoriesOf(record, session, dimension)) {
        const bucket = bucketOf(ranking, ref);
        addWeighted(bucket, record, ref.weight);
        bucket.calls += ref.calls;
        bucket.sessions.add(session.key);
        if (record.p !== null) bucket.providers.add(record.p);
        if (sampleCost.cost !== null) bucket.cost += sampleCost.cost * ref.weight;
        bucket.pricedTokens += sampleCost.pricedTokens * ref.weight;
        bucket.unpricedTokens += sampleCost.unpricedTokens * ref.weight;
      }
    }

    // Tool calls whose step produced no usage sample still count as calls.
    if (dimension === 'tool') {
      for (const orphan of session.orphanCalls) {
        if (orphan.t < fromStart || orphan.t > now) continue;
        const key = `tool:${orphan.name}`;
        const bucket = bucketOf(ranking, {
          key,
          label: orphan.name,
          sublabel: '工具调用',
          weight: 0,
          calls: 1,
        });
        bucket.calls += 1;
        bucket.sessions.add(session.key);
      }
    }
  }

  // --- resolve ranking ----------------------------------------------------
  const rankingRows: RankRow[] = [...ranking.values()]
    .filter((bucket) => bucket.total > 0 || bucket.calls > 0)
    .sort((left, right) => right.total - left.total || right.calls - left.calls)
    .map((bucket) => {
      const total = round(bucket.total);
      const share = totals.total > 0 ? (bucket.total / totals.total) * 100 : 0;
      const providerLabel =
        dimension === 'model' && bucket.providers.size > 1 ? [...bucket.providers].sort().join(' / ') : bucket.sublabel;
      return {
        key: bucket.key,
        label: bucket.label,
        sublabel: providerLabel,
        input: round(bucket.input),
        output: round(bucket.output),
        cacheRead: round(bucket.cacheRead),
        cacheWrite: round(bucket.cacheWrite),
        total,
        calls: bucket.calls,
        sessions: bucket.sessions.size,
        cost: bucket.pricedTokens > 0 ? roundCost(bucket.cost) : null,
        share: Math.round(share * 100) / 100,
      };
    });

  totals.sessions = sessionKeys.size;
  totals.cost = costAcc.pricedTokens > 0 ? roundCost(costAcc.cost ?? 0) : null;
  const promptTokens = totals.input + totals.cacheRead + totals.cacheWrite;
  totals.cacheHitRate = promptTokens > 0 ? Math.round((totals.cacheRead / promptTokens) * 1000) / 10 : null;

  const chartKeys = rankingRows.slice(0, topN).map((row) => row.key);
  const chartLabels = new Map(chartKeys.map((key) => [key, ranking.get(key)?.label ?? key]));
  const drillLabel = drill === null ? null : ranking.get(drill)?.label ?? null;

  // --- pass B: daily series + calendar heatmap ----------------------------
  const seriesDays: DaySeriesPoint[] = [];
  const daySegments = new Map<string, Map<string, number>>();
  const dayCalls = new Map<string, number>();
  const heat = new Map<string, HeatBucket>();

  const chartKeyOf = (key: string): string => (chartKeys.includes(key) ? key : OTHER_CATEGORY);

  for (const session of sessions) {
    for (const record of session.records) {
      if (record.t > now) continue;
      const tokens = record.input + record.output + record.cacheRead + record.cacheWrite;
      if (tokens === 0 && record.tools.length === 0) continue;
      const refs = categoriesOf(record, session, dimension);
      const inWindow = record.t >= fromStart;
      const inHeat = record.t >= heatStart;
      if (!inWindow && !inHeat) continue;
      const day = beijingDay(record.t);
      for (const ref of refs) {
        const weightedTokens = tokens * ref.weight;
        if (drill !== null && ref.key !== drill) continue;
        if (inWindow) {
          let map = daySegments.get(day);
          if (map === undefined) {
            map = new Map();
            daySegments.set(day, map);
          }
          const key = drill !== null ? '__drill__' : chartKeyOf(ref.key);
          map.set(key, (map.get(key) ?? 0) + weightedTokens);
          if (ref.key !== NO_TOOL_CATEGORY) dayCalls.set(day, (dayCalls.get(day) ?? 0) + ref.calls);
        }
        if (inHeat) {
          const bucket = heatOf(heat, day);
          addHeat(bucket, drill !== null ? '__drill__' : ref.key, drill !== null ? drillLabel ?? '' : ref.label, weightedTokens, ref.calls);
        }
        if (inWindow && drill === null && !chartKeys.includes(ref.key)) {
          // Folded into OTHER_CATEGORY by chartKeyOf already.
          void 0;
        }
      }
      // A drilled tool that the record does not mention still contributes its
      // heatmap call count: handled above through ref.calls.
    }
  }

  const chartCategoryList: Array<{ key: string; label: string }> =
    drill !== null
      ? [{ key: '__drill__', label: drillLabel ?? drill }]
      : chartKeys.map((key) => ({ key, label: chartLabels.get(key) ?? key }));
  if (drill === null) chartCategoryList.push({ key: OTHER_CATEGORY, label: '其他' });

  const dayCount = Math.floor((todayStart - fromStart) / DAY_MS) + 1;
  for (let index = 0; index < dayCount; index += 1) {
    const time = fromStart + index * DAY_MS;
    const day = beijingDay(time);
    const map = daySegments.get(day);
    const segments: SeriesSegment[] = [];
    let total = 0;
    for (const category of chartCategoryList) {
      const value = map?.get(category.key) ?? 0;
      if (value <= 0) continue;
      segments.push({ key: category.key, label: category.label, value: round(value) });
      total += value;
    }
    seriesDays.push({
      day,
      time,
      total: round(total),
      calls: dayCalls.get(day) ?? 0,
      segments,
    });
  }

  const weeks: HeatmapWeek[] = [];
  let heatMax = 0;
  for (let weekIndex = 0; weekIndex < heatWeeks; weekIndex += 1) {
    const weekStart = heatStart + weekIndex * 7 * DAY_MS;
    const days: Array<HeatmapDay | null> = [];
    for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
      const time = weekStart + dayIndex * DAY_MS;
      if (time > todayStart) {
        days.push(null);
        continue;
      }
      const day = beijingDay(time);
      const bucket = heat.get(day);
      const total = bucket === undefined ? 0 : round(bucket.total);
      if (total > heatMax) heatMax = total;
      days.push({
        day,
        time,
        total,
        calls: bucket?.calls ?? 0,
        segments: heatSegments(bucket),
      });
    }
    weeks.push({ weekStart: beijingDay(weekStart), days });
  }

  // --- notes --------------------------------------------------------------
  // Only data-specific caveats live here. The generic explanations (peak-hour
  // definition, price-source disclaimer, tool attribution, data source) are
  // localized on the Client, so they follow the active language.
  const notes: string[] = [];
  if (unpricedModels.size > 0) {
    notes.push(`未配置单价的模型未计入费用估算：${[...unpricedModels].sort().join('、')}。`);
  }
  if (settings.holidays.length > 0) {
    notes.push(`已按配置将 ${String(settings.holidays.length)} 个法定节假日计为空闲价（北京时间）。`);
  } else {
    notes.push('未配置法定节假日（holidays），高峰判定只按工作日与时段计算。');
  }
  if (truncated) {
    notes.push(`时间跨度超过 ${String(maxSeriesDays)} 天，按天曲线只展示最近 ${String(maxSeriesDays)} 天；排行与统计仍覆盖所选窗口。`);
  }
  if (scanInfo.totalWarnings > 0) {
    notes.push(`${String(scanInfo.totalWarnings)} 个会话日志未能完整读取（见扫描警告），统计可能偏低。`);
  }

  const pricing: PricingView = {
    currency: settings.currency,
    symbol: settings.currencySymbol,
    unit: settings.priceUnit,
    peakWindows: settings.peakWindows,
    offPeakRatio: settings.offPeakRatio,
    pricedModels: Object.keys(settings.pricing).sort(),
    unpricedModels: [...unpricedModels].sort(),
    holidayCount: settings.holidays.length,
    note: settings.pricingNote,
  };

  return {
    generatedAt: now,
    window,
    dimension,
    drill,
    drillLabel,
    range: {
      fromDay: seriesDays.length > 0 ? seriesDays[0].day : null,
      toDay: seriesDays.length > 0 ? seriesDays[seriesDays.length - 1].day : null,
      timezone: 'Asia/Shanghai',
    },
    totals,
    series: seriesDays,
    heatmap: {
      weeks,
      max: heatMax,
      fromDay: weeks.length > 0 ? weeks[0].weekStart : null,
      toDay: todayDay,
    },
    ranking: rankingRows.slice(0, topN),
    notes,
    pricing,
    scan: scanInfo,
    meta: {
      topN,
      categoryCount: rankingRows.length,
      truncated: rankingRows.length > topN,
    },
  };
}

/** Format an epoch-millis instant as a Beijing `YYYY-MM-DD HH:mm` string (diagnostics). */
export function formatBeijing(time: number): string {
  return new Date(time + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 16);
}

/** Join a workspace path and a file name with the platform separator (helper used by tests). */
export function describePath(dir: string, name: string): string {
  return path.join(dir, name);
}
