/**
 * Sidebar icon for the usage panel.
 *
 * The `sidebar.panellist` owner renders this component in the nav cell and hands
 * it `{ size, active }`. Drawing our own inline SVG keeps the plugin free of any
 * Harness Client package import (no `@deepseek-ai/dsh-client-ui-primitives`), per
 * the plugin authoring contract; colour comes from `currentColor`, so it follows
 * the host theme in both the expanded list and the collapsed rail.
 *
 * @module dsh-usage-charts/client/icon
 */

/** Owner props supplied by the sidebar shell for one panel icon. */
export interface PanelIconProps {
  /** Requested square edge in pixels. */
  size: number;
  /** Whether this panel is the selected main panel. */
  active: boolean;
}

/**
 * Three stacked bars + baseline: the conventional “statistics” glyph.
 *
 * @param props.size - square edge in pixels.
 * @param props.active - selected state (the shell also styles the row).
 */
export function PanelIcon({ size, active }: PanelIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', opacity: active ? 1 : 0.9 }}
    >
      <path d="M2 13.5h12" />
      <rect x="2.6" y="8.2" width="2.4" height="3.6" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="6.8" y="4.6" width="2.4" height="7.2" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="11" y="6.8" width="2.4" height="5" rx="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}
