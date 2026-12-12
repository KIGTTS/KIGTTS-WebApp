// Direct System Camera launcher adapted for Android & iOS (mirrors HomeCameraShortcut.kt).
// - Android Chrome/Edge: launches native standalone System Camera app directly via
//   `intent:#Intent;action=android.media.action.STILL_IMAGE_CAMERA;end` (equivalent to
//   Android `MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA`, NOT an in-app picker callback).
//   If a restricted Android WebView/browser ignores `intent://`, falls back cleanly to
//   `<input type="file" accept="image/*" capture="environment">`.
// - iOS / iPadOS Safari & Standalone PWA: Apple does not expose a public `camera://` scheme.
//   If the user configured an optional iOS Shortcut name, launches it directly via
//   `shortcuts://run-shortcut?name=...`; otherwise triggers Apple's native full-screen
//   System Camera directly via `<input type="file" accept="image/*" capture="environment">`
//   synchronously inside the user gesture.
// - Desktop: notifies caller so KIGTTS Camera can open seamlessly.

import { isIosDevice } from './iosViewportFix';

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export interface LaunchSystemCameraOptions {
  /** Hidden `<input type="file" accept="image/*" capture="environment">` ref for iOS / Android fallback */
  captureInput?: HTMLInputElement | null;
  /** Optional iOS Shortcuts name (e.g. "打开相机") to jump straight into Apple Camera.app */
  iosShortcutName?: string;
  /** Called on desktop or when system camera cannot be launched */
  onUnsupported?: () => void;
  /** Optional status notice */
  onNotice?: (message: string) => void;
}

/**
 * Directly opens the device's native System Camera inside a synchronous user gesture.
 * Returns `true` if a system camera handoff was initiated, `false` on desktop/unsupported.
 */
export function launchSystemCameraDirect(options: LaunchSystemCameraOptions): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    options.onUnsupported?.();
    return false;
  }

  // 1. Android: directly launch standalone System Camera app (`STILL_IMAGE_CAMERA`)
  if (isAndroidDevice()) {
    let leftPage = false;
    const onVis = () => {
      if (document.hidden) leftPage = true;
    };
    const onBlur = () => {
      leftPage = true;
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);

    const a = document.createElement('a');
    a.href = 'intent:#Intent;action=android.media.action.STILL_IMAGE_CAMERA;end';
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    try {
      a.click();
    } catch {
      // ignore
    }
    a.remove();

    window.setTimeout(() => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      if (!leftPage && !document.hidden) {
        // Fallback for restricted Android browsers that block non-browsable intent://
        if (options.captureInput) {
          try {
            options.captureInput.click();
            return;
          } catch {
            // ignore
          }
        }
        options.onNotice?.('当前浏览器限制直接唤起系统相机，已切换为 KIGTTS 相机');
        options.onUnsupported?.();
      }
    }, 550);
    return true;
  }

  // 2. iOS / iPadOS: optional Shortcuts direct handoff OR native full-screen System Camera capture
  if (isIosDevice()) {
    const shortcut = options.iosShortcutName?.trim();
    if (shortcut) {
      const a = document.createElement('a');
      a.href = `shortcuts://run-shortcut?name=${encodeURIComponent(shortcut)}`;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      try {
        a.click();
      } catch {
        // ignore
      }
      a.remove();
      return true;
    }

    if (options.captureInput) {
      try {
        options.captureInput.click();
        return true;
      } catch {
        // ignore
      }
    }
    options.onUnsupported?.();
    return false;
  }

  // 3. Desktop: no mobile system camera app
  options.onUnsupported?.();
  return false;
}
