// iOS Safari & Standalone PWA Viewport / Pinch-Zoom / Keyboard Avoidance Guard:
// 1. Prevents WebKit from getting `env(safe-area-inset-top)` stuck at 0px after rotating
//    landscape -> portrait (memorizes genuinely measured portrait insets per WebView).
// 2. Blocks whole-page two-finger pinch zoom (`gesture*` & multi-touch `touchmove`/`touchstart`)
//    while preserving intentional multi-touch inside opted-in surfaces (`[data-allow-multitouch]`,
//    such as Sketchpad canvas pinch-to-zoom).
// 3. Synchronizes `.app-shell` and `.modal-backdrop` with `window.visualViewport` (`--kigtts-vv-top`,
//    `--kigtts-vv-height`, `--kigtts-keyboard-inset`) so iOS soft keyboard avoidance resizes
//    cleanly above the keyboard (native `imePadding` parity) and resets cleanly on dismiss.
// 4. Tags `html[data-ios]`, `html[data-ios-standalone]`, and `html[data-keyboard-open]`.

const PORTRAIT_TOP_KEY = 'kigtts_ios_portrait_safe_top_v2';
const PORTRAIT_BOTTOM_KEY = 'kigtts_ios_portrait_safe_bottom_v2';

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIPadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return /iPhone|iPad|iPod/i.test(ua) || isIPadOs;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function isIosStandalone(): boolean {
  if (!isIosDevice() || typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return ![
      'button',
      'submit',
      'reset',
      'checkbox',
      'radio',
      'range',
      'file',
      'color',
      'hidden',
      'image',
    ].includes(type);
  }
  return el.isContentEditable;
}

function readStoredNumber(key: string): number {
  try {
    const raw = sessionStorage.getItem(key);
    const n = raw ? parseFloat(raw) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeStoredNumber(key: string, val: number): void {
  try {
    if (val > 0) sessionStorage.setItem(key, String(Math.round(val)));
  } catch {
    // ignore
  }
}

export function installIosViewportFix(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const root = document.documentElement;
  const ios = isIosDevice();
  const standalone = isIosStandalone();

  if (ios) root.dataset.ios = 'true';
  if (standalone) root.dataset.iosStandalone = 'true';

  // Ensure CSS variables always have valid initial values across all platforms
  root.style.setProperty('--kigtts-vv-top', '0px');
  root.style.setProperty('--kigtts-vv-height', '100%');
  root.style.setProperty('--kigtts-keyboard-inset', '0px');

  const isTouchCapable = ios || isAndroidDevice() || (navigator.maxTouchPoints ?? 0) > 1;

  // Fallback visualViewport keyboard avoidance for non-iOS mobile browsers that ignore interactive-widget
  if (!ios) {
    if (!isTouchCapable || !window.visualViewport) return () => {};
    let rafId: number | null = null;
    const syncAndroidVv = () => {
      rafId = null;
      const vv = window.visualViewport;
      if (!vv) return;
      const layoutH = window.innerHeight;
      const vvH = Math.round(vv.height);
      const delta = layoutH - vvH;
      const kbOpen = vv.scale <= 1.05 && delta > 100 && isEditableElement(document.activeElement);
      if (kbOpen) {
        const vvTop = Math.max(0, Math.min(layoutH - vvH, Math.round(vv.offsetTop)));
        root.dataset.keyboardOpen = 'true';
        root.style.setProperty('--kigtts-vv-top', `${vvTop}px`);
        root.style.setProperty('--kigtts-vv-height', `${vvH}px`);
        root.style.setProperty('--kigtts-keyboard-inset', `${Math.max(0, layoutH - vvH - vvTop)}px`);
      } else {
        delete root.dataset.keyboardOpen;
        root.style.setProperty('--kigtts-vv-top', '0px');
        root.style.setProperty('--kigtts-vv-height', '100%');
        root.style.setProperty('--kigtts-keyboard-inset', '0px');
      }
    };
    const schedule = () => {
      if (rafId === null) rafId = requestAnimationFrame(syncAndroidVv);
    };
    window.visualViewport.addEventListener('resize', schedule);
    window.visualViewport.addEventListener('scroll', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      document.removeEventListener('focusout', schedule);
    };
  }

  // Hidden safe-area measurement probe (iOS)
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = [
    'position:fixed',
    'top:0',
    'left:0',
    'width:0',
    'height:0',
    'visibility:hidden',
    'pointer-events:none',
    'padding-top:env(safe-area-inset-top, 0px)',
    'padding-right:env(safe-area-inset-right, 0px)',
    'padding-bottom:env(safe-area-inset-bottom, 0px)',
    'padding-left:env(safe-area-inset-left, 0px)',
  ].join(';');
  document.body.appendChild(probe);

  let knownPortraitTop = readStoredNumber(PORTRAIT_TOP_KEY);
  let knownPortraitBottom = readStoredNumber(PORTRAIT_BOTTOM_KEY);
  let wasKeyboardOpen = false;
  let timers: number[] = [];
  let vvRafId: number | null = null;

  const clearTimers = () => {
    for (const id of timers) window.clearTimeout(id);
    timers = [];
  };

  const applySafeAreas = (nudgeScroll: boolean, keyboardOpen: boolean) => {
    if (!keyboardOpen) {
      if (window.scrollX !== 0 || window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
      if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
    }

    if (nudgeScroll && standalone && !keyboardOpen) {
      root.dataset.iosReflow = root.dataset.iosReflow === '1' ? '0' : '1';
      void root.offsetHeight;
    }

    const cs = window.getComputedStyle(probe);
    const liveTop = parseFloat(cs.paddingTop) || 0;
    const liveBottom = parseFloat(cs.paddingBottom) || 0;
    const isPortrait = window.innerHeight >= window.innerWidth;

    if (isPortrait) {
      if (liveTop > 0) {
        knownPortraitTop = liveTop;
        writeStoredNumber(PORTRAIT_TOP_KEY, liveTop);
        root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
      } else if (knownPortraitTop > 0) {
        root.style.setProperty(
          '--kigtts-safe-top',
          `max(env(safe-area-inset-top, 0px), ${knownPortraitTop}px)`,
        );
      } else {
        root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
      }

      if (keyboardOpen) {
        // Home indicator inset is hidden behind the software keyboard — reclaim vertical space
        root.style.setProperty('--kigtts-safe-bottom', '0px');
      } else if (liveBottom > 0) {
        knownPortraitBottom = liveBottom;
        writeStoredNumber(PORTRAIT_BOTTOM_KEY, liveBottom);
        root.style.setProperty('--kigtts-safe-bottom', 'env(safe-area-inset-bottom, 0px)');
      } else if (knownPortraitBottom > 0) {
        root.style.setProperty(
          '--kigtts-safe-bottom',
          `max(env(safe-area-inset-bottom, 0px), ${knownPortraitBottom}px)`,
        );
      } else {
        root.style.setProperty('--kigtts-safe-bottom', 'env(safe-area-inset-bottom, 0px)');
      }
    } else {
      root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
      root.style.setProperty(
        '--kigtts-safe-bottom',
        keyboardOpen ? '0px' : 'env(safe-area-inset-bottom, 0px)',
      );
    }
  };

  const revealFocusedInput = () => {
    const active = document.activeElement;
    if (!isEditableElement(active) || !(active instanceof HTMLElement)) return;
    // SubtitleCard fills the entire resized viewport automatically; avoid pushing outer scroll
    if (active.classList.contains('subtitle-editor-input')) return;
    try {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // ignore
    }
  };

  const syncViewport = (nudgeScroll: boolean) => {
    const vv = window.visualViewport;
    const layoutH = window.innerHeight;
    const vvH = vv ? Math.round(vv.height) : layoutH;
    const vvTop = vv ? vv.offsetTop : 0;
    const vvScale = vv ? vv.scale : 1;
    const heightDelta = layoutH - vvH;
    const editableFocused = isEditableElement(document.activeElement);
    const keyboardOpen =
      vvScale <= 1.05 && heightDelta > 90 && (editableFocused || heightDelta > 150);

    if (keyboardOpen) {
      const clampedTop = Math.max(0, Math.min(Math.max(0, layoutH - vvH), Math.round(vvTop)));
      const kbInset = Math.max(0, Math.round(layoutH - vvH - clampedTop));
      root.dataset.keyboardOpen = 'true';
      root.style.setProperty('--kigtts-vv-top', `${clampedTop}px`);
      root.style.setProperty('--kigtts-vv-height', `${vvH}px`);
      root.style.setProperty('--kigtts-keyboard-inset', `${kbInset}px`);
      applySafeAreas(false, true);
      if (!wasKeyboardOpen) {
        wasKeyboardOpen = true;
        requestAnimationFrame(revealFocusedInput);
      }
    } else {
      const justClosed = wasKeyboardOpen;
      wasKeyboardOpen = false;
      delete root.dataset.keyboardOpen;
      root.style.setProperty('--kigtts-vv-top', '0px');
      root.style.setProperty('--kigtts-vv-height', '100%');
      root.style.setProperty('--kigtts-keyboard-inset', '0px');
      applySafeAreas(nudgeScroll || justClosed, false);
    }
  };

  const scheduleVvRaf = () => {
    if (vvRafId !== null) return;
    vvRafId = requestAnimationFrame(() => {
      vvRafId = null;
      syncViewport(false);
    });
  };

  const scheduleSync = (nudgeScroll: boolean, triggerResize = false) => {
    clearTimers();
    syncViewport(nudgeScroll);
    timers.push(
      window.setTimeout(() => syncViewport(nudgeScroll), 60),
      window.setTimeout(() => {
        syncViewport(false);
        if (triggerResize) window.dispatchEvent(new Event('resize'));
      }, 220),
      window.setTimeout(() => syncViewport(false), 480),
    );
  };

  // --- Block iOS whole-page two-finger pinch zoom ---
  const preventGestureZoom = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };

  const preventMultiTouchStart = (e: TouchEvent) => {
    if (e.touches.length <= 1) return;
    // Allow Sketchpad canvas to receive 2-finger PointerEvents for canvas pan/zoom
    if (
      e.target instanceof Element &&
      e.target.closest('[data-allow-multitouch="true"]')
    ) {
      return;
    }
    if (e.cancelable) e.preventDefault();
  };

  const preventMultiTouchMove = (e: TouchEvent) => {
    const scale = (e as TouchEvent & { scale?: number }).scale;
    if (e.touches.length > 1 || (typeof scale === 'number' && scale !== 1)) {
      if (e.cancelable) e.preventDefault();
    }
  };

  const onOrientation = () => scheduleSync(true, true);
  const onResize = () => scheduleSync(false, false);
  const onPageShow = () => scheduleSync(true, false);
  const onVisibility = () => {
    if (!document.hidden) scheduleSync(false);
  };
  const onFocusIn = (e: FocusEvent) => {
    if (!isEditableElement(e.target as Element | null)) return;
    clearTimers();
    timers.push(
      window.setTimeout(() => {
        syncViewport(false);
        revealFocusedInput();
      }, 60),
      window.setTimeout(() => {
        syncViewport(false);
        revealFocusedInput();
      }, 220),
      window.setTimeout(() => {
        syncViewport(false);
        revealFocusedInput();
      }, 400),
    );
  };
  const onFocusOut = () => {
    clearTimers();
    timers.push(
      window.setTimeout(() => syncViewport(false), 80),
      window.setTimeout(() => syncViewport(false), 260),
      window.setTimeout(() => syncViewport(false), 460),
    );
  };

  scheduleSync(true);

  window.addEventListener('orientationchange', onOrientation);
  window.addEventListener('resize', onResize);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  window.screen?.orientation?.addEventListener?.('change', onOrientation);
  window.visualViewport?.addEventListener('resize', scheduleVvRaf);
  window.visualViewport?.addEventListener('scroll', scheduleVvRaf);

  document.addEventListener('gesturestart', preventGestureZoom, { passive: false });
  document.addEventListener('gesturechange', preventGestureZoom, { passive: false });
  document.addEventListener('gestureend', preventGestureZoom, { passive: false });
  document.addEventListener('touchstart', preventMultiTouchStart, { passive: false });
  document.addEventListener('touchmove', preventMultiTouchMove, { passive: false });

  return () => {
    clearTimers();
    if (vvRafId !== null) cancelAnimationFrame(vvRafId);
    window.removeEventListener('orientationchange', onOrientation);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    window.screen?.orientation?.removeEventListener?.('change', onOrientation);
    window.visualViewport?.removeEventListener('resize', scheduleVvRaf);
    window.visualViewport?.removeEventListener('scroll', scheduleVvRaf);
    document.removeEventListener('gesturestart', preventGestureZoom);
    document.removeEventListener('gesturechange', preventGestureZoom);
    document.removeEventListener('gestureend', preventGestureZoom);
    document.removeEventListener('touchstart', preventMultiTouchStart);
    document.removeEventListener('touchmove', preventMultiTouchMove);
    probe.remove();
  };
}
