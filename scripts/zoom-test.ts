/**
 * Unit checks for the Client vertical-axis zoom helpers (development only).
 *
 * @internal
 */

import {
  MAX_Y_SCALE,
  MIN_Y_SCALE,
  axisMaxFor,
  clampYScale,
  formatYScale,
  isClipped,
  stepYScale,
} from '../src/client/zoom.js';

/**
 * Run every vertical-zoom assertion.
 *
 * @returns number of failed assertions.
 */
export function runZoomTest(): number {
  let failures = 0;
  const check = (condition: boolean, label: string): void => {
    if (condition) {
      console.log(`  ok   ${label}`);
      return;
    }
    failures += 1;
    console.error(`  FAIL ${label}`);
  };

  check(clampYScale(1) === 1, 'scale 1 is the fit view');
  check(clampYScale(0) === 1, 'a zero scale falls back to fit');
  check(clampYScale(Number.NaN) === 1, 'a non-finite scale falls back to fit');
  check(clampYScale(-5) === 1, 'a negative scale falls back to fit');
  check(clampYScale(1e9) === MAX_Y_SCALE, 'scale clamps at the maximum');
  check(clampYScale(1e-9) === MIN_Y_SCALE, 'scale clamps at the minimum');

  const up = stepYScale(1, 1);
  check(up > 1, '＋ increases the scale');
  check(stepYScale(MAX_Y_SCALE, 1) === MAX_Y_SCALE, '＋ saturates at the maximum');
  check(stepYScale(3, -1) < 3, '− decreases the scale');
  check(stepYScale(MIN_Y_SCALE, -1) === MIN_Y_SCALE, '− saturates at the minimum');
  check(Math.abs(stepYScale(stepYScale(1, 1), -1) - 1) < 1e-9, '＋ then − returns to the fit scale');

  check(Math.abs(axisMaxFor(1000, 1) - 1000) < 1e-9, 'fit axis equals the fitted maximum');
  check(axisMaxFor(1000, 2) < 1000, 'zoom-in lowers the plotted maximum');
  check(axisMaxFor(1000, 0.5) > 1000, 'zoom-out raises the plotted maximum');

  check(isClipped(1200, 1000), 'data above the axis is clipped');
  check(!isClipped(900, 1000), 'data below the axis is not clipped');
  check(!isClipped(1000, 1000), 'data equal to the axis is not clipped');
  check(!isClipped(Number.NaN, 1000), 'non-finite data is never reported as clipped');

  check(formatYScale(1) === '×1', 'fit scale formats as ×1');
  check(formatYScale(2.25) === '×2.3', 'fractional scale formats with one decimal');
  check(formatYScale(50) === '×50', 'integer scale formats without decimals');

  return failures;
}
