/**
 * Exact Web port of KIGTTS 1.0.2 `SubtitleAutoSize.kt` (`SUBTITLE_READABLE_MINIMUM = 24f`).
 * Binary-searches the largest font size `<= preferredPx` (down to `min(24, preferredPx)`)
 * whose wrapped paragraph fits inside `(viewportWidth, viewportHeight)` without clipping.
 * Caches measurements per `(text, fontFamily, fontWeight, bucketedWidth)` so vertical
 * sheet/drawer resize motions reuse cached heights with zero redundant DOM reflows.
 */

export const SUBTITLE_READABLE_MINIMUM = 24;

interface MeasureResult {
  height: number;
  overflowWidth: boolean;
}

const MAX_CACHE_KEYS = 16;
const fitCache = new Map<string, Map<number, MeasureResult>>();

let measurerEl: HTMLDivElement | null = null;

function getMeasurerEl(): HTMLDivElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (measurerEl && measurerEl.isConnected) return measurerEl;
  const el = document.createElement('div');
  el.id = 'kigtts-subtitle-measurer';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = [
    'position:fixed',
    'left:-99999px',
    'top:0',
    'visibility:hidden',
    'pointer-events:none',
    'contain:layout style',
    'line-height:1.25',
    'white-space:pre-wrap',
    'word-break:break-word',
    'overflow-wrap:break-word',
    'padding:0',
    'margin:0',
    'border:0',
    'box-sizing:border-box',
  ].join(';');
  document.body.appendChild(el);
  measurerEl = el;
  return el;
}

export function clearSubtitleFitCache(): void {
  fitCache.clear();
}

/**
 * Measure the largest font size (in px) in `[min(24, preferredPx), preferredPx]`
 * that fits cleanly inside `(viewportWidth, viewportHeight)`.
 */
export function measureFittingSubtitleSize(
  text: string,
  preferredPx: number,
  viewportWidth: number,
  viewportHeight: number,
  fontFamily: string,
  fontWeight: number,
): number {
  const maximum = Math.max(12, preferredPx);
  const minimum = Math.min(SUBTITLE_READABLE_MINIMUM, maximum);
  if (!text || viewportWidth <= 0 || viewportHeight <= 0) {
    return maximum;
  }

  // Conservative 8px width bucket matches `SubtitleAutoSize.kt` line 69
  const measuredWidth = Math.max(1, Math.floor(viewportWidth / 8) * 8);
  const availHeight = Math.max(1, Math.floor(viewportHeight));

  const renderText = text.endsWith('\n') ? `${text}\u200b` : text;
  const cacheKey = `${measuredWidth}|${fontWeight}|${fontFamily}|${renderText}`;
  let metrics = fitCache.get(cacheKey);
  if (metrics) {
    // Refresh LRU order
    fitCache.delete(cacheKey);
    fitCache.set(cacheKey, metrics);
  } else {
    if (fitCache.size >= MAX_CACHE_KEYS) {
      const oldestKey = fitCache.keys().next().value;
      if (oldestKey !== undefined) fitCache.delete(oldestKey);
    }
    metrics = new Map<number, MeasureResult>();
    fitCache.set(cacheKey, metrics);
  }

  const el = getMeasurerEl();
  if (!el) return maximum;

  let domPrepared = false;
  const prepareDom = () => {
    if (domPrepared) return;
    el.style.width = `${measuredWidth}px`;
    el.style.fontFamily = fontFamily;
    el.style.fontWeight = String(fontWeight);
    el.textContent = renderText;
    domPrepared = true;
  };

  const fits = (sizePx: number): boolean => {
    const keySize = Math.round(sizePx * 2) / 2;
    let res = metrics!.get(keySize);
    if (!res) {
      prepareDom();
      el.style.fontSize = `${keySize}px`;
      const h = el.getBoundingClientRect().height;
      const overflowW = el.scrollWidth > measuredWidth + 1;
      res = { height: h, overflowWidth: overflowW };
      metrics!.set(keySize, res);
    }
    return !res.overflowWidth && res.height <= availHeight + 0.5;
  };

  if (fits(maximum)) return maximum;

  let low = Math.floor(minimum);
  let high = Math.floor(maximum);
  let best = minimum;
  while (low <= high) {
    const candidate = Math.floor((low + high) / 2);
    if (fits(candidate)) {
      best = candidate;
      low = candidate + 1;
    } else {
      high = candidate - 1;
    }
  }
  return best;
}
