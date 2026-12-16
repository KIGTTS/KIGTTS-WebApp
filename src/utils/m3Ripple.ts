// Authentic Android 12–16 / Material 3 soft diffused ripple with screen-space AOSP `triangleNoise` micro-sparkle.
// Ports AOSP `RippleShader.java`:
// - Base wave: smooth feathered Gaussian-like softCircle expanding on GPU compositor (`transform` + `opacity`)
// - Micro-sparkle: 256×256 AOSP `triangleNoise` alpha mask rendered at `84px` CSS size (~1 physical device pixel
//   on 3x mobile displays) on an UNSCALED screen-space sibling layer so micro-grains never bloat while expanding.
// - Automatic opt-out in Ink Screen & Reduced Motion modes; zero interference with scroll or iOS Taptic `<label>`.

const RIPPLE_LAYER_ATTR = 'data-m3-ripple';
const RIPPLE_NOISE_VAR = '--m3-ripple-noise-url';
const RIPPLE_TARGET_SELECTOR = [
  'button:not(:disabled):not([data-no-ripple="true"]):not(.m3e-switch):not(.cam-shutter-photo):not(.cam-shutter-video)',
  '.setting-item.is-clickable:not([aria-disabled="true"]):not([data-no-ripple="true"])',
  '.quick-drag-zone:not([data-no-ripple="true"])',
  '[role="tab"]:not([aria-disabled="true"]):not([data-no-ripple="true"])',
  '[role="radio"]:not([aria-disabled="true"]):not([data-no-ripple="true"])',
].join(', ');

interface ActiveRipple {
  pointerId: number;
  startX: number;
  startY: number;
  startedAt: number;
  host: HTMLElement;
  layer: HTMLSpanElement;
  wave: HTMLSpanElement;
  sparkle: HTMLSpanElement;
  released: boolean;
}

let cachedNoiseInstalled = false;

/** Exact AOSP `RippleShader.java` procedural `triangleNoise(vec2 n)` in [-1, 1]. */
function aospTriangleNoise(x: number, y: number): number {
  const fract = (v: number) => v - Math.floor(v);
  const nx = fract(x * 0.3183099 + 0.71);
  const ny = fract(y * 0.3183099 + 0.113);
  const prod = nx * (ny + 17.37) * (ny * (nx + 92.31));
  return fract(prod * 95.4307) + fract(prod * 75.04961) - 1.0;
}

/**
 * Generates a single cached 256×256 ultra-fine physical-pixel sparkle alpha mask using AOSP `triangleNoise`,
 * exposed via `--m3-ripple-noise-url` so CSS `mask-image` tints it automatically with `currentColor`.
 */
function ensureRippleSparkleTexture(): void {
  if (cachedNoiseInstalled || typeof document === 'undefined') return;
  cachedNoiseInstalled = true;
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const n1 = aospTriangleNoise(x, y);
        const n2 = aospTriangleNoise(x + 137, y + 293);
        // Fine Android 13–16 sparkle shimmer: sparse crisp single-pixel glints + powdery veil
        const glint = Math.pow(Math.abs(Math.sin(Math.PI * (n1 * 1.12 + 0.23))), 3.8);
        const mist = Math.max(0, (n2 + 0.25) * 0.28);
        const alpha = Math.max(0, Math.min(255, Math.round((glint * 0.88 + mist) * 255)));
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = alpha;
      }
    }
    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL('image/png');
    document.documentElement.style.setProperty(RIPPLE_NOISE_VAR, `url("${url}")`);
  } catch {
    // Graceful degradation: pure soft Gaussian ripple remains active without sparkle mask
  }
}

function resolveRippleHost(rawTarget: EventTarget | null): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  if (rawTarget.closest('[data-no-ripple="true"], [data-kigtts-haptic-proxy="true"]')) {
    return null;
  }

  const matched = rawTarget.closest<HTMLElement>(RIPPLE_TARGET_SELECTOR);
  if (!matched) return null;

  // Collapsed QuickText dock button: clip ripple cleanly to `.dock-main-pill`; skip when expanded into drag handle
  if (matched.classList.contains('quick-drag-zone')) {
    const sheet = matched.closest('.quick-sheet-portrait, .quick-sheet-landscape');
    if (sheet?.classList.contains('is-open')) return null;
    const pill = matched.querySelector<HTMLElement>('.dock-main-pill');
    return pill ?? null;
  }

  // Avoid double ripple when interacting with nested controls inside SettingItem
  if (
    matched.classList.contains('setting-item') &&
    rawTarget.closest('.m3e-switch, input, select, textarea, .m3e-slider-wrap')
  ) {
    return null;
  }

  return matched;
}

function getOrCreateLayer(host: HTMLElement): HTMLSpanElement {
  let layer = host.querySelector<HTMLSpanElement>(`:scope > span[${RIPPLE_LAYER_ATTR}="true"]`);
  if (layer) return layer;

  const cs = window.getComputedStyle(host);
  if (cs.position === 'static') {
    host.style.position = 'relative';
    host.dataset.m3RipplePos = '1';
  }

  layer = document.createElement('span');
  layer.className = 'm3-ripple-layer';
  layer.setAttribute(RIPPLE_LAYER_ATTR, 'true');
  layer.setAttribute('aria-hidden', 'true');
  host.appendChild(layer);
  return layer;
}

function cleanupLayerIfEmpty(host: HTMLElement, layer: HTMLSpanElement): void {
  if (layer.childElementCount > 0) return;
  layer.remove();
  if (host.dataset.m3RipplePos === '1') {
    host.style.position = '';
    delete host.dataset.m3RipplePos;
  }
}

export function installM3Ripples(enabled: boolean): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !enabled) {
    return () => {};
  }

  ensureRippleSparkleTexture();

  const activeByPointer = new Map<number, ActiveRipple>();
  const cleanupTimers = new Set<number>();

  const releaseRipple = (entry: ActiveRipple, fastCancel = false) => {
    if (entry.released) return;
    entry.released = true;
    activeByPointer.delete(entry.pointerId);

    const elapsed = performance.now() - entry.startedAt;
    const holdDelay = fastCancel ? 0 : Math.max(0, 120 - elapsed);

    const startFade = () => {
      entry.layer.classList.remove('is-pressing');
      const exitCls = fastCancel ? 'is-cancelling' : 'is-exiting';
      entry.wave.classList.add(exitCls);
      entry.sparkle.classList.add(exitCls);
      const removeMs = fastCancel ? 180 : 350;
      const removeTid = window.setTimeout(() => {
        cleanupTimers.delete(removeTid);
        entry.wave.remove();
        entry.sparkle.remove();
        cleanupLayerIfEmpty(entry.host, entry.layer);
      }, removeMs);
      cleanupTimers.add(removeTid);
    };

    if (holdDelay === 0) {
      startFade();
    } else {
      const holdTid = window.setTimeout(() => {
        cleanupTimers.delete(holdTid);
        startFade();
      }, holdDelay);
      cleanupTimers.add(holdTid);
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (document.documentElement.dataset.inkScreen === 'true') return;
    if (document.documentElement.dataset.reducedMotion === 'true') return;

    const host = resolveRippleHost(e.target);
    if (!host) return;

    const rect = host.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 16) return;

    const localX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const localY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

    const maxDx = Math.max(localX, rect.width - localX);
    const maxDy = Math.max(localY, rect.height - localY);
    const radius = Math.max(36, Math.hypot(maxDx, maxDy) * 1.38);
    const diameter = Math.ceil(radius * 2);

    const layer = getOrCreateLayer(host);
    // Cap concurrent wave pairs inside one button (3 pairs = 6 nodes)
    while (layer.childElementCount >= 6 && layer.firstElementChild) {
      layer.firstElementChild.remove();
    }

    const wave = document.createElement('span');
    wave.className = 'm3-ripple-wave';
    wave.setAttribute(RIPPLE_LAYER_ATTR, 'wave');
    wave.style.width = `${diameter}px`;
    wave.style.height = `${diameter}px`;
    wave.style.left = `${(localX - radius).toFixed(1)}px`;
    wave.style.top = `${(localY - radius).toFixed(1)}px`;

    // Unscaled screen-space micro-sparkle overlay (keeps every noise grain at ~1 physical device pixel!)
    const sparkle = document.createElement('span');
    sparkle.className = 'm3-ripple-sparkle';
    sparkle.setAttribute(RIPPLE_LAYER_ATTR, 'sparkle');
    sparkle.style.setProperty('--rx', `${localX.toFixed(1)}px`);
    sparkle.style.setProperty('--ry', `${localY.toFixed(1)}px`);
    sparkle.style.setProperty('--rr', `${Math.ceil(radius * 0.92)}px`);
    // Randomize mask phase per tap so consecutive taps shimmer uniquely like Android RippleShader
    const phaseX = Math.floor(Math.random() * 84);
    const phaseY = Math.floor(Math.random() * 84);
    sparkle.style.webkitMaskPosition = `${phaseX}px ${phaseY}px`;
    sparkle.style.maskPosition = `${phaseX}px ${phaseY}px`;

    layer.appendChild(wave);
    layer.appendChild(sparkle);
    layer.classList.add('is-pressing');

    requestAnimationFrame(() => {
      if (wave.isConnected) wave.classList.add('is-entered');
      if (sparkle.isConnected) sparkle.classList.add('is-entered');
    });

    activeByPointer.set(e.pointerId, {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: performance.now(),
      host,
      layer,
      wave,
      sparkle,
      released: false,
    });
  };

  const onPointerMove = (e: PointerEvent) => {
    const entry = activeByPointer.get(e.pointerId);
    if (!entry) return;
    if (Math.hypot(e.clientX - entry.startX, e.clientY - entry.startY) > 12) {
      releaseRipple(entry, true);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const entry = activeByPointer.get(e.pointerId);
    if (entry) releaseRipple(entry, false);
  };

  const onPointerCancel = (e: PointerEvent) => {
    const entry = activeByPointer.get(e.pointerId);
    if (entry) releaseRipple(entry, true);
  };

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
  window.addEventListener('pointerup', onPointerUp, { capture: true, passive: true });
  window.addEventListener('pointercancel', onPointerCancel, { capture: true, passive: true });

  return () => {
    document.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('pointermove', onPointerMove, { capture: true });
    window.removeEventListener('pointerup', onPointerUp, { capture: true });
    window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
    cleanupTimers.forEach((tid) => clearTimeout(tid));
    cleanupTimers.clear();
    activeByPointer.clear();
    document.querySelectorAll(`[${RIPPLE_LAYER_ATTR}="true"]`).forEach((node) => {
      const parent = node.parentElement;
      node.remove();
      if (parent && parent.dataset.m3RipplePos === '1') {
        parent.style.position = '';
        delete parent.dataset.m3RipplePos;
      }
    });
  };
}
