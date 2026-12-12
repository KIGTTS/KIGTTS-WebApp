// Cross-platform tactile haptic feedback:
// - Android / Chrome: Web Vibration API (`navigator.vibrate`).
// - iOS 17.4+ / 18 / 26 Safari & Standalone PWA: toggles a hidden native HTML `<input type="checkbox" switch>`
//   via its associated `<label>.click()` inside the active user gesture, triggering Apple's real Taptic Engine.

import { isIosDevice } from './iosViewportFix';

const PROXY_INPUT_ID = 'kigtts-ios-haptic-switch';
let iosLabelEl: HTMLLabelElement | null = null;
let lastHapticAt = 0;
let isDispatchingProxy = false;

function ensureIosHapticProxy(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (iosLabelEl && document.body.contains(iosLabelEl)) return iosLabelEl;

  const wrap = document.createElement('div');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-kigtts-haptic-proxy', 'true');
  // Keep the switch in WebKit's render tree (NOT display:none) so RenderThemeIOS mounts
  // the native switch control and fires Taptic Engine haptics when the label is clicked.
  wrap.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.001;pointer-events:none;overflow:hidden;z-index:-1;';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = PROXY_INPUT_ID;
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');

  const label = document.createElement('label');
  label.htmlFor = PROXY_INPUT_ID;
  label.setAttribute('aria-hidden', 'true');
  label.setAttribute('data-kigtts-haptic-proxy', 'true');

  wrap.appendChild(input);
  wrap.appendChild(label);
  document.body.appendChild(wrap);
  iosLabelEl = label;
  return label;
}

function isEditableActiveElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
  if (el.tagName === 'INPUT') {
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
  return false;
}

function pulseIosSwitch(): void {
  // Never click the hidden switch proxy while a text input/textarea is focused:
  // on iOS Safari / Standalone PWA, activating `<label for="...switch">` blurs the
  // active input and immediately dismisses/cancels the soft keyboard.
  if (typeof document !== 'undefined' && isEditableActiveElement(document.activeElement)) {
    return;
  }
  const label = ensureIosHapticProxy();
  if (!label || isDispatchingProxy) return;
  isDispatchingProxy = true;
  try {
    label.click();
  } catch {
    // ignore
  } finally {
    isDispatchingProxy = false;
  }
}

export function isHapticProxyEvent(target: EventTarget | null): boolean {
  if (isDispatchingProxy) return true;
  return target instanceof Element && Boolean(target.closest('[data-kigtts-haptic-proxy="true"]'));
}

export function triggerHapticFeedback(pattern: number | number[] = 12): void {
  const now = performance.now();
  // Coalesce duplicate haptic calls from nested handlers within the same click gesture
  if (now - lastHapticAt < 40) return;
  lastHapticAt = now;

  if (isIosDevice()) {
    pulseIosSwitch();
    if (Array.isArray(pattern) && pattern.length >= 3) {
      window.setTimeout(() => pulseIosSwitch(), 75);
    }
    return;
  }

  try {
    navigator.vibrate?.(pattern);
  } catch {
    // ignore
  }
}
