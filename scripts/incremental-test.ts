/**
 * Incremental-cache regression test (development only).
 *
 * Exercises the scanner against a synthetic session log in a temporary
 * directory, with the exact container shape the Harness persistence backend
 * writes (a concatenation of independent Zstandard frames, one per append
 * batch):
 *
 * 1. cold scan of a first frame;
 * 2. append a frame that RE-REPORTS the same (turn, step) usage — the record
 *    must be replaced, not double counted;
 * 3. append a frame for a new turn plus its tool call — records grow by one and
 *    the tool attribution stays attached across the incremental boundary;
 * 4. a torn trailing frame is ignored and later completed without loss;
 * 5. a fresh scanner instance reuses the persisted cache (restart path);
 * 6. a lower format-version artifact next to the chosen one is never summed in.
 *
 * @internal
 */

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { buildReport } from '../src/host/aggregate.js';
import type { HostSettings } from '../src/host/config.js';
import { UsageScanner } from '../src/host/scanner.js';

/** Encoding helper: JSONL text → one Zstandard frame. */
function frameOf(records: readonly unknown[]): Buffer {
  return zstdCompressSync(Buffer.from(`${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8'));
}

const HEADER = {
  type: 'session',
  version: 4,
  id: 'session-incremental-test',
  createdAt: 1_790_000_000_000,
  cwd: 'E:\\synthetic workspace',
  agentPreset: 'standard',
};

/** One request's worth of events, sharing one (turn, step). */
function sampleEvents(turn: number, step: number, time: number, input: number, output: number, cacheRead: number, toolName?: string): unknown[] {
  const events: unknown[] = [
    {
      type: 'assistant/chunk',
      time,
      data: { turn, step, chunk: { type: 'usage', usage: { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: 0 } } },
    },
  ];
  if (toolName !== undefined) {
    events.push({ type: 'tool/call', time: time + 1, data: { turn, step, callId: `call-${String(turn)}-${String(step)}`, name: toolName, arguments: '{}' } });
  }
  return events;
}

/** Final usage for a (turn, step), replacing the streaming sample. */
function messageEvent(turn: number, step: number, time: number, input: number, output: number, cacheRead: number): unknown {
  return {
    type: 'assistant/message',
    time,
    data: {
      turn,
      step,
      usage: { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: 0 },
      message: {
        role: 'assistant',
        content: [],
        source: { kind: 'model', provider: 'synthetic-provider', model: 'deepseek-flash' },
      },
    },
  };
}

/** Append bytes to a file. */
async function append(file: string, bytes: Buffer): Promise<void> {
  await fsp.appendFile(file, bytes);
}

/**
 * Run the regression and report results.
 *
 * @param base - the real plugin settings (pricing/topN are reused).
 * @returns number of failed checks.
 */
export async function runIncrementalTest(base: HostSettings): Promise<number> {
  let failures = 0;
  const check = (condition: boolean, label: string): void => {
    if (condition) {
      console.log(`  ok   ${label}`);
      return;
    }
    failures += 1;
    console.error(`  FAIL ${label}`);
  };

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-usage-charts-inc-'));
  const sessionDir = path.join(root, '--synthetic--', 'session-incremental-test');
  try {
    await fsp.mkdir(sessionDir, { recursive: true });
    const settings: HostSettings = {
      ...base,
      sessionRoot: path.join(root, 'sessions'),
      cacheFile: path.join(root, 'cache.json'),
      warmupDelayMs: 0,
    };
    // Rebase the root the sessions live under.
    await fsp.mkdir(path.join(root, 'sessions', '--synthetic--'), { recursive: true });
    const logFile = path.join(root, 'sessions', '--synthetic--', 'session-incremental-test', 'session.v4.jsonl.zstd');
    await fsp.mkdir(path.dirname(logFile), { recursive: true });

    // A stale lower-version artifact with the same content: selecting the wrong
    // artifact would double every figure.
    await fsp.writeFile(
      path.join(path.dirname(logFile), 'session.v3.jsonl.zstd'),
      Buffer.concat([frameOf([HEADER, { type: 'session/title', time: 1_790_000_000_100, data: { title: '增量测试会话' } }])]),
    );

    const firstFrame = frameOf([
      HEADER,
      { type: 'session/title', time: 1_790_000_000_100, data: { title: '增量测试会话' } },
      { type: 'request/context', time: 1_790_000_000_200, data: { provider: 'synthetic-provider', model: 'deepseek-flash' } },
      ...sampleEvents(1, 1, 1_790_000_000_300, 100, 20, 10, 'pwsh'),
    ]);
    await fsp.writeFile(logFile, firstFrame);

    const scanner = new UsageScanner(settings);
    const cold = await scanner.scan({ force: true });
    const coldReport = buildReport(cold.sessions, settings, { window: 'all', dimension: 'tool', drill: null }, cold.info);
    check(cold.info.sessions === 1, 'cold scan finds exactly one session');
    check(coldReport.totals.total === 130, `cold scan tokens = 130 (got ${coldReport.totals.total})`);
    check(coldReport.totals.calls === 1, 'cold scan counts one request');
    check(coldReport.ranking.some((row) => row.key === 'tool:pwsh' && row.total === 130), 'cold scan attributes tokens to pwsh');
    check(cold.sessions[0]?.title === '增量测试会话', 'session title read from session/title');
    check(cold.sessions[0]?.header.cwd === 'E:\\synthetic workspace', 'workspace read from session header');

    // 2. Replacement: the final assistant/message for the same (turn, step).
    const replacement = frameOf([messageEvent(1, 1, 1_790_000_000_400, 200, 30, 50)]);
    await append(logFile, replacement);
    const afterReplace = await scanner.scan({ force: true });
    const replaceReport = buildReport(afterReplace.sessions, settings, { window: 'all', dimension: 'tool', drill: null }, afterReplace.info);
    check(afterReplace.info.filesRead === 0, 'replacement frame folded incrementally (no full re-read)');
    check(afterReplace.info.cacheMisses === 0 && afterReplace.info.cacheHits === 1, 'incremental fold is counted as a cache hit');
    check(replaceReport.totals.total === 280, `replacement tokens = 280, not double counted (got ${replaceReport.totals.total})`);
    check(replaceReport.totals.calls === 1, 'replacement keeps one request record');
    check(
      replaceReport.ranking.some((row) => row.key === 'tool:pwsh' && row.total === 280),
      'replacement preserves tool attribution across the fold boundary',
    );

    // 3. A new turn appended later.
    await append(
      logFile,
      frameOf([...sampleEvents(2, 1, 1_790_000_000_500, 5, 10, 0, 'read'), messageEvent(2, 1, 1_790_000_000_500, 6, 10, 4)]),
    );
    const afterNewTurn = await scanner.scan({ force: true });
    const newTurnReport = buildReport(afterNewTurn.sessions, settings, { window: 'all', dimension: 'tool', drill: null }, afterNewTurn.info);
    check(newTurnReport.totals.calls === 2, `new turn raises request count to 2 (got ${newTurnReport.totals.calls})`);
    check(newTurnReport.totals.total === 300, `new turn tokens = 300 (got ${newTurnReport.totals.total})`);
    check(newTurnReport.ranking.some((row) => row.key === 'tool:read' && row.total === 20), 'new turn attributes tokens to read');

    // 4. Torn trailing frame: ignored now, completed later.
    const tornFrameSource = frameOf([messageEvent(3, 1, 1_790_000_000_600, 40, 0, 0)]);
    const cut = Math.floor(tornFrameSource.length * 0.6);
    await append(logFile, tornFrameSource.subarray(0, cut));
    const afterTorn = await scanner.scan({ force: true });
    const tornReport = buildReport(afterTorn.sessions, settings, { window: 'all', dimension: 'tool', drill: null }, afterTorn.info);
    check(tornReport.totals.total === 300, 'torn trailing frame is ignored (no partial record)');
    check(afterTorn.info.totalWarnings === 0, 'torn trailing frame produces no warning');
    await append(logFile, tornFrameSource.subarray(cut));
    const afterRepair = await scanner.scan({ force: true });
    const repairReport = buildReport(afterRepair.sessions, settings, { window: 'all', dimension: 'tool', drill: null }, afterRepair.info);
    check(repairReport.totals.total === 340, `completed frame is picked up (got ${repairReport.totals.total})`);
    check(repairReport.totals.calls === 3, 'completed frame adds one request');

    // 5. Restart: a new scanner must reuse the persisted cache.
    await scanner.dispose();
    const restarted = new UsageScanner(settings);
    const restartScan = await restarted.scan({ force: true });
    const restartReport = buildReport(restartScan.sessions, settings, { window: 'all', dimension: 'model', drill: null }, restartScan.info);
    check(restartScan.info.filesRead === 0, 'restart reuses the persisted cache (filesRead = 0)');
    check(restartReport.totals.total === 340, 'restart reproduces the same totals');
    check(restartReport.ranking.length === 1 && restartReport.ranking[0]?.key === 'model:deepseek-flash', 'restart keeps model attribution');
    await restarted.dispose();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
  return failures;
}
