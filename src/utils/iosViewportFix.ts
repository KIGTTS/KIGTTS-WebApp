// iOS Safari & Standalone PWA Viewport / Pinch-Zoom / Keyboard Avoidance Guard:
// 1. Prevents WebKit from getting `env(safe-area-inset-top)` stuck at 0px after rotating
//    landscape -> portrait (memorizes genuinely measured portrait insets per WebView).
// 2. Blocks whole-page two-finger pinch zoom (`gesture*` & multi-touch `touchmove`/`touchstart`)
//    while preserving intentional multi-touch inside opted-in surfaces (`[data-allow-multitouch]`,
//    such as Sketchpad canvas pinch-to-zoom).
// 3. Synchronizes `.app-shell` and `.modal-backdrop` with `window.visualViewport` (`--kigtts-vv-top`,
//    `--kigtts-vv-height`, `--kigtts-keyboard-inset`) and cancels WebKit's focus auto-scroll
//    so the top toolbar is never pushed above the status bar when the keyboard opens.
// 4. Dispatches `kigtts:keyboard-closed` when the soft keyboard dismisses (iOS & Android)
//    so editors (such as SubtitleCard) can cleanly exit editing mode.

const PORTRAIT_TOP_KEY = 'kigtts_ios_portrait_safe_top_v4';
const PORTRAIT_BOTTOM_KEY = 'kigtts_ios_portrait_safe_bottom_v4';
const LEGACY_DEFAULT_BAR_KEY = 'kigtts_ios_legacy_default_bar_v4';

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

function readStoredFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeStoredFlag(key: string, val: boolean): void {
  try {
    if (val) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function dispatchKeyboardClosed(): void {
  window.dispatchEvent(new CustomEvent('kigtts:keyboard-closed'));
}

export function installIosViewportFix(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const root = document.documentElement;
  const ios = isIosDevice();
  const standalone = isIosStandalone();

  if (ios) root.dataset.ios = 'true';
  if (standalone) root.dataset.iosStandalone = 'true';

  // Ensure CSS variables always have valid initial values across all platforms
  const initialFullH = standalone ? '100vh' : '100%';
  root.style.setProperty('--kigtts-vv-top', '0px');
  root.style.setProperty('--kigtts-full-height', initialFullH);
  root.style.setProperty('--kigtts-vv-height', initialFullH);
  root.style.setProperty('--kigtts-keyboard-inset', '0px');

  const isTouchCapable = ios || isAndroidDevice() || (navigator.maxTouchPoints ?? 0) > 1;

  // Non-iOS mobile (Android): track keyboard open/close for both `interactive-widget=resizes-content`
  // (which shrinks `window.innerHeight`) and fallback visualViewport-only WebViews.
  if (!ios) {
    if (!isTouchCapable) return () => {};
    let rafId: number | null = null;
    let maxHeightForOrientation = window.innerHeight;
    let lastPortrait = window.innerHeight >= window.innerWidth;
    let androidKbOpen = false;

    const syncAndroidKb = () => {
      rafId = null;
      const portrait = window.innerHeight >= window.innerWidth;
      if (portrait !== lastPortrait) {
        lastPortrait = portrait;
        maxHeightForOrientation = window.innerHeight;
        androidKbOpen = false;
        delete root.dataset.keyboardOpen;
        root.style.setProperty('--kigtts-vv-top', '0px');
        root.style.setProperty('--kigtts-vv-height', '100%');
        root.style.setProperty('--kigtts-keyboard-inset', '0px');
        return;
      }

      const layoutH = window.innerHeight;
      if (layoutH > maxHeightForOrientation) maxHeightForOrientation = layoutH;

      const vv = window.visualViewport;
      const vvH = vv ? Math.round(vv.height) : layoutH;
      const vvDelta = layoutH - vvH;
      const layoutDelta = maxHeightForOrientation - layoutH;
      const editableFocused = isEditableElement(document.activeElement);

      const vvKbOpen = Boolean(vv && vv.scale <= 1.05 && vvDelta > 100 && editableFocused);
      const layoutKbOpen = layoutDelta > 120 && (editableFocused || androidKbOpen);
      const kbOpen = vvKbOpen || layoutKbOpen;

      if (vvKbOpen && vv) {
        const vvTop = Math.max(0, Math.min(layoutH - vvH, Math.round(vv.offsetTop)));
        root.style.setProperty('--kigtts-vv-top', `${vvTop}px`);
        root.style.setProperty('--kigtts-vv-height', `${vvH}px`);
        root.style.setProperty('--kigtts-keyboard-inset', `${Math.max(0, layoutH - vvH - vvTop)}px`);
      } else {
        root.style.setProperty('--kigtts-vv-top', '0px');
        root.style.setProperty('--kigtts-vv-height', '100%');
        root.style.setProperty('--kigtts-keyboard-inset', '0px');
      }

      if (kbOpen) {
        root.dataset.keyboardOpen = 'true';
        androidKbOpen = true;
      } else {
        const wasOpen = androidKbOpen;
        androidKbOpen = false;
        delete root.dataset.keyboardOpen;
        if (wasOpen) {
          dispatchKeyboardClosed();
        }
      }
    };

    const schedule = () => {
      if (rafId === null) rafId = requestAnimationFrame(syncAndroidKb);
    };
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', schedule);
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

  // Hidden 100vh probe to detect iOS standalone `black-translucent` bottom chin-gap shortfall
  const vhProbe = document.createElement('div');
  vhProbe.setAttribute('aria-hidden', 'true');
  vhProbe.style.cssText = [
    'position:fixed',
    'top:0',
    'left:0',
    'width:0',
    'height:100vh',
    'visibility:hidden',
    'pointer-events:none',
  ].join(';');
  document.body.appendChild(vhProbe);

  let knownPortraitTop = readStoredNumber(PORTRAIT_TOP_KEY);
  let knownPortraitBottom = readStoredNumber(PORTRAIT_BOTTOM_KEY);
  let legacyDefaultBar = readStoredFlag(LEGACY_DEFAULT_BAR_KEY);
  let hasRotated = false;
  let lastOrientationAt = 0;
  const mountedAt = performance.now();
  let wasKeyboardOpen = false;
  let timers: number[] = [];
  let focusSettleInterval: number | null = null;
  let vvRafId: number | null = null;

  const clearTimers = () => {
    for (const id of timers) window.clearTimeout(id);
    timers = [];
  };

  const clearFocusSettle = () => {
    if (focusSettleInterval !== null) {
      window.clearInterval(focusSettleInterval);
      focusSettleInterval = null;
    }
  };

  const resetRootScroll = () => {
    window.scrollTo(0, 0);
    if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
    if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
  };

  const applySafeAreas = (nudgeScroll: boolean, keyboardOpen: boolean): string => {
    if (!keyboardOpen) {
      resetRootScroll();
    }

    if (nudgeScroll && standalone && !keyboardOpen) {
      root.dataset.iosReflow = root.dataset.iosReflow === '1' ? '0' : '1';
      void root.offsetHeight;
    }

    const cs = window.getComputedStyle(probe);
    const liveTop = parseFloat(cs.paddingTop) || 0;
    const liveBottom = parseFloat(cs.paddingBottom) || 0;
    const isPortrait = window.innerHeight >= window.innerWidth;
    let fullHeightCss = '100%';

    if (isPortrait) {
      const steady = !hasRotated || performance.now() - lastOrientationAt > 650;
      // In iOS standalone PWA:
      // NOTE: Under `apple-mobile-web-app-status-bar-style="black-translucent"` + `viewport-fit=cover`,
      // WebKit notoriously reports `window.innerHeight < screen.height` by ~59px EVEN WHEN the WebView
      // starts physically at y=0 behind the Dynamic Island and reports `env(safe-area-inset-top) = 59px`.
      // Therefore NEVER discard a live `env(safe-area-inset-top) > 0` based on `screen.height - innerHeight`!
      // Instead, distinguish translucent PWAs (`liveTop > 0` at cold steady portrait) from legacy `default`
      // Home Screen bookmarks (`liveTop === 0` at cold steady portrait) via steady-state observation.
      if (standalone) {
        if (liveTop > 0) {
          if (legacyDefaultBar && hasRotated) {
            // Legacy `default`-bar bookmark exhibiting WebKit's post-rotation ghost inset spike
            root.style.setProperty('--kigtts-safe-top', '0px');
          } else {
            if (legacyDefaultBar) {
              legacyDefaultBar = false;
              writeStoredFlag(LEGACY_DEFAULT_BAR_KEY, false);
            }
            if (steady) {
              knownPortraitTop = liveTop;
              writeStoredNumber(PORTRAIT_TOP_KEY, liveTop);
            }
            root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
          }
        } else if (knownPortraitTop > 0) {
          // Confirmed translucent WebView whose `env(safe-area-inset-top)` glitched to 0 after rotation
          root.style.setProperty(
            '--kigtts-safe-top',
            `max(env(safe-area-inset-top, 0px), ${knownPortraitTop}px)`,
          );
        } else {
          if (!hasRotated && !keyboardOpen && performance.now() - mountedAt >= 750) {
            legacyDefaultBar = true;
            writeStoredFlag(LEGACY_DEFAULT_BAR_KEY, true);
          }
          root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
        }

        // Fix iOS standalone `black-translucent` bottom "chin gap":
        // `height: 100%` / `window.innerHeight` falls short of physical screen height by `~safe-top` (59px).
        // Stretch `--kigtts-full-height` to `100vh` (or exact `portraitScreenH` if WebKit also truncated `100vh`).
        const isTranslucentBar = (liveTop > 0 && !(legacyDefaultBar && hasRotated)) || knownPortraitTop > 0;
        if (isTranslucentBar) {
          const portraitScreenH = Math.max(window.screen.width, window.screen.height);
          const vhH = Math.round(vhProbe.getBoundingClientRect().height) || 0;
          if (vhH >= portraitScreenH - 4) {
            fullHeightCss = '100vh';
          } else if (Math.max(window.innerHeight, vhH) < portraitScreenH - 12) {
            fullHeightCss = `${portraitScreenH}px`;
          } else {
            fullHeightCss = '100vh';
          }
        }
      } else {
        root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
      }

      if (keyboardOpen) {
        // Home indicator inset is hidden behind the software keyboard — reclaim vertical space
        root.style.setProperty('--kigtts-safe-bottom', '0px');
      } else if (liveBottom > 0) {
        if (steady) {
          knownPortraitBottom = liveBottom;
          writeStoredNumber(PORTRAIT_BOTTOM_KEY, liveBottom);
        }
        root.style.setProperty('--kigtts-safe-bottom', 'env(safe-area-inset-bottom, 0px)');
      } else if (standalone && knownPortraitBottom > 0) {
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

    root.style.setProperty('--kigtts-full-height', fullHeightCss);
    return fullHeightCss;
  };

  const revealFocusedInput = () => {
    const active = document.activeElement;
    if (!isEditableElement(active) || !(active instanceof HTMLElement)) return;
    // SubtitleCard fills the entire resized viewport automatically; avoid triggering Safari focus pan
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
    const vvScale = vv ? vv.scale : 1;
    const heightDelta = layoutH - vvH;
    const editableFocused = isEditableElement(document.activeElement);
    const keyboardOpen =
      vvScale <= 1.05 && heightDelta > 90 && (editableFocused || heightDelta > 150);

    if (keyboardOpen) {
      // Always cancel WebKit's unwanted document/visual-viewport focus pan first so fixed top bars
      // never get pushed 30-45px above the top edge of the standalone WebView.
      const preTop = vv ? vv.offsetTop : 0;
      if (preTop !== 0 || window.scrollY !== 0 || window.scrollX !== 0) {
        resetRootScroll();
      }
      // Re-read residual offsetTop AFTER scrollTo(0, 0); if WebKit still holds a non-zero offset,
      // shift `.app-shell` & `.modal-backdrop` downward by that exact residual so top stays flush at y=0.
      const residualTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const clampedTop = Math.max(0, Math.min(Math.max(0, layoutH - vvH), residualTop));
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
      const fullHeightCss = applySafeAreas(nudgeScroll || justClosed, false);
      root.style.setProperty('--kigtts-vv-top', '0px');
      root.style.setProperty('--kigtts-vv-height', fullHeightCss);
      root.style.setProperty('--kigtts-keyboard-inset', '0px');
      if (justClosed) {
        dispatchKeyboardClosed();
      }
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
      window.setTimeout(() => syncViewport(false), 820),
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

  const onOrientation = () => {
    hasRotated = true;
    lastOrientationAt = performance.now();
    clearFocusSettle();
    scheduleSync(true, true);
  };
  const onResize = () => scheduleSync(false, false);
  const onPageShow = () => scheduleSync(true, false);
  const onVisibility = () => {
    if (!document.hidden) scheduleSync(false);
  };

  const onFocusIn = (e: FocusEvent) => {
    if (!isEditableElement(e.target as Element | null)) return;
    clearTimers();
    clearFocusSettle();
    // WebKit often applies its focus auto-scroll pan 350-700ms after focusin without firing
    // visualViewport.scroll. Sample briefly for 960ms so we cancel any delayed drift cleanly.
    const startedAt = performance.now();
    syncViewport(false);
    focusSettleInterval = window.setInterval(() => {
      syncViewport(false);
      revealFocusedInput();
      if (performance.now() - startedAt >= 960) {
        clearFocusSettle();
      }
    }, 80);
  };

  const onFocusOut = () => {
    clearTimers();
    clearFocusSettle();
    timers.push(
      window.setTimeout(() => syncViewport(false), 80),
      window.setTimeout(() => syncViewport(false), 260),
      window.setTimeout(() => syncViewport(false), 480),
      window.setTimeout(() => syncViewport(false), 820),
    );
  };

  scheduleSync(true);

  window.addEventListener('orientationchange', onOrientation);
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', scheduleVvRaf, { passive: true });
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
    clearFocusSettle();
    if (vvRafId !== null) cancelAnimationFrame(vvRafId);
    window.removeEventListener('orientationchange', onOrientation);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', scheduleVvRaf);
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
    vhProbe.remove();
  };
}
