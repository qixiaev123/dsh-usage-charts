/**
 * Session log decoding for dsh-usage-charts.
 *
 * DeepSeek Harness persists a Session as a JSONL file written by
 * `dsh-session-persistence-jsonl`. Two container shapes exist on disk:
 *
 * - `session.jsonl` — plaintext JSONL.
 * - `session.jsonl.zstd` — a Zstandard container that is a **concatenation of
 *   complete frames**, one frame per durable append batch. A single
 *   `zstdDecompressSync()` call only ever yields the first frame, so the frame
 *   boundaries are located with a header walk first and each frame is
 *   decompressed on its own. A trailing incomplete frame means the process
 *   crashed mid-append; readers ignore it and the next append repairs the file.
 *
 * Each JSONL line is a storage record. Delta-chunk runs may be packed into
 * `text-chunks` / `reasoning-chunks` / `tool-call-chunks` rows; those never
 * carry usage, model, or title data, so they are skipped without expanding.
 * Every other record IS a session event verbatim.
 *
 * The frame-walk approach follows `@kaguyaluna2333/dsh-token-stats`
 * (`lib/log-reader.js`), which is the reference implementation for this
 * multi-frame container.
 *
 * @module dsh-usage-charts/host/log-reader
 */

import { zstdDecompressSync } from 'node:zlib';

/** The 4-byte little-endian Zstandard frame magic (0xFD2FB528). */
const ZSTD_MAGIC = 0xfd2fb528;

/** Storage-record tags that pack delta runs; they carry no statistics data. */
const CHUNK_ROW_TAGS = new Set(['text-chunks', 'reasoning-chunks', 'tool-call-chunks']);

/** A complete frame inside a session log artifact. */
export interface ZstdFrame {
  start: number;
  end: number;
}

/** Result of walking a (possibly partial) Zstandard container. */
export interface ZstdFrameScan {
  frames: ZstdFrame[];
  /** Byte offset of an incomplete trailing frame, or null. */
  torn: number | null;
}

/**
 * A decoded storage record. Only the fields the panel reads are typed; the
 * decoded value is the raw session event.
 */
export interface SessionEvent {
  type?: string;
  time?: number;
  seq?: number;
  data?: any;
  [key: string]: unknown;
}

/**
 * Locate complete Zstandard frames in a buffer without decompressing blocks.
 *
 * @param buffer - raw bytes of a session log artifact, from `from` onwards.
 * @param from - byte offset the walk starts at (must be a frame boundary).
 * @returns complete frame ranges (absolute offsets) plus the offset of a torn
 *   (incomplete) final frame, if any.
 */
export function scanZstdFrames(buffer: Buffer, from = 0): ZstdFrameScan {
  const frames: ZstdFrame[] = [];
  let torn: number | null = null;
  let offset = from;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) {
      torn = start;
      break;
    }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`corrupt Zstandard session log: invalid frame magic at byte ${offset}`);
    }
    offset += 4;
    if (offset === buffer.length) {
      torn = start;
      break;
    }
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 0x18) !== 0) {
      throw new Error(`corrupt Zstandard session log: reserved frame-header bit at byte ${offset - 1}`);
    }
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictionaryFlag = descriptor & 0x03;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) {
      torn = start;
      break;
    }
    offset += remainingHeaderBytes;
    for (;;) {
      if (buffer.length - offset < 3) {
        torn = start;
        break;
      }
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) {
        throw new Error(`corrupt Zstandard session log: reserved block type at byte ${offset - 3}`);
      }
      // RLE blocks carry one byte repeated blockSize times.
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) {
        torn = start;
        break;
      }
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (torn !== null) break;
    if (checksum) {
      if (buffer.length - offset < 4) {
        torn = start;
        break;
      }
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return { frames, torn };
}

/**
 * Decompress the given frames of a container into one UTF-8 buffer.
 *
 * @param buffer - the raw container bytes.
 * @param frames - frame ranges from {@link scanZstdFrames}.
 */
export function decodeFrames(buffer: Buffer, frames: readonly ZstdFrame[]): Buffer {
  if (frames.length === 0) return Buffer.alloc(0);
  const parts: Buffer[] = [];
  for (const frame of frames) {
    parts.push(zstdDecompressSync(buffer.subarray(frame.start, frame.end)));
  }
  return Buffer.concat(parts);
}

/**
 * Decode one JSONL line value into a stored session event.
 *
 * @returns the event, or null for a packed chunk row, or the raw value for a
 *   non-object record (callers filter those out).
 */
export function decodeStorageRecord(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.type === 'string' && CHUNK_ROW_TAGS.has(record.type)) return null;
  return value;
}

/**
 * Parse a decoded UTF-8 JSONL payload into session events.
 *
 * A malformed line is skipped: it is almost always the torn tail of a crash
 * mid-append, and statistics never depend on an uncommitted line.
 *
 * @param text - decoded JSONL text.
 * @returns decoded session events in log order.
 */
export function parseSessionEvents(text: string): SessionEvent[] {
  const events: SessionEvent[] = [];
  if (text.length === 0) return events;
  for (const line of text.split('\n')) {
    if (line.length === 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const record = decodeStorageRecord(value);
    if (record === null) continue;
    if (typeof record !== 'object' || record === null) continue;
    const event = record as SessionEvent;
    if (typeof event.type !== 'string') continue;
    events.push(event);
  }
  return events;
}

/** `session.jsonl`, `session.jsonl.zstd`, `session.v3.jsonl.zstd`, ... */
const SESSION_LOG_PATTERN = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/;

/**
 * Rank a file name as a session log format version.
 *
 * The persistence backend rotates file names when its on-disk format version
 * changes: the unversioned `session.jsonl[.zstd]` is the oldest shape, then
 * `session.v3.*`, `session.v4.*`, and so on. A session directory can therefore
 * hold several complete copies of the SAME log (the migration copies the whole
 * history into the new version), so a reader must pick exactly one artifact or
 * it would double count every request.
 *
 * @returns the format version, or -1 when the name is not a session log.
 */
export function sessionLogVersion(name: string): number {
  const match = SESSION_LOG_PATTERN.exec(name);
  if (match === null) return -1;
  return match[1] === undefined ? 0 : Number(match[1]);
}
