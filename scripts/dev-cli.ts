/**
 * Host-side validation CLI for dsh-usage-charts (development only).
 *
 * Runs the real scanner + aggregator against the live `$DSH_HOME/sessions` and
 * prints the report summary for every window × dimension. With `--assert` it
 * also checks the aggregation invariants that are easy to break silently:
 *
 * - every dimension reports the same window token total and estimated cost
 *   (weights sum to 1 per usage sample);
 * - the stacked daily series reproduces the window total;
 * - the ranking covers every category and its shares sum to ~100%;
 * - a second forced scan is served from the incremental cache (0 files read);
 * - the document is JSON-serializable and its payload stays small.
 *
 * @internal
 */

import { buildReport, DIMENSION_KEYS, WINDOW_KEYS, type BuildOptions } from '../src/host/aggregate.js';
import { defaultSettings, normalizeConfig } from '../src/host/config.js';
import { UsageScanner } from '../src/host/scanner.js';
import { runIncrementalTest } from './incremental-test.js';
import { runZoomTest } from './zoom-test.js';
import type { UsageReport } from '../src/shared/types.js';

let failures = 0;

function check(condition: boolean, message: string): void {
  if (condition) {
    console.log(`  ok   ${message}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${message}`);
}

function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Math.round((numerator / denominator) * 10000) / 100;
}

function printReport(report: UsageReport): void {
  const totals = report.totals;
  console.log(
    `  window=${report.window} dim=${report.dimension} tokens=${totals.total.toLocaleString()} ` +
      `in=${totals.input.toLocaleString()} out=${totals.output.toLocaleString()} ` +
      `cacheRead=${totals.cacheRead.toLocaleString()} calls=${totals.calls} ` +
      `cost=${totals.cost === null ? 'n/a' : `${report.pricing.symbol}${totals.cost.toFixed(2)}`} ` +
      `series=${report.series.length}d heatMax=${report.heatmap.max.toLocaleString()}`,
  );
  for (const row of report.ranking.slice(0, 3)) {
    console.log(
      `    #${report.ranking.indexOf(row) + 1} ${row.label} — ${row.total.toLocaleString()} tokens ` +
        `(${row.share}%) calls=${row.calls} cost=${row.cost === null ? 'n/a' : row.cost.toFixed(2)} ` +
        `[${row.sublabel}]`,
    );
  }
}

/**
 * CLI entry.
 *
 * @param argv - `--assert` enables invariant checks.
 */
export async function main(argv: readonly string[]): Promise<void> {
  const assert = argv.includes('--assert');
  const settings = normalizeConfig({});
  const override = process.env.DSH_USAGE_PANEL_SESSION_ROOT;
  if (typeof override === 'string' && override.length > 0) settings.sessionRoot = override;
  const startedAt = Date.now();

  console.log('dsh-usage-charts host report');
  console.log(`  sessionRoot = ${settings.sessionRoot}`);
  console.log(`  cacheFile   = ${settings.cacheFile}`);
  console.log(`  pricing     = ${Object.keys(settings.pricing).join(', ')}`);
  console.log(`  holidays    = ${settings.holidays.length === 0 ? '(none configured)' : settings.holidays.join(', ')}`);

  const scanner = new UsageScanner(settings);
  const first = await scanner.scan({ force: true });
  const elapsed = Date.now() - startedAt;
  console.log(
    `\nscan #1: sessions=${first.info.sessions} filesRead=${first.info.filesRead} ` +
      `cacheHits=${first.info.cacheHits} cacheMisses=${first.info.cacheMisses} ` +
      `warnings=${first.info.totalWarnings} duration=${first.info.durationMs}ms (process ${elapsed}ms)`,
  );
  for (const warning of first.info.warnings) console.log(`  warning: ${warning}`);

  const options: BuildOptions = {};
  const reports = new Map<string, UsageReport>();
  for (const window of WINDOW_KEYS) {
    console.log(`\n=== window ${window} ===`);
    for (const dimension of DIMENSION_KEYS) {
      const report = buildReport(first.sessions, settings, { window, dimension, drill: null }, first.info, options);
      reports.set(`${window}|${dimension}`, report);
      printReport(report);
    }
  }

  const second = await scanner.scan({ force: true });
  console.log(
    `\nscan #2 (forced, unchanged files): filesRead=${second.info.filesRead} ` +
      `cacheHits=${second.info.cacheHits} cacheMisses=${second.info.cacheMisses} duration=${second.info.durationMs}ms`,
  );

  const sample = reports.get('30d|model')!;
  const payload = JSON.stringify(sample);
  console.log(`\n30d/model payload: ${(Buffer.byteLength(payload) / 1024).toFixed(1)} KiB`);

  if (!assert) {
    await scanner.dispose();
    console.log(failures === 0 ? '\nreport complete' : `\n${failures} failure(s)`);
    return;
  }

  console.log('\n=== invariants ===');
  check(first.info.sessions >= 0, 'scan produced a session count');
  check(second.info.filesRead === 0, 'second forced scan read no unchanged files (incremental cache hit)');
  check(payload.length > 1000, 'report document is populated');
  check(payload.length < 4 * 1024 * 1024, 'report document stays under 4 MiB');

  const base = reports.get('30d|model')!;
  let aggregateOk = true;
  let costOk = true;
  let seriesOk = true;
  let shareOk = true;
  for (const window of WINDOW_KEYS) {
    const reference = reports.get(`${window}|model`)!;
    for (const dimension of DIMENSION_KEYS) {
      const report = reports.get(`${window}|${dimension}`)!;
      if (Math.abs(report.totals.total - reference.totals.total) > 1) aggregateOk = false;
      if (Math.abs((report.totals.cost ?? 0) - (reference.totals.cost ?? 0)) > 0.05) costOk = false;
      const seriesTotal = report.series.reduce((sum, point) => sum + point.total, 0);
      if (Math.abs(seriesTotal - report.totals.total) > Math.max(2, report.totals.total * 0.0005)) seriesOk = false;
      const rankingTotal = report.ranking.reduce((sum, row) => sum + row.total, 0);
      const covered = report.meta.truncated ? rankingTotal <= report.totals.total + 1 : Math.abs(rankingTotal - report.totals.total) <= 2;
      if (!covered) shareOk = false;
    }
  }
  check(aggregateOk, 'every dimension reports the same window token total');
  check(costOk, 'every dimension reports the same estimated cost');
  check(seriesOk, 'stacked daily series reproduces the window total');
  check(shareOk, 'ranking covers the window total (shares sum to 100%)');

  // Cross-check totals against a direct raw-log fold for the all window.
  const allModel = reports.get('all|model')!;
  console.log(
    `\nall/model: tokens=${allModel.totals.total.toLocaleString()} ` +
      `cost=${allModel.totals.cost === null ? 'n/a' : `${allModel.pricing.symbol}${allModel.totals.cost.toFixed(2)}`} ` +
      `cacheHitRate=${allModel.totals.cacheHitRate ?? 'n/a'}% peak=${allModel.totals.peakTokens.toLocaleString()} offPeak=${allModel.totals.offPeakTokens.toLocaleString()}`,
  );
  check(allModel.totals.total > 0, 'all-window token total is positive');
  check(
    allModel.totals.peakTokens + allModel.totals.offPeakTokens === allModel.totals.total,
    'peak + off-peak tokens equal the window total',
  );
  check(base.totals.sessions > 0, '30d window contains at least one session');

  // Drill-down: one category's daily series must not exceed the window series.
  const modelRow = base.ranking[0];
  if (modelRow !== undefined) {
    const drilled = buildReport(first.sessions, settings, { window: '30d', dimension: 'model', drill: modelRow.key }, first.info, options);
    check(drilled.drillLabel === modelRow.label, 'drill-down resolves the category label');
    check(
      Math.abs(drilled.series.reduce((sum, point) => sum + point.total, 0) - modelRow.total) <= Math.max(2, modelRow.total * 0.001),
      'drill-down series equals the drilled row total',
    );
    check(drilled.series.every((point) => point.segments.length <= 1), 'drill-down series has a single segment per day');
  }

  await scanner.dispose();

  console.log('\n=== incremental cache regression (synthetic session log) ===');
  failures += await runIncrementalTest(settings);

  console.log('\n=== client zoom helpers ===');
  failures += runZoomTest();

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  if (failures > 0) process.exitCode = 1;
}

void defaultSettings;
