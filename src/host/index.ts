/**
 * dsh-usage-charts — Host half.
 *
 * A Cordis function plugin (`apply(ctx, config)`) that serves the pre-aggregated
 * usage report as two read-only loopback-only routes on the Harness web server:
 *
 *   GET /api/usage-panel/report   — the complete report document for one
 *                                   `window` × `dimension` (plus optional drill
 *                                   target and `refresh=1`)
 *   GET /api/usage-panel/health   — scan/cache diagnostics (verification aid)
 *
 * All aggregation happens here: the Client receives daily series, heatmap cells,
 * ranking rows and pricing facts — never raw session log records.
 *
 * Routes are registered through `ctx.effect()`, so unloading the plugin row
 * removes them. The incremental cache is flushed on disposal. Both exact routes
 * are placed under `/api`, which wins over the connection plugin's `/api` prefix
 * handler exactly like the shipped `dsh-usage` plugin does.
 *
 * @module dsh-usage-charts/host
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildReport, parseQuery } from './aggregate.js';
import { normalizeConfig, type HostSettings } from './config.js';
import type { HostPluginContext } from './cordis-types.js';
import { UsageScanner } from './scanner.js';

/** Cordis plugin name (the loader row id is `usage-panel`). */
export const name = 'usage-panel';

/**
 * Hard service dependency: the report is served over the browser HTTP carrier.
 * Without a web server this plugin stays inactive instead of throwing.
 */
export const inject = ['webServer'];

/** Report route path. */
export const REPORT_PATH = '/api/usage-panel/report';

/** Diagnostics route path. */
export const HEALTH_PATH = '/api/usage-panel/health';

/**
 * Write a JSON response.
 *
 * @param res - the Node response.
 * @param status - HTTP status code.
 * @param value - JSON-serializable body.
 */
function json(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Loopback fence.
 *
 * The panel shows session titles and workspace paths, which are local data. The
 * decision is made on the PEER SOCKET address (not the client-controlled Host
 * header), IPv4-mapped IPv6 is normalized, and a local reverse tunnel (the
 * desktop SSH plugin) still arrives as loopback.
 */
function isLoopback(req: IncomingMessage): boolean {
  const raw = req.socket.remoteAddress ?? '';
  const address = raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
  return address === '127.0.0.1' || address === '::1';
}

/**
 * Create the report route handler bound to one scanner + settings pair.
 *
 * @param scanner - the incremental scanner instance owned by the plugin row.
 * @param settings - resolved plugin settings.
 */
export function createReportHandler(
  scanner: UsageScanner,
  settings: HostSettings,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'method not allowed' });
        return;
      }
      if (!isLoopback(req)) {
        json(res, 403, { error: 'usage-panel endpoints are loopback-only' });
        return;
      }
      const url = new URL(req.url ?? REPORT_PATH, 'http://127.0.0.1');
      const query = parseQuery(url.searchParams);
      const scan = await scanner.scan({ force: query.refresh === true });
      const report = buildReport(scan.sessions, settings, query, scan.info);
      json(res, 200, report);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        json(res, 500, { error: message });
      } catch {
        // The socket may already be gone; never let a failed response crash the row.
      }
    }
  };
}

/**
 * Plugin body.
 *
 * @param ctx - the Cordis loader entry context.
 * @param config - the row's `config` object (see `cordis.patch.yml`).
 */
export function apply(ctx: HostPluginContext, config?: unknown): void {
  const settings = normalizeConfig(config);
  const scanner = new UsageScanner(settings);
  const reportHandler = createReportHandler(scanner, settings);

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: REPORT_PATH, handler: reportHandler }),
    'usage-panel: report route',
  );

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: HEALTH_PATH,
        handler: (req, res) => {
          if (!isLoopback(req)) {
            json(res, 403, { error: 'usage-panel endpoints are loopback-only' });
            return;
          }
          const stats = scanner.cacheStats();
          json(res, 200, {
            name,
            ok: true,
            sessionRoot: settings.sessionRoot,
            cacheFile: settings.cacheFile,
            cacheTtlMs: settings.cacheTtlMs,
            topN: settings.topN,
            cachedSessions: stats.sessions,
            dirty: stats.dirty,
            timezone: 'Asia/Shanghai',
          });
        },
      }),
    'usage-panel: health route',
  );

  // Warm the cache once shortly after activation so the first panel open is not
  // blocked on decoding every session log.
  let warmupTimer: ReturnType<typeof setTimeout> | null = null;
  if (settings.warmupDelayMs > 0) {
    warmupTimer = setTimeout(() => {
      warmupTimer = null;
      void scanner.scan().catch((error: unknown) => {
        ctx.logger?.warn?.(`[usage-panel] warm-up scan failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, settings.warmupDelayMs);
    // A dangling timer must not keep the host process alive during shutdown.
    warmupTimer.unref?.();
  }

  ctx.effect(
    () => () => {
      if (warmupTimer !== null) {
        clearTimeout(warmupTimer);
        warmupTimer = null;
      }
      void scanner.dispose();
    },
    'usage-panel: cache flush and warm-up timer',
  );

  ctx.logger?.info?.(
    `[usage-panel] mounted; sessions root ${settings.sessionRoot}, cache ${settings.cacheFile}, topN ${String(settings.topN)}`,
  );
}
