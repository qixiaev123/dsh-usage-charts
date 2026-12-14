/**
 * Lightweight chart components for dsh-usage-charts.
 *
 * Three views, all plain inline SVG — no charting library, no canvas, no layout
 * measurement beyond the container's own width for tooltip clamping:
 *
 * - `StackedChart`: one stacked bar per day, segments per category;
 * - `LineChart`: one polyline per category (Codex-style trend view), with a
 *   clickable legend that can temporarily hide a series;
 * - `CalendarHeatmap`: 52-week calendar grid with a per-day breakdown tooltip.
 *
 * They render a document the Host already aggregated, so they never compute
 * statistics beyond stacking the pre-computed segments.
 *
 * @module dsh-usage-charts/client/charts
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { DaySeriesPoint, HeatmapDay, SeriesSegment, UsageReport } from '../shared/types.js';
import type { Translate } from './api.js';
import { fmtDayLong, fmtDayShort, fmtInt, fmtPercent, fmtTokens } from './format.js';
import { axisMaxFor, clampYScale, formatYScale, isClipped, stepYScale } from './zoom.js';

/** Colour palette for stacked categories (works on light and dark themes). */
const PALETTE = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#6366f1',
];

/** Neutral colour for the folded “other” bucket. */
const OTHER_COLOR = '#94a3b8';

/** Brand-ish colour for the drilled category. */
const DRILL_COLOR = 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary, #3b82f6))';

/**
 * Stable colour per category key, ordered by the report's ranking.
 *
 * @param report - the rendered document.
 * @returns key → CSS colour.
 */
export function categoryColors(report: UsageReport): Map<string, string> {
  const colors = new Map<string, string>();
  report.ranking.forEach((row, index) => {
    colors.set(row.key, PALETTE[index % PALETTE.length] ?? OTHER_COLOR);
  });
  colors.set('__other__', OTHER_COLOR);
  colors.set('__drill__', DRILL_COLOR);
  return colors;
}

/** Legend entries: every segment key that can appear in the daily series. */
function legendEntries(report: UsageReport): Array<{ key: string; label: string }> {
  const entries: Array<{ key: string; label: string }> = [];
  const seen = new Set<string>();
  const push = (key: string, label: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ key, label });
  };
  if (report.drill !== null) {
    push('__drill__', report.drillLabel ?? report.drill);
    return entries;
  }
  for (const row of report.ranking) push(row.key, row.label);
  const hasOther = report.series.some((point) => point.segments.some((segment) => segment.key === '__other__'));
  if (hasOther) push('__other__', '其他');
  return entries;
}

interface TipProps {
  /** Horizontal anchor, relative to the chart wrapper. */
  left: number;
  /** Vertical anchor, relative to the chart wrapper. */
  top: number;
  children: React.ReactNode;
}

/**
 * One absolutely-positioned tooltip bubble.
 *
 * Placement is driven by the pointer: the bubble sits BELOW the cursor so it
 * never covers the line/segment being inspected, and only its horizontal
 * position is clamped to the chart width.
 */
function Tip({ left, top, children }: TipProps): JSX.Element {
  return (
    <div className="du-tip" role="tooltip" style={{ left: `${left}px`, top: `${top}px` }}>
      {children}
    </div>
  );
}

/** Pointer offset (relative to the wrapper) → tooltip anchor below the cursor. */
function tipAnchor(wrap: HTMLElement | null, x: number, y: number): { left: number; top: number } {
  const width = wrap?.clientWidth ?? 320;
  return {
    left: Math.max(130, Math.min(x, width - 130)),
    top: Math.max(4, y + 16),
  };
}

/** Per-chart clip-path id sequence (the charts are client-only, so a counter is enough). */
let clipSequence = 0;

/** Allocate one `clipPath` id for a chart instance. */
function nextClipId(): string {
  clipSequence += 1;
  return `du-chart-clip-${clipSequence}`;
}

/** Vertical (usage) zoom shared by the daily charts. */
interface ChartZoomProps {
  /** Vertical scale: 1 = fit the data, >1 = magnify the value axis. */
  yScale?: number;
  /** Change handler supplied by the dashboard's zoom controls. */
  onYScale?: (scale: number) => void;
}

interface StackedChartProps extends ChartZoomProps {
  report: UsageReport;
  t: Translate;
}

/**
 * Daily stacked bars: one bar per day, one segment per category.
 *
 * @param props.report - aggregated document.
 * @param props.t - bound translator.
 */
export function StackedChart({ report, t, yScale, onYScale }: StackedChartProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; day: DaySeriesPoint } | null>(null);

  const days = report.series;
  const colors = useMemo(() => categoryColors(report), [report]);
  const legend = useMemo(() => legendEntries(report), [report]);
  const total = days.reduce((sum, day) => sum + day.total, 0);
  const scale = clampYScale(yScale ?? 1);

  const count = Math.max(1, days.length);
  const barWidth = count <= 14 ? 26 : count <= 31 ? 16 : count <= 62 ? 10 : count <= 120 ? 6 : count <= 240 ? 4 : 2.4;
  const gap = Math.max(1, Math.round(barWidth * 0.16));
  const leftPad = 46;
  const rightPad = 10;
  const plotW = Math.max(240, count * (barWidth + gap));
  const width = leftPad + plotW + rightPad;
  const plotH = 190;
  const axisH = 22;
  const height = plotH + axisH;
  const dataMax = Math.max(1, ...days.map((day) => day.total));
  const axisMax = axisMaxFor(niceCeil(dataMax), scale);
  const clipped = isClipped(dataMax, axisMax);
  const clipId = useMemo(() => nextClipId(), []);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.ceil(count / Math.max(3, Math.floor(plotW / 64))));

  // Ctrl/⌘ + wheel zooms the VALUE axis in place. A plain wheel keeps scrolling
  // the page, so the chart never hijacks a normal scroll gesture.
  const liveRef = useRef({ scale, onYScale });
  liveRef.current = { scale, onYScale };
  useEffect(() => {
    const element = wrapRef.current?.querySelector<HTMLElement>('.du-chartScroll') ?? null;
    if (element === null) return;
    const onWheel = (event: WheelEvent): void => {
      const current = liveRef.current;
      if (current.onYScale === undefined) return;
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      current.onYScale(stepYScale(current.scale, event.deltaY > 0 ? -1 : 1));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  if (total === 0) {
    return <p className="du-empty">{t('chart.empty')}</p>;
  }

  const showTip = (event: React.MouseEvent, day: DaySeriesPoint): void => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    setHover({ x: event.clientX - rect.left, y: event.clientY - rect.top, day });
  };
  const tip = hover === null ? null : tipAnchor(wrapRef.current, hover.x, hover.y);

  return (
    <div className="du-chartWrap" ref={wrapRef}>
      <div className="du-legend">
        {legend.map((entry) => (
          <span className="du-legendItem" key={entry.key}>
            <span className="du-swatch" style={{ background: colors.get(entry.key) ?? OTHER_COLOR }} />
            {entry.key === '__other__' ? t('chart.other') : entry.label}
          </span>
        ))}
      </div>
      <div className="du-chartScroll">
        <svg
          className="du-chartSvg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={t('chart.title')}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={leftPad} y={0} width={plotW} height={plotH} />
            </clipPath>
          </defs>
          {ticks.map((fraction) => {
            const value = axisMax * fraction;
            const y = plotH - plotH * fraction + 0.5;
            return (
              <g key={`tick-${fraction}`}>
                <line
                  x1={leftPad}
                  x2={leftPad + plotW}
                  y1={y}
                  y2={y}
                  stroke="var(--dsw-alias-border-l1)"
                  strokeWidth={fraction === 0 ? 1 : 0.5}
                />
                <text x={leftPad - 6} y={y + 3} textAnchor="end">
                  {fmtTokens(value)}
                </text>
              </g>
            );
          })}
          {clipped ? (
            <text className="du-clipNote" x={leftPad + plotW} y={12} textAnchor="end">
              {t('chart.clipped')}
            </text>
          ) : null}
          <g clipPath={`url(#${clipId})`}>
            {days.map((day, index) => {
              const x = leftPad + index * (barWidth + gap);
            let cursor = 0;
            const hovered = hover !== null && hover.day.day === day.day && hover.day.time === day.time;
            return (
              <g
                key={day.day}
                className="du-bar"
                onMouseEnter={(event) => showTip(event, day)}
                onMouseMove={(event) => showTip(event, day)}
                onMouseLeave={() => setHover(null)}
              >
                <rect
                  className="du-barHit"
                  x={x - Math.max(1, gap / 2)}
                  y={0}
                  width={barWidth + gap}
                  height={plotH}
                  rx={3}
                />
                {day.segments.map((segment) => {
                  const segmentHeight = (segment.value / axisMax) * plotH;
                  const y = plotH - cursor - segmentHeight;
                  cursor += segmentHeight;
                  return (
                    <rect
                      key={segment.key}
                      className="du-barSegment"
                      x={x}
                      y={y}
                      width={barWidth}
                      height={Math.max(0.4, segmentHeight)}
                      rx={Math.min(2, barWidth / 3)}
                      fill={colors.get(segment.key) ?? OTHER_COLOR}
                      opacity={hovered ? 0.88 : 1}
                    >
                      <title>{`${day.day} · ${segment.label}: ${fmtInt(segment.value)}`}</title>
                    </rect>
                  );
                })}
                {index % labelStep === 0 || index === days.length - 1 ? (
                  <text x={x + barWidth / 2} y={plotH + 14} textAnchor="middle">
                    {fmtDayShort(day.day)}
                  </text>
                ) : null}
              </g>
            );
            })}
          </g>
        </svg>
      </div>
      {hover !== null && tip !== null ? (
        <Tip left={tip.left} top={tip.top}>
          <div className="du-tipTitle">{fmtDayLong(hover.day.day)}</div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('chart.tokens')}</span>
            <span>{fmtInt(hover.day.total)}</span>
          </div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('chart.calls')}</span>
            <span>{fmtInt(hover.day.calls)}</span>
          </div>
          {hover.day.segments.length > 0 ? <div className="du-tipSep" /> : null}
          {hover.day.segments
            .slice()
            .sort((left, right) => right.value - left.value)
            .slice(0, 6)
            .map((segment) => (
              <div className="du-tipRow" key={segment.key}>
                <span style={{ color: colors.get(segment.key) ?? OTHER_COLOR }}>{segment.label}</span>
                <span>
                  {fmtTokens(segment.value)} · {fmtPercent((segment.value / Math.max(1, hover.day.total)) * 100)}
                </span>
              </div>
            ))}
        </Tip>
      ) : null}
    </div>
  );
}

/** Round a maximum up to a human-friendly value (1/2/5 × 10^n). */
function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

interface LineChartProps extends ChartZoomProps {
  report: UsageReport;
  t: Translate;
}

/**
 * Codex-style trend view: one polyline per category over the selected window.
 *
 * The y axis is tokens per day (not cumulative), so a line height can be read
 * the same way as a stacked bar. A vertical crosshair and tooltip show the exact
 * day; clicking a legend item temporarily hides that series (useful when one
 * model dominates the scale).
 *
 * @param props.report - aggregated document (daily series with segments).
 * @param props.t - bound translator.
 */
export function LineChart({ report, t, yScale, onYScale }: LineChartProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set<string>());

  // A new window/dimension/drill means a different series set: drop the
  // temporary visibility overrides so the view opens fully populated.
  useEffect(() => {
    setHidden(new Set<string>());
  }, [report.window, report.dimension, report.drill]);

  const days = report.series;
  const colors = useMemo(() => categoryColors(report), [report]);
  const legend = useMemo(() => legendEntries(report), [report]);
  const total = days.reduce((sum, day) => sum + day.total, 0);

  const seriesKeys = legend
    .map((entry) => entry.key)
    .filter((key) => key !== '__other__' || days.some((day) => day.segments.some((segment) => segment.key === '__other__')));

  const valuesOf = (key: string): number[] =>
    days.map((day) => day.segments.find((segment) => segment.key === key)?.value ?? 0);

  const toggleVisible = (key: string): void => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const count = Math.max(1, days.length);
  const leftPad = 46;
  const rightPad = 16;
  const topPad = 10;
  const plotH = 190;
  const axisH = 22;
  const pointStep = count <= 14 ? 46 : count <= 31 ? 28 : count <= 62 ? 16 : count <= 120 ? 9 : count <= 240 ? 5 : 2.6;
  const plotW = Math.max(260, count * pointStep);
  const width = leftPad + plotW + rightPad;
  const height = topPad + plotH + axisH;

  // The value axis fits the VISIBLE series only, so hiding a dominant line
  // re-fits the chart to the remaining lines.
  const visibleSeriesKeys = seriesKeys.filter((key) => !hidden.has(key));
  const dataMax = Math.max(1, ...visibleSeriesKeys.flatMap((key) => valuesOf(key)));
  const scale = clampYScale(yScale ?? 1);
  const axisMax = axisMaxFor(niceCeil(dataMax), scale);
  const clipped = isClipped(dataMax, axisMax);
  const clipId = useMemo(() => nextClipId(), []);

  const step = count === 1 ? plotW : plotW / (count - 1);
  const xOf = (index: number): number => (count === 1 ? leftPad + plotW / 2 : leftPad + index * step);
  const yOf = (value: number): number => topPad + plotH - (value / axisMax) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.ceil(count / Math.max(3, Math.floor(plotW / 64))));
  const showDots = count <= 62;

  // Ctrl/⌘ + wheel zooms the VALUE axis in place. A plain wheel keeps scrolling
  // the page, so the chart never hijacks a normal scroll gesture.
  const liveRef = useRef({ scale, onYScale });
  liveRef.current = { scale, onYScale };
  useEffect(() => {
    const element = wrapRef.current?.querySelector<HTMLElement>('.du-chartScroll') ?? null;
    if (element === null) return;
    const onWheel = (event: WheelEvent): void => {
      const current = liveRef.current;
      if (current.onYScale === undefined) return;
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      current.onYScale(stepYScale(current.scale, event.deltaY > 0 ? -1 : 1));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  if (total === 0) {
    return <p className="du-empty">{t('chart.empty')}</p>;
  }

  const showTip = (event: React.MouseEvent, index: number): void => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    setHover({ index, x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  const hoverDay = hover !== null ? days[hover.index] : undefined;
  const hoverIndex = hover !== null ? hover.index : -1;
  const hoverX = hover !== null ? xOf(hover.index) : 0;
  const tip = hover === null ? null : tipAnchor(wrapRef.current, hover.x, hover.y);

  return (
    <div className="du-chartWrap" ref={wrapRef}>
      <div className="du-legend">
        {legend.map((entry) => {
          const hiddenSeries = hidden.has(entry.key);
          return (
            <button
              key={entry.key}
              type="button"
              className="du-legendItem du-legendButton"
              data-hidden={hiddenSeries}
              aria-pressed={!hiddenSeries}
              title={t('chart.toggleSeries')}
              onClick={() => toggleVisible(entry.key)}
            >
              <span className="du-swatch" style={{ background: colors.get(entry.key) ?? OTHER_COLOR }} />
              {entry.key === '__other__' ? t('chart.other') : entry.label}
            </button>
          );
        })}
      </div>
      <div className="du-chartScroll">
        <svg
          className="du-chartSvg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={t('chart.title')}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={leftPad} y={topPad} width={plotW} height={plotH} />
            </clipPath>
          </defs>
          {ticks.map((fraction) => {
            const value = axisMax * fraction;
            const y = topPad + plotH - plotH * fraction + 0.5;
            return (
              <g key={`tick-${fraction}`}>
                <line
                  x1={leftPad}
                  x2={leftPad + plotW}
                  y1={y}
                  y2={y}
                  stroke="var(--dsw-alias-border-l1)"
                  strokeWidth={fraction === 0 ? 1 : 0.5}
                />
                <text x={leftPad - 6} y={y + 3} textAnchor="end">
                  {fmtTokens(value)}
                </text>
              </g>
            );
          })}
          {clipped ? (
            <text className="du-clipNote" x={leftPad + plotW} y={topPad + 2} textAnchor="end">
              {t('chart.clipped')}
            </text>
          ) : null}
          {hoverDay !== undefined ? (
            <line
              x1={hoverX}
              x2={hoverX}
              y1={topPad}
              y2={topPad + plotH}
              stroke="var(--dsw-alias-border-l2)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          ) : null}
          <g clipPath={`url(#${clipId})`}>
            {seriesKeys.map((key) => {
              if (hidden.has(key)) return null;
            const values = valuesOf(key);
            const points = values.map((value, index) => `${xOf(index)},${yOf(value)}`).join(' ');
            const color = colors.get(key) ?? OTHER_COLOR;
            return (
              <g key={key}>
                <polyline
                  points={points}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {showDots
                  ? values.map((value, index) => (
                      <circle
                        key={index}
                        cx={xOf(index)}
                        cy={yOf(value)}
                        r={hoverIndex === index ? 3.6 : 2.2}
                        fill={color}
                        stroke="var(--dsw-alias-bg-base)"
                        strokeWidth={hoverIndex === index ? 1.4 : 0.8}
                      />
                    ))
                  : null}
                {!showDots && hoverDay !== undefined ? (
                  <circle cx={hoverX} cy={yOf(values[hoverIndex] ?? 0)} r={3.2} fill={color} />
                ) : null}
              </g>
            );
            })}
          </g>
          {days.map((day, index) => {
            const center = xOf(index);
            const hitWidth = count === 1 ? plotW : Math.max(2, step);
            return (
              <rect
                key={day.day}
                className="du-barHit"
                x={center - hitWidth / 2}
                y={topPad}
                width={hitWidth}
                height={plotH}
                onMouseEnter={(event) => showTip(event, index)}
                onMouseMove={(event) => showTip(event, index)}
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
          {days.map((day, index) =>
            index % labelStep === 0 || index === days.length - 1 ? (
              <text key={`label-${day.day}`} x={xOf(index)} y={topPad + plotH + 14} textAnchor="middle">
                {fmtDayShort(day.day)}
              </text>
            ) : null,
          )}
        </svg>
      </div>
      {hoverDay !== undefined && tip !== null ? (
        <Tip left={tip.left} top={tip.top}>
          <div className="du-tipTitle">{fmtDayLong(hoverDay.day)}</div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('chart.tokens')}</span>
            <span>{fmtInt(hoverDay.total)}</span>
          </div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('chart.calls')}</span>
            <span>{fmtInt(hoverDay.calls)}</span>
          </div>
          {hoverDay.segments.length > 0 ? <div className="du-tipSep" /> : null}
          {hoverDay.segments
            .slice()
            .sort((left, right) => right.value - left.value)
            .slice(0, 8)
            .map((segment) => (
              <div className="du-tipRow" key={segment.key}>
                <span style={{ color: colors.get(segment.key) ?? OTHER_COLOR }}>{segment.label}</span>
                <span>
                  {fmtTokens(segment.value)} · {fmtPercent((segment.value / Math.max(1, hoverDay.total)) * 100)}
                </span>
              </div>
            ))}
        </Tip>
      ) : null}
    </div>
  );
}

interface HeatmapProps {
  report: UsageReport;
  t: Translate;
}

/**
 * 52-week calendar heatmap (Monday-first), with a hover breakdown.
 *
 * @param props.report - aggregated document holding `heatmap.weeks`.
 * @param props.t - bound translator.
 */
export function CalendarHeatmap({ report, t }: HeatmapProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; day: HeatmapDay } | null>(null);

  const weeks = report.heatmap.weeks;
  const max = Math.max(1, report.heatmap.max);
  const cell = 11;
  const step = cell + 3;
  const labelW = 26;
  const topPad = 16;
  const width = labelW + weeks.length * step;
  const height = topPad + 7 * step;

  const monthLabels = useMemo(() => {
    const labels: Array<{ x: number; label: string }> = [];
    let lastMonth = '';
    weeks.forEach((week, index) => {
      const month = week.weekStart.slice(5, 7);
      if (month !== lastMonth) {
        lastMonth = month;
        labels.push({ x: labelW + index * step, label: `${Number(month)}月` });
      }
    });
    return labels;
  }, [weeks]);

  const levelOf = (total: number): number => {
    if (total <= 0) return 0;
    return Math.min(5, Math.max(1, Math.ceil((total / max) * 5)));
  };

  const showTip = (event: React.MouseEvent, day: HeatmapDay): void => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    setHover({ x: event.clientX - rect.left, y: event.clientY - rect.top, day });
  };
  const tip = hover === null ? null : tipAnchor(wrapRef.current, hover.x, hover.y);

  const weekdayLabels: Array<{ row: number; label: string }> = [
    { row: 0, label: '一' },
    { row: 2, label: '三' },
    { row: 4, label: '五' },
  ];

  return (
    <div className="du-heatWrap" ref={wrapRef}>
      <div className="du-chartScroll">
        <svg
          className="du-heatSvg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={t('heatmap.title')}
        >
          {monthLabels.map((entry) => (
            <text key={`month-${entry.x}`} x={entry.x} y={10}>
              {entry.label}
            </text>
          ))}
          {weekdayLabels.map((entry) => (
            <text key={`weekday-${entry.row}`} x={0} y={topPad + entry.row * step + cell - 1}>
              {entry.label}
            </text>
          ))}
          {weeks.map((week, weekIndex) =>
            week.days.map((day, dayIndex) => {
              if (day === null) return null;
              const x = labelW + weekIndex * step;
              const y = topPad + dayIndex * step;
              return (
                <rect
                  key={day.day}
                  className="du-heatCell"
                  data-level={levelOf(day.total)}
                  x={x}
                  y={y}
                  width={cell}
                  height={cell}
                  rx={2.5}
                  onMouseEnter={(event) => showTip(event, day)}
                  onMouseMove={(event) => showTip(event, day)}
                  onMouseLeave={() => setHover(null)}
                >
                  <title>{`${day.day} · ${fmtInt(day.total)} tokens`}</title>
                </rect>
              );
            }),
          )}
        </svg>
      </div>
      <div className="du-heatFooter">
        <span>{t('heatmap.less')}</span>
        <span className="du-heatScale">
          {[1, 2, 3, 4, 5].map((level) => (
            <span key={level} style={{ opacity: level / 5 + 0.1 }} />
          ))}
        </span>
        <span>{t('heatmap.more')}</span>
      </div>
      {hover !== null && tip !== null ? (
        <Tip left={tip.left} top={tip.top}>
          <div className="du-tipTitle">{fmtDayLong(hover.day.day)}</div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('heatmap.total')}</span>
            <span>{fmtInt(hover.day.total)}</span>
          </div>
          <div className="du-tipRow">
            <span className="du-tipMuted">{t('heatmap.calls')}</span>
            <span>{fmtInt(hover.day.calls)}</span>
          </div>
          {hover.day.segments.length > 0 ? <div className="du-tipSep" /> : null}
          {hover.day.segments.slice(0, 6).map((segment) => (
            <TipRow key={segment.key} segment={segment} total={hover.day.total} />
          ))}
          {hover.day.calls === 0 && hover.day.total === 0 ? (
            <div className="du-tipMuted">{t('heatmap.noData')}</div>
          ) : null}
        </Tip>
      ) : null}
    </div>
  );
}

/** One category row inside a day tooltip. */
function TipRow({ segment, total }: { segment: SeriesSegment; total: number }): JSX.Element {
  return (
    <div className="du-tipRow">
      <span>{segment.label}</span>
      <span>
        {fmtTokens(segment.value)} · {fmtPercent((segment.value / Math.max(1, total)) * 100)}
      </span>
    </div>
  );
}
