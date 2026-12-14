/**
 * Offline render smoke test (development only).
 *
 * Renders the dashboard's leaf components with ReactDOMServer against a report
 * document produced from the real session logs, for every dimension, the drilled
 * state, and both the light and empty data shapes. This catches render-time
 * defects (bad element types, undefined hooks, malformed props) that a
 * syntax-only check cannot see and that visual verification would otherwise
 * require a browser for.
 *
 * @internal
 */

import { renderToStaticMarkup } from 'react-dom/server';
import type { UsageReport } from '../src/shared/types.js';
import { CalendarHeatmap, LineChart, StackedChart } from '../src/client/charts.js';
import { NotesPanel, RankingTable, SummaryCards, UsagePage, UsageSettingsSection } from '../src/client/dashboard.js';
import type { Translate } from '../src/client/api.js';

/** Minimal translator whose keys are visible in the markup under test. */
const t: Translate = (key: string, params?: Record<string, string | number>) => {
  if (params === undefined) return `[${key}]`;
  return `[${key}:${JSON.stringify(params)}]`;
};

let failures = 0;

function check(name: string, fn: () => string): void {
  try {
    const html = fn();
    if (html.length === 0) throw new Error('empty markup');
    console.log(`  ok   ${name.padEnd(52)} ${String(html.length).padStart(7)} chars`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  }
}

/**
 * Run every render case.
 *
 * @param fixture - `{ reports: Record<caseId, UsageReport> }`.
 */
export function main(fixture: { reports: Record<string, UsageReport> }): void {
  const entries = Object.entries(fixture.reports);
  if (entries.length === 0) throw new Error('fixture carries no reports');
  console.log(`render smoke test: ${entries.length} report document(s)`);

  // The slot entries read browser globals in state initializers / effects. SSR
  // skips effects, so a minimal stub is enough to render the first (loading)
  // frame of both seats.
  const globals = globalThis as unknown as Record<string, unknown>;
  if (globals.window === undefined) {
    globals.window = {
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      location: { origin: 'http://127.0.0.1:3080' },
    };
    globals.document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: () => ({ setAttribute: () => {}, remove: () => {}, style: {}, textContent: '' }),
      head: { appendChild: () => {} },
    };
    globals.localStorage = (globals.window as { localStorage: unknown }).localStorage;
  }
  check('main · UsagePage first frame', () => renderToStaticMarkup(<UsagePage t={t} />));
  check('settings.section · UsageSettingsSection first frame', () =>
    renderToStaticMarkup(<UsageSettingsSection t={t} />),
  );

  for (const [id, report] of entries) {
    check(`${id} · StackedChart`, () => renderToStaticMarkup(<StackedChart report={report} t={t} />));
    check(`${id} · LineChart`, () => renderToStaticMarkup(<LineChart report={report} t={t} />));
    check(`${id} · CalendarHeatmap`, () => renderToStaticMarkup(<CalendarHeatmap report={report} t={t} />));
    check(`${id} · SummaryCards`, () => renderToStaticMarkup(<SummaryCards report={report} t={t} />));
    check(`${id} · RankingTable`, () =>
      renderToStaticMarkup(<RankingTable report={report} selected={report.ranking[0]?.key ?? null} onSelect={() => {}} t={t} />),
    );
    check(`${id} · NotesPanel`, () => renderToStaticMarkup(<NotesPanel report={report} t={t} />));

    // Y-axis zoom: the chart magnifies the usage axis and clips overflow.
    check(`${id} · StackedChart y-zoom`, () =>
      renderToStaticMarkup(<StackedChart report={report} t={t} yScale={2.5} onYScale={() => {}} />),
    );
    check(`${id} · LineChart y-zoom`, () =>
      renderToStaticMarkup(<LineChart report={report} t={t} yScale={2.5} onYScale={() => {}} />),
    );
  }

  // Drill-down state: one series with `__drill__` segments.
  const drillEntry = entries.find(([, report]) => report.drill !== null);
  if (drillEntry !== undefined) {
    check('drill · StackedChart single series', () =>
      renderToStaticMarkup(<StackedChart report={drillEntry[1]} t={t} />),
    );
    check('drill · LineChart single series', () => renderToStaticMarkup(<LineChart report={drillEntry[1]} t={t} />));
  }

  // Empty data: the components must render their empty state instead of NaN axes.
  const base = entries[0]?.[1];
  if (base !== undefined) {
    const empty: UsageReport = {
      ...base,
      totals: { ...base.totals, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, calls: 0, cost: null },
      series: base.series.map((point) => ({ ...point, total: 0, calls: 0, segments: [] })),
      heatmap: { ...base.heatmap, max: 0, weeks: base.heatmap.weeks },
      ranking: [],
    };
    check('empty · StackedChart empty state', () => renderToStaticMarkup(<StackedChart report={empty} t={t} />));
    check('empty · LineChart empty state', () => renderToStaticMarkup(<LineChart report={empty} t={t} />));
    check('empty · RankingTable empty state', () =>
      renderToStaticMarkup(<RankingTable report={empty} selected={null} onSelect={() => {}} t={t} />),
    );
    check('empty · CalendarHeatmap', () => renderToStaticMarkup(<CalendarHeatmap report={empty} t={t} />));
  }

  console.log(failures === 0 ? '\nRENDER SMOKE PASSED' : `\n${failures} RENDER CASE(S) FAILED`);
  if (failures > 0) process.exitCode = 1;
}
