/**
 * Client stylesheet for dsh-usage-charts.
 *
 * Rules of the house (Harness UI conventions):
 * - colours come from `--dsw-alias-*` theme tokens only, so light/dark mode and
 *   custom themes are inherited instead of guessed;
 * - class names are prefixed `du-` so nothing leaks into the host UI;
 * - the sheet is injected once inside `ctx.effect()` and removed on disposal.
 *
 * @module dsh-usage-charts/client/style
 */

/** Attribute value used to identify the injected style element. */
export const STYLE_ID = 'dsh-usage-panel-styles';

/** The complete stylesheet text. */
export const STYLE_TEXT = `
.du-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-size: 13px;
  line-height: 1.55;
}
.du-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
}
.du-content {
  max-width: 1180px;
  margin: 0 auto;
  padding: 24px clamp(20px, 3vw, 40px) 56px;
}
.du-settingsRoot {
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.55;
}
.du-settingsRoot .du-content {
  max-width: none;
  padding: 0 0 32px;
}

.du-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}
.du-heading { min-width: 0; }
.du-title {
  margin: 0;
  font-size: 20px;
  font-weight: 500;
  line-height: 28px;
}
.du-subtitle {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.du-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.du-updated {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.du-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s ease;
}
.du-button:hover { background: var(--dsw-alias-interactive-bg-hover); }
.du-button:disabled { cursor: progress; opacity: 0.65; }
.du-button:focus-visible,
.du-tab:focus-visible,
.du-drillClear:focus-visible,
.du-row:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 2px;
}

.du-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 22px;
  margin-bottom: 16px;
}
.du-controlGroup {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.du-controlLabel {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  white-space: nowrap;
}
.du-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
}
.du-tab {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  border-radius: 8px;
  padding: 4px 10px;
  cursor: pointer;
  white-space: nowrap;
}
.du-tab:hover { color: var(--dsw-alias-label-primary); }
.du-tab[aria-pressed='true'] {
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 0 0 0.5px var(--dsw-alias-border-l2);
}

.du-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px;
  margin-bottom: 18px;
}
.du-card {
  min-width: 0;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.du-cardLabel {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}
.du-cardValue {
  margin-top: 2px;
  font-size: 18px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.du-cardSub {
  margin-top: 2px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.du-badge {
  padding: 0 5px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-tertiary);
  font-size: 10px;
  line-height: 15px;
}

.du-section {
  min-width: 0;
  margin-bottom: 16px;
  padding: 14px 16px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
}
.du-sectionHead {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.du-sectionTitle {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}
.du-hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}
.du-headRight {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.du-headRight .du-tabs { flex: none; }
.du-zoom {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
  padding: 2px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
}
.du-zoomBtn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.du-zoomBtn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.du-zoomBtn:disabled { opacity: 0.35; cursor: default; }
.du-zoomBtn:focus-visible,
.du-zoomReset:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.du-zoomRange {
  min-width: 68px;
  padding: 0 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
}
.du-zoomReset {
  appearance: none;
  height: 22px;
  padding: 0 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.du-zoomReset:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.du-zoomReset:disabled { opacity: 0.35; cursor: default; }
.du-drillBar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.du-drillClear {
  appearance: none;
  border: 0;
  background: none;
  padding: 0;
  color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.du-chartWrap,
.du-heatWrap { position: relative; }
.du-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-bottom: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.du-legendItem {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.du-legendButton {
  appearance: none;
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  border-radius: 4px;
}
.du-legendButton:hover { color: var(--dsw-alias-label-primary); }
.du-legendButton:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 2px;
}
.du-legendButton[data-hidden='true'] {
  opacity: 0.42;
  text-decoration: line-through;
}
.du-swatch {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  flex: none;
}
.du-chartScroll {
  overflow-x: auto;
  overflow-y: hidden;
  padding-bottom: 2px;
}
.du-chartSvg { display: block; }
.du-chartSvg text {
  fill: var(--dsw-alias-label-tertiary);
  font-family: inherit;
  font-size: 10px;
}
.du-chartSvg .du-clipNote {
  fill: var(--dsw-alias-state-warn-primary);
  font-size: 10px;
}
.du-barHit { fill: transparent; }
.du-barHit:hover { fill: var(--dsw-alias-interactive-bg-hover); }
.du-barSegment { transition: opacity 0.12s ease; }
.du-bar:hover .du-barSegment { opacity: 0.82; }

.du-heatSvg { display: block; }
.du-heatCell { stroke: none; }
.du-heatCell[data-level='0'] { fill: var(--dsw-alias-bg-layer-2); }
.du-heatCell[data-level='1'] { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); fill-opacity: 0.16; }
.du-heatCell[data-level='2'] { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); fill-opacity: 0.32; }
.du-heatCell[data-level='3'] { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); fill-opacity: 0.52; }
.du-heatCell[data-level='4'] { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); fill-opacity: 0.72; }
.du-heatCell[data-level='5'] { fill: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); fill-opacity: 0.92; }
.du-heatCell:hover { stroke: var(--dsw-alias-label-primary); stroke-width: 1; }
.du-heatFooter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}
.du-heatScale {
  display: inline-flex;
  gap: 2px;
}
.du-heatScale > span {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
}

.du-tip {
  position: absolute;
  z-index: 30;
  min-width: 168px;
  max-width: 280px;
  padding: 8px 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 8px 26px rgb(0 0 0 / 16%);
  font-size: 11px;
  line-height: 1.7;
  pointer-events: none;
  transform: translateX(-50%);
}
.du-tipTitle { font-weight: 500; margin-bottom: 2px; }
.du-tipRow {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.du-tipMuted { color: var(--dsw-alias-label-tertiary); }
.du-tipSep {
  height: 0.5px;
  margin: 4px 0;
  background: var(--dsw-alias-border-l1);
}

.du-tableWrap { overflow-x: auto; }
.du-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  white-space: nowrap;
}
.du-table th {
  padding: 6px 8px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-tertiary);
  font-weight: 500;
  text-align: left;
}
.du-table td {
  padding: 7px 8px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  vertical-align: top;
}
.du-table tbody tr:last-child td { border-bottom: 0; }
.du-table .du-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.du-row { cursor: pointer; }
.du-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.du-row[data-selected='true'] { background: var(--dsw-alias-interactive-bg-hover); }
.du-nameCell {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  max-width: 340px;
}
.du-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.du-subLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}
.du-share {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 108px;
}
.du-shareBar {
  flex: 1;
  min-width: 48px;
  height: 5px;
  border-radius: 3px;
  background: var(--dsw-alias-bg-layer-2);
  overflow: hidden;
}
.du-shareBar > span {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
}
.du-shareValue {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.du-rank {
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
  width: 28px;
}

.du-notes {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 1.7;
}
.du-notes > summary {
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.du-notes ul {
  margin: 8px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.du-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-state-error-primary);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
}
.du-bannerBody { min-width: 0; overflow-wrap: anywhere; }
.du-empty {
  padding: 36px 0;
  text-align: center;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.du-countNote {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}

@media (max-width: 760px) {
  .du-nameCell { max-width: 170px; }
  .du-share { min-width: 84px; }
  .du-actions { width: 100%; justify-content: flex-end; }
}
`;
