/**
 * Exact 1.0.2 port of HomePanelSizes.kt, PortraitPanelGeometry.kt,
 * LandscapePanelGeometry.kt, and QuickPhraseColumns.kt.
 */

export const HOME_PANEL_SIZES = {
  COLLAPSED: 72,
  PEEK: 184,
  ROW_HEIGHT: 88,
  ROW_GAP: 4,
  EXPANDED_CHROME: 96, // 48px top SheetChrome + 48px bottom CategoryTabs
} as const;

export const LANDSCAPE_PANEL_SIZES = {
  COLLAPSED: 64,
  CHROME: 40,
  TILE: 128,
  GAP: 4,
  MAIN_MINIMUM: 220,
  RAIL: 64,
} as const;

/** Keep phone-sized cards familiar; extra width adds columns (2..6). */
export function quickPhraseColumns(innerWidthPx: number, minimum = 2): number {
  return Math.max(minimum, Math.min(6, Math.floor((innerWidthPx + 4) / 168)));
}

/** Magnetic detent damping within ±24px of any snap stop (matching LandscapePanelGeometry.damp). */
export function dampTowardAnchors(raw: number, anchors: number[], min: number, max: number): number {
  const bounded = Math.max(min, Math.min(max, raw));
  let anchor = anchors[0];
  let bestDist = Math.abs(anchor - bounded);
  for (let i = 1; i < anchors.length; i++) {
    const d = Math.abs(anchors[i] - bounded);
    if (d < bestDist) {
      bestDist = d;
      anchor = anchors[i];
    }
  }
  const distance = bounded - anchor;
  const fraction = Math.min(1, Math.abs(distance) / 24);
  const smooth = fraction * fraction * (3 - 2 * fraction);
  return anchor + distance * (0.55 + 0.45 * smooth);
}

export interface PortraitPanelGeometry {
  anchors: number[];
  maximum: number;
  heightFor: (rows: number) => number;
  nearest: (height: number) => number;
  damp: (raw: number) => number;
  /** velocityPxPerSec: positive = dragging UP (expanding), negative = dragging DOWN (collapsing) */
  settle: (height: number, velocityPxPerSec: number) => number;
}

export function createPortraitPanelGeometry(availableHeight: number): PortraitPanelGeometry {
  const { COLLAPSED, PEEK, ROW_HEIGHT, ROW_GAP, EXPANDED_CHROME } = HOME_PANEL_SIZES;
  const limit = Math.max(PEEK, availableHeight - 64 - 180);
  const heightFor = (rows: number) => EXPANDED_CHROME + rows * ROW_HEIGHT + (rows - 1) * ROW_GAP;

  const anchorSet = new Set<number>([COLLAPSED, PEEK]);
  if (limit < heightFor(2)) {
    anchorSet.add(Math.round(limit));
  } else {
    let rows = 2;
    while (heightFor(rows) <= limit) {
      anchorSet.add(heightFor(rows));
      rows++;
    }
  }
  const anchors = Array.from(anchorSet).sort((a, b) => a - b);
  const maximum = anchors[anchors.length - 1];

  const nearest = (height: number) =>
    anchors.reduce((best, a) => (Math.abs(a - height) < Math.abs(best - height) ? a : best), anchors[0]);

  const damp = (raw: number) => dampTowardAnchors(raw, anchors, COLLAPSED, maximum);

  const settle = (height: number, velocityPxPerSec: number): number => {
    if (height <= COLLAPSED + 12) return COLLAPSED;
    // Match PortraitPanelGeometry.kt: ±600 dp/s threshold
    if (velocityPxPerSec > 600) {
      return anchors.find((a) => a > height + 12) ?? maximum;
    }
    if (velocityPxPerSec < -600) {
      return [...anchors].reverse().find((a) => a < height - 12) ?? COLLAPSED;
    }
    return nearest(height);
  };

  return { anchors, maximum, heightFor, nearest, damp, settle };
}

export interface LandscapePanelGeometry {
  maximumColumns: number;
  anchors: number[];
  maximum: number;
  widthFor: (columns: number) => number;
  columnsAt: (width: number) => number;
  damp: (raw: number) => number;
  /** velocityPxPerSec: positive = dragging LEFT (expanding), negative = dragging RIGHT (collapsing) */
  settle: (width: number, velocityPxPerSec: number) => number;
}

export function createLandscapePanelGeometry(availableWidth: number): LandscapePanelGeometry {
  const { COLLAPSED, CHROME, TILE, GAP } = LANDSCAPE_PANEL_SIZES;
  const widthFor = (columns: number) => CHROME + 16 + columns * TILE + (columns - 1) * GAP;

  let maximumColumns = 1;
  for (let c = 1; c <= 6; c++) {
    if (widthFor(c) <= availableWidth) maximumColumns = c;
  }

  const anchors: number[] = [COLLAPSED];
  for (let c = 1; c <= maximumColumns; c++) {
    anchors.push(widthFor(c));
  }
  const maximum = anchors[anchors.length - 1];

  const columnsAt = (width: number) => {
    let bestCol = 1;
    let bestDist = Infinity;
    for (let c = 1; c <= maximumColumns; c++) {
      const d = Math.abs(widthFor(c) - width);
      if (d < bestDist) {
        bestDist = d;
        bestCol = c;
      }
    }
    return bestCol;
  };

  const nearest = (width: number) =>
    anchors.reduce((best, a) => (Math.abs(a - width) < Math.abs(best - width) ? a : best), anchors[0]);

  const damp = (raw: number) => dampTowardAnchors(raw, anchors, COLLAPSED, maximum);

  const settle = (width: number, velocityPxPerSec: number): number => {
    if (width <= COLLAPSED + 12) return COLLAPSED;
    if (velocityPxPerSec > 600) {
      return anchors.find((a) => a > width + 12) ?? maximum;
    }
    if (velocityPxPerSec < -600) {
      return [...anchors].reverse().find((a) => a < width - 12) ?? COLLAPSED;
    }
    return nearest(width);
  };

  return { maximumColumns, anchors, maximum, widthFor, columnsAt, damp, settle };
}
