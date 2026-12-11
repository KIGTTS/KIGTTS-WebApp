// iOS Safari & Standalone PWA Viewport / Safe-Area Reflow Guard:
// 1. Prevents WebKit from getting `env(safe-area-inset-top)` stuck at 0px after rotating
//    landscape -> portrait (memorizes portrait inset & applies fallback via CSS vars).
// 2. Resets unintended root document scroll offset on rotation so content never slides
//    underneath the status bar / Dynamic Island.
// 3. Tags `html[data-ios]` & `html[data-ios-standalone]` for targeted status-bar shield styling.

const PORTRAIT_TOP_KEY = 'kigtts_ios_portrait_safe_top';
const PORTRAIT_BOTTOM_KEY = 'kigtts_ios_portrait_safe_bottom';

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

/** Heuristic minimum portrait top safe area for notched / Dynamic Island iPhones in standalone mode */
function fallbackNotchedIphoneTop(): number {
  if (!isIosStandalone()) return 0;
  const shortSide = Math.min(window.screen.width || 0, window.screen.height || 0);
  const longSide = Math.max(window.screen.width || 0, window.screen.height || 0);
  // iPhone X / 12 / 13 / 14 / 15 / 16 / 17 all have longSide >= 812 and shortSide <= 440
  if (shortSide >= 360 && shortSide <= 460 && longSide >= 812) {
    return longSide >= 852 ? 54 : 47;
  }
  return 0;
}

export function installIosViewportFix(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const root = document.documentElement;
  const ios = isIosDevice();
  const standalone = isIosStandalone();

  if (ios) root.dataset.ios = 'true';
  if (standalone) root.dataset.iosStandalone = 'true';

  if (!ios) return () => {};

  // Hidden safe-area measurement probe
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
  let timers: number[] = [];

  const clearTimers = () => {
    for (const id of timers) window.clearTimeout(id);
    timers = [];
  };

  const syncSafeAreas = (nudgeScroll: boolean) => {
    // Always keep root document scroll locked at (0, 0) so content never shifts under status bar
    if (window.scrollX !== 0 || window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
    if (document.body.scrollTop !== 0) document.body.scrollTop = 0;

    if (nudgeScroll && standalone) {
      // Micro-reflow wakes WebKit compositor after cold start or orientation flip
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
      } else {
        const safeTopFallback = knownPortraitTop || fallbackNotchedIphoneTop();
        if (safeTopFallback > 0) {
          root.style.setProperty(
            '--kigtts-safe-top',
            `max(env(safe-area-inset-top, 0px), ${safeTopFallback}px)`,
          );
        } else {
          root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
        }
      }

      if (liveBottom > 0) {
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
      // Landscape: top bar inset is 0; horizontal notches use env(safe-area-inset-left/right)
      root.style.setProperty('--kigtts-safe-top', 'env(safe-area-inset-top, 0px)');
      root.style.setProperty('--kigtts-safe-bottom', 'env(safe-area-inset-bottom, 0px)');
    }
  };

  const scheduleSync = (nudgeScroll: boolean, triggerResize = false) => {
    clearTimers();
    syncSafeAreas(nudgeScroll);
    timers.push(
      window.setTimeout(() => syncSafeAreas(nudgeScroll), 60),
      window.setTimeout(() => {
        syncSafeAreas(false);
        if (triggerResize) window.dispatchEvent(new Event('resize'));
      }, 220),
      window.setTimeout(() => syncSafeAreas(false), 480),
    );
  };

  const onOrientation = () => scheduleSync(true, true);
  const onResize = () => scheduleSync(false, false);
  const onPageShow = () => scheduleSync(true, false);
  const onVisibility = () => {
    if (!document.hidden) scheduleSync(false);
  };

  scheduleSync(true);

  window.addEventListener('orientationchange', onOrientation);
  window.addEventListener('resize', onResize);
  window.addEventListener('pageshow', onPageShow);
  document.addEventListener('visibilitychange', onVisibility);
  window.screen?.orientation?.addEventListener?.('change', onOrientation);
  window.visualViewport?.addEventListener('resize', onResize);

  return () => {
    clearTimers();
    window.removeEventListener('orientationchange', onOrientation);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', onVisibility);
    window.screen?.orientation?.removeEventListener?.('change', onOrientation);
    window.visualViewport?.removeEventListener('resize', onResize);
    probe.remove();
  };
}
