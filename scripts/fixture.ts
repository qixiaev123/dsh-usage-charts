/**
 * Fixture builder for the offline render smoke test (development only).
 *
 * Scans the live `$DSH_HOME/sessions` and returns one report document per
 * dimension plus a drilled model report, so the renderer is exercised against
 * real shapes (session titles, workspace paths, tool names, fractional tool
 * tokens) instead of hand-written mocks.
 *
 * @internal
 */

import { buildReport, DIMENSION_KEYS } from '../src/host/aggregate.js';
import { normalizeConfig } from '../src/host/config.js';
import { UsageScanner } from '../src/host/scanner.js';
import type { UsageReport } from '../src/shared/types.js';

/**
 * Build every render case.
 *
 * @returns `{ reports: { [caseId]: UsageReport } }`.
 */
export async function buildFixture(): Promise<{ reports: Record<string, UsageReport> }> {
  const settings = normalizeConfig({});
  const scanner = new UsageScanner(settings);
  const scanned = await scanner.scan({ force: true });
  const reports: Record<string, UsageReport> = {};
  for (const dimension of DIMENSION_KEYS) {
    reports[`30d/${dimension}`] = buildReport(scanned.sessions, settings, { window: '30d', dimension, drill: null }, scanned.info);
  }
  reports['7d/tool'] = buildReport(scanned.sessions, settings, { window: '7d', dimension: 'tool', drill: null }, scanned.info);
  reports['365d/session'] = buildReport(scanned.sessions, settings, { window: '365d', dimension: 'session', drill: null }, scanned.info);
  reports['all/workspace'] = buildReport(scanned.sessions, settings, { window: 'all', dimension: 'workspace', drill: null }, scanned.info);

  const modelReport = reports['30d/model'];
  const topModel = modelReport?.ranking[0];
  if (modelReport !== undefined && topModel !== undefined) {
    reports['drill/30d/model'] = buildReport(
      scanned.sessions,
      settings,
      { window: '30d', dimension: 'model', drill: topModel.key },
      scanned.info,
    );
  }
  const toolReport = reports['30d/tool'];
  const topTool = toolReport?.ranking.find((row) => row.key.startsWith('tool:') && row.key !== 'tool:__none__');
  if (toolReport !== undefined && topTool !== undefined) {
    reports['drill/30d/tool'] = buildReport(
      scanned.sessions,
      settings,
      { window: '30d', dimension: 'tool', drill: topTool.key },
      scanned.info,
    );
  }
  await scanner.dispose();
  return { reports };
}
