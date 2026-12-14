/**
 * dsh-usage-charts — browser half.
 *
 * The Harness Client module loader evaluates this file as a lazy factory: it
 * hands back a `require` bound to the page's module table, and the returned
 * module must expose the Cordis client-plugin shape (`inject` + `apply(ctx)`).
 *
 * The plugin contributes three seats, all rendered by the same Host-aggregated
 * document:
 *
 * 1. `main` (keyed by panel id) — the full-page usage panel reached from the
 *    sidebar icon;
 * 2. `sidebar.panellist` — the sidebar icon that selects that panel;
 * 3. `settings.section` — a “用量统计” page inside Settings, for desktop shell
 *    navigation.
 *
 * Only `react` / `react/jsx-runtime` are required from the host module table.
 * Everything else — controls, charts, tooltips, styles, dictionaries — is local
 * to this bundle, so the plugin cannot be broken by a Harness Client package
 * changing its exports.
 *
 * @module dsh-usage-charts/client
 */

import { UsagePage, UsageSettingsSection } from './dashboard.js';
import { PanelIcon } from './icon.js';
import { LOCALE_NS, en, zh } from './locale.js';
import { STYLE_ID, STYLE_TEXT } from './style.js';

/** Cordis plugin name; also the Client module id. */
export const name = 'usage-panel';

/** Client services this plugin body needs. */
export const inject = ['slots', 'locale'];

/** Stable id used for the main-panel key, sidebar cell, and settings section. */
export const PANEL_ID = 'usage-panel';

/** Registration options accepted by the Client slot service (subset used here). */
interface SlotRegistrationOptions {
  name: string;
  id?: string;
  key?: string;
  order?: number;
  locale?: string;
  label?: string | (() => string);
}

/** The subset of the Client context this plugin uses. */
interface ClientPluginContext {
  effect(callback: () => void | (() => void), label?: string): void;
  slots: {
    inject(name: string, callback: () => unknown): () => void;
    register(options: SlotRegistrationOptions, component: (props: any) => unknown): unknown;
  };
  locale: {
    register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void;
    bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  };
}

/**
 * Client plugin body.
 *
 * Every registration is owned by a `ctx.effect`/`ctx.slots.inject` scope, so
 * unloading the plugin row removes the style element, dictionaries, and seats.
 *
 * @param ctx - the Client plugin context.
 */
export function apply(ctx: ClientPluginContext): void {
  const translate = ctx.locale.bind(LOCALE_NS);
  const label = (): string => translate('panel.title');

  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), 'usage-panel: locale dictionaries');

  ctx.effect(() => {
    const element = document.createElement('style');
    element.setAttribute('data-dsh-plugin', STYLE_ID);
    element.textContent = STYLE_TEXT;
    document.head.appendChild(element);
    return () => {
      element.remove();
    };
  }, 'usage-panel: styles');

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 35,
        locale: LOCALE_NS,
        label,
      },
      PanelIcon,
    ),
  );

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: LOCALE_NS,
      },
      UsagePage,
    ),
  );

  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: PANEL_ID,
        order: 240,
        locale: LOCALE_NS,
        label,
      },
      UsageSettingsSection,
    ),
  );
}
