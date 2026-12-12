// Modern Android 12–16 / Material 3 soft diffused ripple effect (Compose `ripple()`).
// Unlike legacy Material 1/2 hard-edged circular ripples, uses a wide feathered radial bloom,
// subtle pressed state-layer veil, and delicate GPU-composited sparkle mist — with zero hard rim,
// zero layout thrash, zero interference with scroll or iOS Taptic `<label>` overlays, and automatic
// opt-out in Ink Screen & Reduced Motion modes.

const RIPPLE_LAYER_ATTR = 'data-m3-ripple';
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
  released: boolean;
}

function resolveRippleHost(rawTarget: EventTarget | null): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  if (rawTarget.closest('[data-no-ripple="true"], [data-kigtts-haptic-proxy="true"]')) {
    return null;
  }

  const matched = rawTarget.closest<HTMLElement>(RIPPLE_TARGET_SELECTOR);
  if (!matched) return null;

  // Special case: collapsed QuickText dock button — render the soft ripple inside `.dock-main-pill`
  // so it clips cleanly to the teal capsule; skip when expanded into the tiny 5px drag bar.
  if (matched.classList.contains('quick-drag-zone')) {
    const sheet = matched.closest('.quick-sheet-portrait, .quick-sheet-landscape');
    if (sheet?.classList.contains('is-open')) return null;
    const pill = matched.querySelector<HTMLElement>('.dock-main-pill');
    return pill ?? null;
  }

  // If clicking a nested switch or nested button inside a SettingItem, skip outer SettingItem ripple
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

  const activeByPointer = new Map<number, ActiveRipple>();
  const cleanupTimers = new Set<number>();

  const releaseRipple = (entry: ActiveRipple, fastCancel = false) => {
    if (entry.released) return;
    entry.released = true;
    activeByPointer.delete(entry.pointerId);

    const elapsed = performance.now() - entry.startedAt;
    // Keep even ultra-fast finger taps visible long enough for a silky bloom unless scroll-cancelled
    const holdDelay = fastCancel ? 0 : Math.max(0, 125 - elapsed);

    const startFade = () => {
      entry.layer.classList.remove('is-pressing');
      entry.wave.classList.add(fastCancel ? 'is-cancelling' : 'is-exiting');
      const removeMs = fastCancel ? 190 : 390;
      const removeTid = window.setTimeout(() => {
        cleanupTimers.delete(removeTid);
        entry.wave.remove();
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

    // Distance to farthest corner, scaled up so the feathered radial falloff reaches every edge softly
    const maxDx = Math.max(localX, rect.width - localX);
    const maxDy = Math.max(localY, rect.height - localY);
    const radius = Math.max(36, Math.hypot(maxDx, maxDy) * 1.42);
    const diameter = Math.ceil(radius * 2);

    const layer = getOrCreateLayer(host);
    // Cap concurrent waves inside one button to 3 so rapid tapping stays ultra-crisp
    while (layer.childElementCount >= 3 && layer.firstElementChild) {
      layer.firstElementChild.remove();
    }

    const wave = document.createElement('span');
    wave.className = 'm3-ripple-wave';
    wave.setAttribute(RIPPLE_LAYER_ATTR, 'wave');
    wave.style.width = `${diameter}px`;
    wave.style.height = `${diameter}px`;
    wave.style.left = `${(localX - radius).toFixed(1)}px`;
    wave.style.top = `${(localY - radius).toFixed(1)}px`;

    layer.appendChild(wave);
    layer.classList.add('is-pressing');

    // Trigger GPU enter transition on the next paint frame
    requestAnimationFrame(() => {
      if (wave.isConnected) {
        wave.classList.add('is-entered');
      }
    });

    activeByPointer.set(e.pointerId, {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: performance.now(),
      host,
      layer,
      wave,
      released: false,
    });
  };

  const onPointerMove = (e: PointerEvent) => {
    const entry = activeByPointer.get(e.pointerId);
    if (!entry) return;
    // If finger moved to scroll/drag, softly cancel the ripple immediately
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
