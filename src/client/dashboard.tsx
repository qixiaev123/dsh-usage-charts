/**
 * The dashboard rendered by dsh-usage-charts in two seats:
 *
 * - `main` keyed panel (sidebar icon → full central panel), and
 * - `settings.section` (a “用量统计” page inside desktop Settings).
 *
 * Both seats share {@link Dashboard}; only the outer scroll/width wrapper and the
 * leading copy differ. State that must survive a reload (time window, dimension
 * and chart mode) lives in `localStorage`; the Host owns everything else.
 *
 * @module dsh-usage-charts/client/dashboard
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RankRow, UsageReport, UsageTotals } from '../shared/types.js';
import {
  CHART_MODES,
  DIMENSIONS,
  WINDOWS,
  fetchReport,
  loadPrefs,
  makeTranslator,
  savePrefs,
  type ChartMode,
  type Prefs,
  type SlotProps,
  type Translate,
} from './api.js';
import { CalendarHeatmap, LineChart, StackedChart } from './charts.js';
import { fmtClock, fmtCost, fmtInt, fmtPercent, fmtTokens } from './format.js';
import { MAX_Y_SCALE, MIN_Y_SCALE, clampYScale, formatYScale, stepYScale } from './zoom.js';

/** Fetch state for the current query. */
interface ReportState {
  loading: boolean;
  report: UsageReport | null;
  error: string | null;
}

/** Auto-refresh period while the page is visible. */
const AUTO_REFRESH_MS = 60_000;

/**
 * Full central panel entry (`main` slot).
 *
 * @param props - slot props (`t` bound by the slot runtime).
 */
export function UsagePage({ t }: SlotProps): JSX.Element {
  const translate = useMemo(() => makeTranslator(t), [t]);
  return (
    <div className="du-page">
      <div className="du-scroll">
        <div className="du-content">
          <Dashboard variant="page" t={translate} />
        </div>
      </div>
    </div>
  );
}

/**
 * Settings section entry (`settings.section` slot).
 *
 * @param props - slot props (`t` bound by the slot runtime).
 */
export function UsageSettingsSection({ t }: SlotProps): JSX.Element {
  const translate = useMemo(() => makeTranslator(t), [t]);
  return (
    <div className="du-settingsRoot">
      <div className="du-content">
        <Dashboard variant="settings" t={translate} />
      </div>
    </div>
  );
}

interface DashboardProps {
  variant: 'page' | 'settings';
  t: Translate;
}

/** Shared dashboard body. */
function Dashboard({ variant, t }: DashboardProps): JSX.Element {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const [drill, setDrill] = useState<string | null>(null);
  const [yScale, setYScale] = useState(1);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<ReportState>({ loading: true, report: null, error: null });
  const forceRefresh = useRef(false);

  // Persist the window + dimension so a reload / app restart keeps the view.
  useEffect(() => {
    savePrefs(prefs);
  }, [prefs]);

  // Drilling is tied to one dimension: clear it when the dimension changes.
  useEffect(() => {
    setDrill(null);
  }, [prefs.dimension]);

  // A different window/dimension/drill means a different value profile: drop
  // the vertical magnification so the chart re-fits the new data.
  useEffect(() => {
    setYScale(1);
  }, [prefs.window, prefs.dimension, drill]);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    setState((previous) => ({ ...previous, loading: true, error: null }));
    fetchReport(
      { window: prefs.window, dimension: prefs.dimension, drill, refresh: forceRefresh.current },
      controller.signal,
    )
      .then((report) => {
        if (!disposed) setState({ loading: false, report, error: null });
      })
      .catch((error: unknown) => {
        if (disposed) return;
        const message = error instanceof Error ? error.message : String(error);
        setState((previous) => ({ ...previous, loading: false, error: message }));
      })
      .finally(() => {
        forceRefresh.current = false;
      });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [prefs.window, prefs.dimension, drill, tick]);

  // Periodic refresh while the panel is visible (the Host scan itself is TTL-cached).
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((value) => value + 1);
    }, AUTO_REFRESH_MS);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') setTick((value) => value + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const refresh = useCallback(() => {
    forceRefresh.current = true;
    setTick((value) => value + 1);
  }, []);

  const report = state.report;
  const selectWindow = (next: Prefs['window']): void => {
    if (next === prefs.window) return;
    setPrefs((previous) => ({ ...previous, window: next }));
  };
  const selectDimension = (next: Prefs['dimension']): void => {
    if (next === prefs.dimension) return;
    setPrefs((previous) => ({ ...previous, dimension: next }));
  };
  const selectChart = (next: ChartMode): void => {
    if (next === prefs.chart) return;
    setPrefs((previous) => ({ ...previous, chart: next }));
  };

  // Vertical (usage) zoom lives above both chart modes, so switching bar ↔ line
  // keeps the magnification; the charts re-fit their own value axis.
  const verticalScale = clampYScale(yScale);
  const canZoomOut = verticalScale > MIN_Y_SCALE;
  const canZoomIn = verticalScale < MAX_Y_SCALE;
  const zoomBy = (direction: 1 | -1): void => setYScale(stepYScale(verticalScale, direction));
  const zoomLabel = verticalScale === 1 ? t('chart.zoom.fit') : formatYScale(verticalScale);
  const toggleDrill = (row: RankRow): void => {
    setDrill((current) => (current === row.key ? null : row.key));
  };

  return (
    <>
      <header className="du-header">
        <div className="du-heading">
          <h1 className="du-title">{t('panel.title')}</h1>
          <p className="du-subtitle">
            {variant === 'settings' && report === null ? t('panel.settingsHint') : t('panel.subtitle')}
          </p>
        </div>
        <div className="du-actions">
          {report !== null ? <span className="du-updated">{t('panel.updated', { time: fmtClock(report.generatedAt) })}</span> : null}
          <button type="button" className="du-button" onClick={refresh} disabled={state.loading}>
            {state.loading ? t('panel.loading') : t('panel.refresh')}
          </button>
        </div>
      </header>

      {state.error !== null ? (
        <div className="du-banner" role="alert">
          <span className="du-bannerBody">{t('error.load', { message: state.error })}</span>
          <button type="button" className="du-button" onClick={refresh}>
            {t('panel.retry')}
          </button>
        </div>
      ) : null}

      <div className="du-controls">
        <div className="du-controlGroup">
          <span className="du-controlLabel">{t('window.label')}</span>
          <div className="du-tabs" role="group" aria-label={t('window.label')}>
            {WINDOWS.map((value) => (
              <button
                key={value}
                type="button"
                className="du-tab"
                aria-pressed={prefs.window === value}
                onClick={() => selectWindow(value)}
              >
                {t(`window.${value}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="du-controlGroup">
          <span className="du-controlLabel">{t('dim.label')}</span>
          <div className="du-tabs" role="group" aria-label={t('dim.label')}>
            {DIMENSIONS.map((value) => (
              <button
                key={value}
                type="button"
                className="du-tab"
                aria-pressed={prefs.dimension === value}
                onClick={() => selectDimension(value)}
              >
                {t(`dim.${value}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {report === null ? (
        state.loading ? (
          <p className="du-empty">{t('panel.loading')}</p>
        ) : state.error === null ? (
          <p className="du-empty">{t('panel.empty')}</p>
        ) : null
      ) : (
        <>
          <SummaryCards report={report} t={t} />
          <section className="du-section">
            <div className="du-sectionHead">
              <h2 className="du-sectionTitle">{t('chart.title')}</h2>
              <div className="du-headRight">
                <p className="du-hint">{prefs.chart === 'line' ? t('chart.hintLine') : t('chart.hint')}</p>
                <div className="du-zoom" role="group" aria-label={t('chart.zoom.label')} title={t('chart.zoom.hint')}>
                  <button
                    type="button"
                    className="du-zoomBtn"
                    aria-label={t('chart.zoom.out')}
                    disabled={!canZoomOut}
                    onClick={() => zoomBy(-1)}
                  >
                    −
                  </button>
                  <span className="du-zoomRange">{zoomLabel}</span>
                  <button
                    type="button"
                    className="du-zoomBtn"
                    aria-label={t('chart.zoom.in')}
                    disabled={!canZoomIn}
                    onClick={() => zoomBy(1)}
                  >
                    ＋
                  </button>
                  <button
                    type="button"
                    className="du-zoomReset"
                    disabled={verticalScale === 1}
                    onClick={() => setYScale(1)}
                  >
                    {t('chart.zoom.reset')}
                  </button>
                </div>
                <div className="du-tabs" role="group" aria-label={t('chart.mode.label')}>
                  {CHART_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className="du-tab"
                      aria-pressed={prefs.chart === mode}
                      onClick={() => selectChart(mode)}
                    >
                      {t(`chart.mode.${mode}`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {report.drill !== null ? (
              <div className="du-drillBar">
                <span>
                  {t('chart.drillPrefix')}
                  {report.drillLabel ?? report.drill}
                </span>
                <button type="button" className="du-drillClear" onClick={() => setDrill(null)}>
                  {t('chart.drillClear')}
                </button>
              </div>
            ) : null}
            {prefs.chart === 'line' ? (
              <LineChart report={report} t={t} yScale={verticalScale} onYScale={setYScale} />
            ) : (
              <StackedChart report={report} t={t} yScale={verticalScale} onYScale={setYScale} />
            )}
          </section>

          <section className="du-section">
            <div className="du-sectionHead">
              <h2 className="du-sectionTitle">{t('heatmap.title')}</h2>
              <p className="du-hint">{t('heatmap.hint')}</p>
            </div>
            <CalendarHeatmap report={report} t={t} />
          </section>

          <section className="du-section">
            <div className="du-sectionHead">
              <h2 className="du-sectionTitle">{t('table.title')}</h2>
              <p className="du-hint">{t('table.hint')}</p>
            </div>
            <RankingTable report={report} selected={drill} onSelect={toggleDrill} t={t} />
            {report.meta.truncated ? (
              <p className="du-countNote">
                {t('table.truncated', { top: report.meta.topN, total: report.meta.categoryCount })}
              </p>
            ) : null}
          </section>

          <NotesPanel report={report} t={t} />
        </>
      )}
    </>
  );
}

export interface SummaryCardsProps {
  report: UsageReport;
  t: Translate;
}

/** Headline figures for the current window. */
export function SummaryCards({ report, t }: SummaryCardsProps): JSX.Element {
  const totals: UsageTotals = report.totals;
  const symbol = report.pricing.symbol;
  const peakShare = totals.total > 0 ? (totals.peakTokens / totals.total) * 100 : 0;
  return (
    <div className="du-cards">
      <Card label={t('card.total')} value={fmtTokens(totals.total)} sub={`${fmtInt(totals.total)} tokens`} />
      <Card label={t('card.input')} value={fmtTokens(totals.input)} sub={fmtInt(totals.input)} />
      <Card label={t('card.output')} value={fmtTokens(totals.output)} sub={fmtInt(totals.output)} />
      <Card
        label={t('card.cacheRead')}
        value={fmtTokens(totals.cacheRead)}
        sub={`${t('card.hitRate')} ${fmtPercent(totals.cacheHitRate)}`}
      />
      <Card label={t('card.cacheWrite')} value={fmtTokens(totals.cacheWrite)} sub={fmtInt(totals.cacheWrite)} />
      <Card label={t('card.calls')} value={fmtInt(totals.calls)} sub={t('unit.requests')} />
      <Card
        label={t('card.cost')}
        badge={t('panel.estimateBadge')}
        value={totals.cost === null ? '—' : fmtCost(totals.cost, symbol)}
        sub={`${t('card.peak')} ${fmtPercent(peakShare)}`}
        title={
          totals.cost === null
            ? report.pricing.note
            : `${t('notes.estimatePeak')}\n${t('notes.estimatePrice')}`
        }
      />
      <Card
        label={t('card.sessions')}
        value={fmtInt(totals.sessions)}
        sub={`${t('card.offPeak')} ${fmtTokens(totals.offPeakTokens)}`}
      />
    </div>
  );
}

interface CardProps {
  label: string;
  value: string;
  sub?: string;
  badge?: string;
  title?: string;
}

/** One summary card. */
function Card({ label, value, sub, badge, title }: CardProps): JSX.Element {
  return (
    <div className="du-card" title={title}>
      <div className="du-cardLabel">
        <span>{label}</span>
        {badge !== undefined ? <span className="du-badge">{badge}</span> : null}
      </div>
      <div className="du-cardValue">{value}</div>
      {sub !== undefined ? <div className="du-cardSub">{sub}</div> : null}
    </div>
  );
}

export interface RankingTableProps {
  report: UsageReport;
  selected: string | null;
  onSelect: (row: RankRow) => void;
  t: Translate;
}

/** Top-N ranking under the current window + dimension, clickable to drill. */
export function RankingTable({ report, selected, onSelect, t }: RankingTableProps): JSX.Element {
  const rows = report.ranking;
  const symbol = report.pricing.symbol;
  if (rows.length === 0) return <p className="du-empty">{t('table.empty')}</p>;
  const callsLabel = report.dimension === 'tool' ? t('table.toolCalls') : t('table.calls');
  return (
    <div className="du-tableWrap">
      <table className="du-table">
        <thead>
          <tr>
            <th className="du-rank">{t('table.rank')}</th>
            <th>{t('table.name')}</th>
            <th className="du-num">{t('table.input')}</th>
            <th className="du-num">{t('table.output')}</th>
            <th className="du-num">{t('table.cacheRead')}</th>
            <th className="du-num">{t('table.cacheWrite')}</th>
            <th className="du-num">{t('table.total')}</th>
            <th className="du-num">{callsLabel}</th>
            <th className="du-num">{t('table.cost')}</th>
            <th>{t('table.share')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const isSelected = selected === row.key;
            return (
              <tr
                key={row.key}
                className="du-row"
                data-selected={isSelected}
                tabIndex={0}
                role="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(row)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelect(row);
                  }
                }}
              >
                <td className="du-rank">{index + 1}</td>
                <td>
                  <span className="du-nameCell">
                    <span className="du-name" title={row.label}>
                      {row.label}
                    </span>
                    {row.sublabel.length > 0 ? (
                      <span className="du-subLabel" title={row.sublabel}>
                        {row.sublabel}
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="du-num" title={fmtInt(row.input)}>
                  {fmtTokens(row.input)}
                </td>
                <td className="du-num" title={fmtInt(row.output)}>
                  {fmtTokens(row.output)}
                </td>
                <td className="du-num" title={fmtInt(row.cacheRead)}>
                  {fmtTokens(row.cacheRead)}
                </td>
                <td className="du-num" title={fmtInt(row.cacheWrite)}>
                  {fmtTokens(row.cacheWrite)}
                </td>
                <td className="du-num" title={fmtInt(row.total)}>
                  {fmtTokens(row.total)}
                </td>
                <td className="du-num">{fmtInt(row.calls)}</td>
                <td className="du-num" title={row.cost === null ? report.pricing.note : fmtCost(row.cost, symbol)}>
                  {row.cost === null ? '—' : fmtCost(row.cost, symbol)}
                </td>
                <td>
                  <span className="du-share">
                    <span className="du-shareBar">
                      <span style={{ width: `${Math.max(1, Math.min(100, row.share))}%` }} />
                    </span>
                    <span className="du-shareValue">{row.share.toFixed(1)}%</span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export interface NotesPanelProps {
  report: UsageReport;
  t: Translate;
}

/** Collapsible explanation of every approximation in the document. */
export function NotesPanel({ report, t }: NotesPanelProps): JSX.Element {
  const localNotes: string[] = [];
  if (report.dimension === 'tool') localNotes.push(t('notes.dimensionTool'));
  localNotes.push(t('notes.estimatePeak'), t('notes.estimatePrice'), t('notes.dataSource'));
  return (
    <details className="du-notes">
      <summary>{t('notes.title')}</summary>
      <ul>
        {localNotes.map((note) => (
          <li key={note}>{note}</li>
        ))}
        {report.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </details>
  );
}
