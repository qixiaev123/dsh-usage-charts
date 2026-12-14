/**
 * Vertical-axis (usage) zoom helpers for the daily usage charts.
 *
 * The time axis is already controlled by the window buttons (7/30/90/365/all),
 * so the charts only need a way to magnify the *token* axis: when a few small
 * days sit near the baseline, shrinking the plotted maximum (`axisMax`) spreads
 * them vertically instead of piling them up at the bottom.
 *
 * There is no baseline offset: both the stacked bars and the polylines are drawn
 * from 0, so the only adjustable quantity is how many tokens the plot height
 * represents. Values above that maximum are clipped by the chart (and the chart
 * says so), which is the expected behaviour of a usage zoom.
 *
 * All helpers are pure; `axisMax` is `fitted maximum / scale`.
 *
 * @module dsh-usage-charts/client/zoom
 */

/** Smallest vertical scale (zoom-out: 2× headroom above the fitted maximum). */
export const MIN_Y_SCALE = 0.5;

/** Largest vertical scale (zoom-in: plot one fiftieth of the fitted maximum). */
export const MAX_Y_SCALE = 50;

/** Multiplier applied per `＋` / `−` step (or wheel notch). */
export const Y_SCALE_STEP = 1.5;

/**
 * Clamp a scale into the supported range.
 *
 * Non-finite input (e.g. from a stored preference) falls back to 1, the fit view.
 *
 * @param scale - requested vertical scale.
 */
export function clampYScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_Y_SCALE, Math.max(MIN_Y_SCALE, scale));
}

/**
 * One `＋` / `−` step.
 *
 * @param scale - current scale.
 * @param direction - `1` zooms in (axis max shrinks), `-1` zooms out.
 * @returns the clamped next scale.
 */
export function stepYScale(scale: number, direction: 1 | -1): number {
  const current = clampYScale(scale);
  const next = direction === 1 ? current * Y_SCALE_STEP : current / Y_SCALE_STEP;
  return clampYScale(next);
}

/**
 * The value at the top of the plot for a fitted maximum and a vertical scale.
 *
 * @param fittedMax - nice-rounded maximum of the drawn data (`niceCeil`).
 * @param scale - vertical scale (1 = fit, >1 = magnified).
 */
export function axisMaxFor(fittedMax: number, scale: number): number {
  const safeMax = Number.isFinite(fittedMax) && fittedMax > 0 ? fittedMax : 1;
  const safeScale = clampYScale(scale);
  return safeMax / safeScale;
}

/**
 * Whether the data exceeds the plotted maximum (i.e. the chart clips something).
 *
 * @param dataMax - largest drawn value.
 * @param axisMax - value at the top of the plot.
 */
export function isClipped(dataMax: number, axisMax: number): boolean {
  if (!Number.isFinite(dataMax) || !Number.isFinite(axisMax) || axisMax <= 0) return false;
  return dataMax > axisMax + Math.max(1, axisMax * 0.0005);
}

/** Human-readable label for a scale: `×1.0`, `×2.2`, `×50`. */
export function formatYScale(scale: number): string {
  const safe = clampYScale(scale);
  if (Math.abs(safe - 1) < 0.001) return '×1';
  return safe >= 10 ? `×${Math.round(safe)}` : `×${(Math.round(safe * 10) / 10).toFixed(1)}`;
}
