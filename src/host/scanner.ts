/**
 * Incremental session-log scanner for dsh-usage-charts.
 *
 * Responsibilities:
 *
 * 1. Discover every session log under `$DSH_HOME/sessions/**`, including the
 *    legacy per-format-version artifacts the persistence backend leaves behind.
 * 2. Read exactly one artifact per session (the highest format version), because
 *    a format migration copies the whole history into the new file.
 * 3. Fold new log bytes into compact per-request records **incrementally**: the
 *    byte offset of the last consumed Zstandard frame is cached, so a refresh
 *    only decodes the frames appended since the previous scan.
 * 4. Persist that state so the next process start does not rescan every log.
 *
 * A full window/dimension switch never touches the disk: the Host folds these
 * cached records into a report document. The cache is only invalidated by a
 * changed file (size/version/path), and a session whose log shrank or whose
 * frame boundary is gone is re-read from scratch.
 *
 * Data model note: the log records usage per (turn, step) as an early
 * `assistant/chunk(usage)` sample that the step's final `assistant/message`
 * usage REPLACES, never adds to. The scanner mirrors that contract by replacing
 * the previous record for the same (turn, step).
 *
 * @module dsh-usage-charts/host/scanner
 */

import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  decodeFrames,
  parseSessionEvents,
  scanZstdFrames,
  sessionLogVersion,
  type SessionEvent,
} from './log-reader.js';
import type { HostSettings } from './config.js';

/** Current on-disk cache schema version (bump when fold semantics change). */
const CACHE_VERSION = 3;

/** Maximum directory depth walked under the persistence root. */
const MAX_WALK_DEPTH = 6;

/** Cache persistence throttle (ms). */
const PERSIST_THROTTLE_MS = 2_000;

/** Truncation for a fallback session title taken from the first user message. */
const FALLBACK_TITLE_LIMIT = 80;

/**
 * One usage sample, already reduced to the fields the panel aggregates.
 *
 * `tools` holds the tool names requested in the same (turn, step) as this
 * sample, in log order (duplicates mean multiple calls of the same tool).
 */
export interface CompactRecord {
  /** Event time (epoch millis). */
  t: number;
  /** Model id from the assistant message source, or `unknown`. */
  m: string;
  /** Provider id, display only. */
  p: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  turn: number | null;
  step: number | null;
  tools: string[];
}

/** A tool call whose step carries no usage sample (failed / interrupted request). */
export interface OrphanToolCall {
  t: number;
  name: string;
  turn: number | null;
  step: number | null;
}

/** Identity fields from the log's `session` header record. */
export interface SessionHeader {
  id: string | null;
  cwd: string | null;
  createdAt: number | null;
  agentPreset: string | null;
}

/** Persisted (JSON-safe) state of one session. */
export interface CachedSessionState {
  /** Path relative to the persistence root, `/`-separated. */
  key: string;
  /** Chosen log artifact (absolute path). */
  file: string;
  /** Chosen artifact's format version. */
  version: number;
  /** File size (bytes) at the last fold. */
  size: number;
  /** File mtime (millis) at the last fold. */
  mtimeMs: number;
  /** Byte offset of the last fully consumed Zstandard frame. */
  consumed: number;
  header: SessionHeader;
  /** Latest `session/title` value. */
  title: string | null;
  /** First user-message text, used when no title event exists. */
  fallbackTitle: string | null;
  firstSeen: number | null;
  lastSeen: number | null;
  records: CompactRecord[];
  orphanCalls: OrphanToolCall[];
  /** Index of the last written record; supports same-(turn, step) replacement. */
  lastRecord: number;
  lastStepKey: string | null;
  /** Model/provider carried from the last `request/context` / `request/header`. */
  currentModel: string | null;
  currentProvider: string | null;
}

/** Scan diagnostics surfaced in the report document. */
export interface ScanInfo {
  sessions: number;
  filesRead: number;
  cacheHits: number;
  cacheMisses: number;
  durationMs: number;
  scannedAt: number;
  warnings: string[];
  totalWarnings: number;
}

/** One completed scan. */
export interface ScanResult {
  sessions: CachedSessionState[];
  info: ScanInfo;
}

/** On-disk cache document. */
interface CacheDocument {
  version: number;
  updatedAt: number;
  sessions: Record<string, CachedSessionState>;
}

/** A discovered session log candidate. */
interface LogCandidate {
  path: string;
  name: string;
  version: number;
  size: number;
  mtimeMs: number;
}

/** A session directory with at least one candidate log. */
interface DiscoveredSession {
  key: string;
  candidates: LogCandidate[];
}

function emptyHeader(): SessionHeader {
  return { id: null, cwd: null, createdAt: null, agentPreset: null };
}

function emptyState(key: string): CachedSessionState {
  return {
    key,
    file: '',
    version: -1,
    size: -1,
    mtimeMs: -1,
    consumed: 0,
    header: emptyHeader(),
    title: null,
    fallbackTitle: null,
    firstSeen: null,
    lastSeen: null,
    records: [],
    orphanCalls: [],
    lastRecord: -1,
    lastStepKey: null,
    currentModel: null,
    currentProvider: null,
  };
}

function numeric(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function stepKeyOf(turn: number | null, step: number | null): string | null {
  if (turn === null || step === null) return null;
  return `${turn}:${step}`;
}

/** Deep clone a cached state so a failed fold never corrupts the cache. */
function cloneState(state: CachedSessionState): CachedSessionState {
  return {
    ...state,
    header: { ...state.header },
    records: state.records.map((record) => ({ ...record, tools: record.tools.slice() })),
    orphanCalls: state.orphanCalls.map((call) => ({ ...call })),
  };
}

/** Reset the aggregate fields of a state while keeping identity fields empty. */
function resetAggregates(state: CachedSessionState): void {
  state.header = emptyHeader();
  state.title = null;
  state.fallbackTitle = null;
  state.firstSeen = null;
  state.lastSeen = null;
  state.records = [];
  state.orphanCalls = [];
  state.lastRecord = -1;
  state.lastStepKey = null;
  state.currentModel = null;
  state.currentProvider = null;
}

/** First user text in a `user/message`, ignoring harness-generated approvals. */
function firstUserText(event: SessionEvent): string | null {
  const data = event.data;
  const source = data?.source;
  if (source !== null && typeof source === 'object' && typeof source.kind === 'string') {
    if (source.kind !== 'user' && source.kind !== 'prompt' && source.kind !== 'composer') return null;
  }
  const content = data?.content;
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (part !== null && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') {
      const trimmed = part.text.trim();
      if (trimmed.length > 0) return trimmed.length > FALLBACK_TITLE_LIMIT ? `${trimmed.slice(0, FALLBACK_TITLE_LIMIT)}…` : trimmed;
    }
  }
  return null;
}

/**
 * Fold session events into a cached state (mutating).
 *
 * @param state - cloned state being updated.
 * @param events - new events in log order.
 * @param full - true when `state` was reset and these are all events.
 */
function foldEvents(state: CachedSessionState, events: readonly SessionEvent[], full: boolean): void {
  void full;
  // (turn, step) -> record index; rebuilt from persisted records so a fold that
  // starts mid-log can still attach later tool calls correctly.
  const stepIndex = new Map<string, number>();
  for (let index = 0; index < state.records.length; index += 1) {
    const record = state.records[index];
    const key = stepKeyOf(record.turn, record.step);
    if (key !== null) stepIndex.set(key, index);
  }

  const absorbOrphans = (key: string, record: CompactRecord): void => {
    if (state.orphanCalls.length === 0) return;
    const remaining: OrphanToolCall[] = [];
    for (const call of state.orphanCalls) {
      if (stepKeyOf(call.turn, call.step) === key) record.tools.push(call.name);
      else remaining.push(call);
    }
    state.orphanCalls = remaining;
  };

  const writeSample = (
    event: SessionEvent,
    usage: unknown,
    turn: number | null,
    step: number | null,
  ): void => {
    if (typeof usage !== 'object' || usage === null) return;
    const source = event.data?.message?.source;
    const model = text(source?.model) ?? state.currentModel ?? 'unknown';
    const provider = text(source?.provider) ?? state.currentProvider;
    const time = typeof event.time === 'number' ? event.time : 0;
    const key = stepKeyOf(turn, step);
    const next: CompactRecord = {
      t: time,
      m: model,
      p: provider,
      input: numeric((usage as Record<string, unknown>).inputTokens),
      output: numeric((usage as Record<string, unknown>).outputTokens),
      cacheRead: numeric((usage as Record<string, unknown>).cacheReadTokens),
      cacheWrite: numeric((usage as Record<string, unknown>).cacheWriteTokens),
      reasoning: numeric((usage as Record<string, unknown>).reasoningTokens),
      turn,
      step,
      tools: [],
    };

    // The token-meter replacement contract: a later sample for the same
    // (turn, step) REPLACES the earlier one, so the last record is rewritten in
    // place instead of adding a second request.
    if (key !== null && state.lastStepKey === key && state.lastRecord >= 0) {
      const previous = state.records[state.lastRecord];
      if (previous !== undefined) {
        next.tools = previous.tools.slice();
        state.records[state.lastRecord] = next;
        return;
      }
    }

    const index = state.records.length;
    state.records.push(next);
    state.lastRecord = index;
    if (key !== null) {
      state.lastStepKey = key;
      stepIndex.set(key, index);
      absorbOrphans(key, next);
    }
  };

  for (const event of events) {
    const time = typeof event.time === 'number' ? event.time : null;
    if (time !== null) {
      if (state.firstSeen === null || time < state.firstSeen) state.firstSeen = time;
      if (state.lastSeen === null || time > state.lastSeen) state.lastSeen = time;
    }
    switch (event.type) {
      case 'session': {
        if (state.header.id === null) {
          // The v4 header record puts its fields at the top level; tolerate a
          // future/older shape that wraps them in `data` as well.
          const data = (event.data ?? event) as Record<string, unknown>;
          state.header = {
            id: text(data.id) ?? state.header.id,
            cwd: text(data.cwd) ?? state.header.cwd,
            createdAt: typeof data.createdAt === 'number' ? data.createdAt : state.header.createdAt,
            agentPreset: text(data.agentPreset) ?? state.header.agentPreset,
          };
        }
        break;
      }
      case 'session/title': {
        const data = event.data;
        const title = text(data?.title) ?? text(data);
        if (title !== null) state.title = title;
        break;
      }
      case 'user/message': {
        if (state.fallbackTitle === null) {
          const title = firstUserText(event);
          if (title !== null) state.fallbackTitle = title;
        }
        break;
      }
      case 'request/context': {
        const data = event.data;
        const model = text(data?.model);
        if (model !== null) state.currentModel = model;
        const provider = text(data?.provider);
        if (provider !== null) state.currentProvider = provider;
        break;
      }
      case 'request/header': {
        const config = event.data?.header?.config;
        const model = text(config?.model);
        if (model !== null) state.currentModel = model;
        const provider = text(config?.provider);
        if (provider !== null) state.currentProvider = provider;
        break;
      }
      case 'assistant/message': {
        const turn = typeof event.data?.turn === 'number' ? event.data.turn : null;
        const step = typeof event.data?.step === 'number' ? event.data.step : null;
        writeSample(event, event.data?.usage, turn, step);
        break;
      }
      case 'assistant/chunk': {
        const chunk = event.data?.chunk;
        if (chunk?.type !== 'usage') break;
        const turn = typeof event.data?.turn === 'number' ? event.data.turn : null;
        const step = typeof event.data?.step === 'number' ? event.data.step : null;
        writeSample(event, chunk.usage, turn, step);
        break;
      }
      case 'tool/call': {
        const name = text(event.data?.name);
        if (name === null) break;
        const turn = typeof event.data?.turn === 'number' ? event.data.turn : null;
        const step = typeof event.data?.step === 'number' ? event.data.step : null;
        const key = stepKeyOf(turn, step);
        const index = key === null ? undefined : stepIndex.get(key);
        if (index !== undefined) {
          const record = state.records[index];
          if (record !== undefined) record.tools.push(name);
          break;
        }
        state.orphanCalls.push({ t: time ?? 0, name, turn, step });
        break;
      }
      default:
        break;
    }
  }
}

/** Read a whole file plus its stat information. */
async function readLogFile(file: string): Promise<{ buffer: Buffer; size: number; mtimeMs: number }> {
  const [buffer, stat] = await Promise.all([fsp.readFile(file), fsp.stat(file)]);
  return { buffer, size: stat.size, mtimeMs: stat.mtimeMs };
}

/**
 * Fold one candidate artifact into a session state.
 *
 * @param previous - existing state, or null for a first read.
 * @param candidate - the chosen artifact.
 * @returns the updated state (a new object; `previous` is never mutated).
 */
async function foldCandidate(
  previous: CachedSessionState | null,
  candidate: LogCandidate,
): Promise<{ state: CachedSessionState; reread: boolean }> {
  const { buffer, size, mtimeMs } = await readLogFile(candidate.path);
  const isZstd = candidate.path.endsWith('.zstd');
  const incremental =
    previous !== null &&
    previous.file === candidate.path &&
    previous.version === candidate.version &&
    previous.consumed > 0 &&
    previous.consumed <= size;

  const state = previous === null ? emptyState('') : cloneState(previous);
  state.file = candidate.path;
  state.version = candidate.version;

  if (!isZstd) {
    // Plaintext JSONL has no frame boundaries to resume from: a changed file is
    // re-read whole. Unchanged files are filtered out before we get here.
    resetAggregates(state);
    foldEvents(state, parseSessionEvents(buffer.toString('utf8')), true);
    state.size = size;
    state.mtimeMs = mtimeMs;
    state.consumed = size;
    return { state, reread: true };
  }

  if (incremental && buffer.length > 0) {
    const resumeAt = previous!.consumed;
    let reuse = false;
    if (resumeAt === size) {
      // Same bytes, only mtime moved: nothing new to fold.
      state.size = size;
      state.mtimeMs = mtimeMs;
      return { state, reread: false };
    }
    if (resumeAt < size) {
      reuse = buffer.readUInt32LE(resumeAt) === 0xfd2fb528;
    }
    if (reuse) {
      const tail = scanZstdFrames(buffer, resumeAt);
      const tailText = decodeFrames(buffer, tail.frames).toString('utf8');
      foldEvents(state, parseSessionEvents(tailText), false);
      state.size = size;
      state.mtimeMs = mtimeMs;
      state.consumed = tail.torn !== null ? tail.torn : size;
      return { state, reread: false };
    }
  }

  // Full read: new session, new/changed artifact, format migration, or a
  // container that no longer has a frame boundary where we left off.
  resetAggregates(state);
  const scan = scanZstdFrames(buffer);
  if (scan.frames.length === 0) {
    throw new Error('no complete Zstandard frame');
  }
  const text = decodeFrames(buffer, scan.frames).toString('utf8');
  foldEvents(state, parseSessionEvents(text), true);
  state.size = size;
  state.mtimeMs = mtimeMs;
  state.consumed = scan.torn !== null ? scan.torn : size;
  return { state, reread: true };
}

/** Candidate name → candidate, ignoring non-log files. */
function candidateOf(dir: string, name: string, size: number, mtimeMs: number): LogCandidate | null {
  const version = sessionLogVersion(name);
  if (version < 0) return null;
  return { path: path.join(dir, name), name, version, size, mtimeMs };
}

/** Walk the persistence root and group candidate artifacts by session directory. */
async function discoverSessions(root: string): Promise<DiscoveredSession[]> {
  const sessions: DiscoveredSession[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const candidates: LogCandidate[] = [];
    const subdirs: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        subdirs.push(full);
      } else if (entry.isFile()) {
        try {
          const stat = await fsp.stat(full);
          const candidate = candidateOf(dir, entry.name, stat.size, stat.mtimeMs);
          if (candidate !== null) candidates.push(candidate);
        } catch {
          // A file disappearing between readdir and stat is not an error.
        }
      }
    }
    if (candidates.length > 0) {
      const key = path.relative(root, dir).split(path.sep).join('/');
      sessions.push({ key, candidates });
    }
    for (const subdir of subdirs) await walk(subdir, depth + 1);
  };
  await walk(root, 0);
  return sessions;
}

/**
 * The scanner owns the incremental cache and the on-disk persistence of it.
 *
 * One instance lives for the lifetime of the plugin row; `scan()` is single-
 * flight so concurrent requests share one pass.
 */
export class UsageScanner {
  private readonly settings: HostSettings;
  private readonly cache = new Map<string, CachedSessionState>();
  private cacheLoaded = false;
  private lastScanAt = 0;
  private lastResult: ScanResult | null = null;
  private inflight: Promise<ScanResult> | null = null;
  private dirty = false;
  private lastPersistAt = 0;
  private warnings: string[] = [];
  private totalWarnings = 0;
  private disposed = false;

  constructor(settings: HostSettings) {
    this.settings = settings;
  }

  /**
   * Scan the persistence root, reusing cached state for unchanged logs.
   *
   * @param options.force - bypass the TTL so an explicit user refresh re-checks
   *   every file immediately.
   */
  async scan(options: { force?: boolean } = {}): Promise<ScanResult> {
    const now = Date.now();
    if (
      options.force !== true &&
      this.lastResult !== null &&
      now - this.lastScanAt < this.settings.cacheTtlMs
    ) {
      return this.lastResult;
    }
    if (this.inflight !== null) return this.inflight;
    this.inflight = this.runScan().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async runScan(): Promise<ScanResult> {
    const startedAt = Date.now();
    await this.loadCache();
    this.warnings = [];
    this.totalWarnings = 0;
    let filesRead = 0;
    let cacheHits = 0;
    let cacheMisses = 0;

    let discovered: DiscoveredSession[] = [];
    try {
      discovered = await discoverSessions(this.settings.sessionRoot);
    } catch (error) {
      this.warn(`扫描会话目录失败：${error instanceof Error ? error.message : String(error)}`);
    }

    const seenKeys = new Set<string>();
    for (const session of discovered) {
      seenKeys.add(session.key);
      const sorted = session.candidates.slice().sort((left, right) => right.version - left.version);
      const cached = this.cache.get(session.key) ?? null;
      let updated: CachedSessionState | null = null;
      let lastError: unknown = null;
      for (const candidate of sorted) {
        const unchanged =
          cached !== null &&
          cached.file === candidate.path &&
          cached.size === candidate.size &&
          cached.mtimeMs === candidate.mtimeMs &&
          cached.consumed === candidate.size;
        if (unchanged) {
          updated = cached;
          cacheHits += 1;
          break;
        }
        try {
          const folded = await foldCandidate(cached, candidate);
          updated = folded.state;
          if (folded.reread) {
            filesRead += 1;
            cacheMisses += 1;
          } else {
            cacheHits += 1;
          }
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (updated === null) {
        // Keep a previous state if the new artifact is unreadable: the old
        // numbers are still a better answer than dropping the session.
        if (cached !== null) {
          updated = cached;
          cacheHits += 1;
        }
        const name = sorted[0]?.name ?? 'session';
        if (lastError !== null) {
          this.warn(`${session.key}/${name}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
        }
        if (updated === null) continue;
      }
      updated.key = session.key;
      if (updated.header.id === null) {
        updated.header.id = session.key.split('/').filter((part) => part.length > 0).pop() ?? null;
      }
      this.cache.set(session.key, updated);
      this.dirty = true;
    }

    for (const key of [...this.cache.keys()]) {
      if (!seenKeys.has(key)) {
        this.cache.delete(key);
        this.dirty = true;
      }
    }

    const sessions = [...this.cache.values()].filter((session) => session.records.length > 0 || session.orphanCalls.length > 0);
    const result: ScanResult = {
      sessions,
      info: {
        sessions: sessions.length,
        filesRead,
        cacheHits,
        cacheMisses,
        durationMs: Date.now() - startedAt,
        scannedAt: Date.now(),
        warnings: this.warnings.slice(0, 20),
        totalWarnings: this.totalWarnings,
      },
    };
    this.lastScanAt = Date.now();
    this.lastResult = result;
    await this.persist(false);
    return result;
  }

  private warn(message: string): void {
    this.totalWarnings += 1;
    if (this.warnings.length < 20) this.warnings.push(message);
  }

  private async loadCache(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;
    let raw: string;
    try {
      raw = await fsp.readFile(this.settings.cacheFile, 'utf8');
    } catch {
      return; // first run
    }
    try {
      const document = JSON.parse(raw) as CacheDocument;
      if (document.version !== CACHE_VERSION) return;
      for (const [key, state] of Object.entries(document.sessions ?? {})) {
        this.cache.set(key, state);
      }
    } catch {
      // A truncated cache is disposable: the next scan rebuilds it.
    }
  }

  /**
   * Persist the cache (throttled).
   *
   * @param force - write even when the throttle window has not elapsed (used on
   *   plugin disposal).
   */
  async persist(force: boolean): Promise<void> {
    if (!this.dirty) return;
    const now = Date.now();
    if (!force && now - this.lastPersistAt < PERSIST_THROTTLE_MS) return;
    this.dirty = false;
    this.lastPersistAt = now;
    const document: CacheDocument = {
      version: CACHE_VERSION,
      updatedAt: now,
      sessions: Object.fromEntries(this.cache),
    };
    const file = this.settings.cacheFile;
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(temporary, JSON.stringify(document), 'utf8');
      await fsp.rename(temporary, file);
    } catch {
      this.dirty = true;
      try {
        await fsp.rm(temporary, { force: true });
      } catch {
        // best effort
      }
    }
  }

  /** Flush the cache and stop accepting scans. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.persist(true);
  }

  /** Diagnostics for the report document. */
  cacheStats(): { sessions: number; dirty: boolean } {
    return { sessions: this.cache.size, dirty: this.dirty };
  }
}
