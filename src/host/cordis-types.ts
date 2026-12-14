/**
 * The subset of the Cordis Host contract this plugin actually uses.
 *
 * dsh plugins are plain ESM modules: the loader calls `apply(ctx, config)` on
 * the object a plugin exports. These declarations exist so the Host half is
 * type-checked without importing `@deepseek-ai/cordis` — the Cordis packages
 * resolve from the Harness installation, not from a profile-installed bundle,
 * and an install-time dependency on them would couple the plugin to one exact
 * Harness build.
 *
 * Every member below was confirmed against the live Host of this installation
 * through the `cordis_inspect_query` Service provider (`webServer`, `effect`).
 *
 * @module dsh-usage-charts/host/cordis-types
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

/** A named HTTP route registered on the Harness web server. */
export interface WebRoute {
  /** `exact` matches one path; `prefix` owns a path prefix. */
  kind: 'exact' | 'prefix';
  /** URL pathname, e.g. `/api/usage-panel/report`. */
  path: string;
  /** Node HTTP handler; the response lifecycle belongs to the handler. */
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

/** The `webServer` Service contract used here. */
export interface WebServerService {
  register(route: WebRoute): () => void;
}

/** Minimal logger surface (the Host logger is optional in some compositions). */
export interface HostLogger {
  info?(message: string): void;
  warn?(message: string): void;
  error?(message: string): void;
}

/**
 * The Host context passed to `apply`.
 *
 * Cordis owns resource lifetime: everything registered inside `ctx.effect()`
 * is disposed when the plugin row unloads, the profile switches, or the
 * process shuts down.
 */
export interface HostPluginContext {
  /** Register a resource and return its disposer from the callback. */
  effect(callback: () => void | (() => void), label?: string): void;
  /** Confirm a Service exists before using it (dependency injection helper). */
  get(name: string): unknown;
  webServer: WebServerService;
  logger?: HostLogger;
}

/** A Host plugin module (Cordis function-plugin form). */
export interface HostPlugin {
  name: string;
  inject: string[];
  apply(ctx: HostPluginContext, config?: unknown): void;
}
