// System Camera launcher adapted for iOS & Android mobile web sandboxes.
//
// Honest platform sandbox reality:
// - iOS / iPadOS (Safari & Standalone PWA):
//   Apple provides NO public `camera://` URL scheme to launch standalone `Camera.app` directly.
//   1) If the user configures an optional 1-step Apple Shortcut (e.g. "打开相机" -> "打开 App：相机"),
//      `window.location.href = "shortcuts://run-shortcut?name=..."` jumps DIRECTLY to Apple's standalone Camera.app!
//   2) Otherwise, triggers a visually-hidden (NOT `display: none`, which iOS WebKit silently ignores!)
//      `<input type="file" accept="image/*" capture="environment">` synchronously inside the `click` gesture.
// - Android (Chrome / Edge / Firefox):
//   Modern Chromium/Android browsers hardcode `CATEGORY_BROWSABLE` on all `intent://` URIs, while OEM
//   System Camera apps omit `BROWSABLE` on `STILL_IMAGE_CAMERA`. Therefore pure web pages cannot launch
//   the standalone Camera app directly (only native Android APKs can). Triggering the visually-hidden
//   `<input type="file" accept="image/*" capture="environment">` synchronously opens the system capture camera
//   without a 550ms dead delay.
// - Desktop: falls back cleanly to KIGTTS Camera.

import { isIosDevice } from './iosViewportFix';
import { translateUi } from '../i18n/i18n';

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export interface LaunchSystemCameraOptions {
  /** Visually-hidden (NOT display:none) `<input type="file" accept="image/*" capture="environment">` ref */
  captureInput?: HTMLInputElement | null;
  /** Optional iOS Shortcuts name (e.g. "打开相机") to jump directly into standalone Apple Camera.app */
  iosShortcutName?: string;
  /** Called on desktop or when system camera cannot be launched */
  onUnsupported?: () => void;
  /** Optional status notice */
  onNotice?: (message: string) => void;
}

/**
 * Triggers the best possible native System Camera launch synchronously inside a `click` gesture.
 * Returns `true` if a system camera handoff was initiated, `false` on desktop/unsupported.
 */
export function launchSystemCameraDirect(options: LaunchSystemCameraOptions): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    options.onUnsupported?.();
    return false;
  }

  // 1. iOS / iPadOS: Direct Apple Shortcuts jump -> standalone Camera.app, else synchronous capture input
  if (isIosDevice()) {
    const shortcut = options.iosShortcutName?.trim();
    if (shortcut) {
      // `window.location.href` works reliably inside both Safari and Home-Screen Standalone PWA
      window.location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(shortcut)}`;
      return true;
    }

    if (options.captureInput) {
      try {
        options.captureInput.value = '';
        options.captureInput.click();
        return true;
      } catch {
        // ignore
      }
    }
    options.onUnsupported?.();
    return false;
  }

  // 2. Android: Chromium enforces CATEGORY_BROWSABLE on intent://, so trigger capture synchronously
  if (isAndroidDevice()) {
    if (options.captureInput) {
      try {
        options.captureInput.value = '';
        options.captureInput.click();
        return true;
      } catch {
        // ignore
      }
    }
    options.onNotice?.(
      translateUi('camera.system_web_unsupported', undefined, '当前浏览器不支持唤起系统拍摄，已打开 KIGTTS 相机'),
    );
    options.onUnsupported?.();
    return false;
  }

  // 3. Desktop: no mobile system camera app
  options.onUnsupported?.();
  return false;
}
