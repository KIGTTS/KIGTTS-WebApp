// Cross-platform tactile haptic feedback:
// - Android / Chrome / Edge: Web Vibration API (`navigator.vibrate`).
// - iOS 17.4+ / 18 / 26 / 27 Safari & Standalone PWA:
//   Modern WebKit restricts programmatic `label.click()` from triggering Taptic Engine haptics.
//   Following the proven `ios-haptics` pattern, we attach a transparent `<label>` wrapping a
//   `visibility: hidden` native `<input type="checkbox" switch>` directly inside interactive
//   buttons/controls so each real finger tap natively triggers Apple's Taptic Engine while
//   bubbling cleanly (once) to React `onClick` handlers without blocking scroll gestures.

import { isIosDevice } from './iosViewportFix';

const PROXY_INPUT_ID = 'kigtts-ios-haptic-switch';
const TRIGGER_ATTR = 'data-kigtts-haptic-trigger';
const TRIGGER_SELECTOR = [
  'button:not(:disabled):not([data-no-haptic="true"])',
  '[role="switch"]:not([aria-disabled="true"]):not([data-no-haptic="true"])',
  '[role="radio"]:not([aria-disabled="true"]):not([data-no-haptic="true"])',
  '[role="tab"]:not([aria-disabled="true"]):not([data-no-haptic="true"])',
  '[data-haptic-tap="true"]:not([data-no-haptic="true"])',
].join(', ');

let iosLabelEl: HTMLLabelElement | null = null;
let lastHapticAt = 0;
let isDispatchingProxy = false;

export function isEditableActiveElement(el: Element | null): boolean {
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

function attachTriggerToElement(el: HTMLElement): void {
  if (el.querySelector(`:scope > [${TRIGGER_ATTR}]`)) return;
  if (el.closest(`label, .subtitle-body-wrap, [data-kigtts-haptic-proxy="true"], [${TRIGGER_ATTR}]`)) {
    return;
  }
  // Never nest interactive controls or overwrite file-input / nested-button containers
  if (el.querySelector('input, select, textarea, label, button, [role="switch"]')) return;

  const cs = window.getComputedStyle(el);
  if (cs.position === 'static') {
    el.style.position = 'relative';
    el.dataset.kigttsHapticPos = '1';
  }

  const labelEl = document.createElement('label');
  labelEl.setAttribute(TRIGGER_ATTR, 'true');
  labelEl.setAttribute('aria-hidden', 'true');
  labelEl.style.cssText = [
    'position:absolute',
    'inset:0',
    'z-index:2',
    'border-radius:inherit',
    'touch-action:inherit',
    'cursor:inherit',
    '-webkit-tap-highlight-color:transparent',
    'pointer-events:auto',
  ].join(';');

  const switchEl = document.createElement('input');
  switchEl.type = 'checkbox';
  switchEl.setAttribute('switch', '');
  switchEl.tabIndex = -1;
  switchEl.setAttribute('aria-hidden', 'true');
  // Keep switch out of direct hit-testing so scroll gestures starting on the button still scroll
  switchEl.style.cssText =
    'position:absolute;width:1px;height:1px;margin:0;visibility:hidden;pointer-events:none;';

  // The label re-dispatches its click to the switch; stop propagation so the button's onClick runs once
  switchEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
  });

  labelEl.appendChild(switchEl);
  el.appendChild(labelEl);
}

function removeAllIosHapticTriggers(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll(`[${TRIGGER_ATTR}]`).forEach((node) => {
    const parent = node.parentElement;
    node.remove();
    if (parent && parent.dataset.kigttsHapticPos === '1') {
      parent.style.position = '';
      delete parent.dataset.kigttsHapticPos;
    }
  });
}

/**
 * Installs real-tap Taptic Engine overlays across interactive buttons on iOS 17.4–27.
 * Zero-cost no-op on non-iOS platforms (Android uses `navigator.vibrate`).
 */
export function installIosHapticTriggers(enabled: boolean): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !isIosDevice()) {
    return () => {};
  }
  if (!enabled) {
    removeAllIosHapticTriggers();
    return () => {};
  }

  let scanRaf: number | null = null;
  const scan = () => {
    scanRaf = null;
    if (!document.body) return;
    const nodes = document.body.querySelectorAll<HTMLElement>(TRIGGER_SELECTOR);
    nodes.forEach((el) => attachTriggerToElement(el));
  };

  const scheduleScan = () => {
    if (scanRaf === null) {
      scanRaf = requestAnimationFrame(scan);
    }
  };

  scan();

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        for (let i = 0; i < m.addedNodes.length; i++) {
          const n = m.addedNodes[i];
          if (
            n instanceof Element &&
            !n.hasAttribute(TRIGGER_ATTR) &&
            !n.hasAttribute('data-m3-ripple')
          ) {
            scheduleScan();
            return;
          }
        }
      } else if (m.type === 'attributes') {
        scheduleScan();
        return;
      }
    }
  });

  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'data-no-haptic', 'data-haptic-tap'],
    });
  }

  return () => {
    if (scanRaf !== null) cancelAnimationFrame(scanRaf);
    observer.disconnect();
    removeAllIosHapticTriggers();
  };
}

function ensureIosHapticProxy(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (iosLabelEl && document.body.contains(iosLabelEl)) return iosLabelEl;

  const wrap = document.createElement('div');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-kigtts-haptic-proxy', 'true');
  wrap.style.cssText =
    'position:fixed;top:-200px;left:-200px;width:48px;height:32px;opacity:0;overflow:hidden;';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = PROXY_INPUT_ID;
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.style.cssText = 'position:absolute;width:1px;height:1px;margin:0;visibility:hidden;';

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

function pulseIosSwitch(): void {
  // Never click the hidden switch proxy while a text input/textarea is focused:
  // on iOS Safari / Standalone PWA, activating a switch blurs the active input and dismisses the keyboard.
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
  return (
    target instanceof Element &&
    Boolean(target.closest(`[data-kigtts-haptic-proxy="true"], [${TRIGGER_ATTR}]`))
  );
}

export function triggerHapticFeedback(pattern: number | number[] = 12): void {
  const now = performance.now();
  // Coalesce duplicate haptic calls from nested handlers within the same gesture
  if (now - lastHapticAt < 32) return;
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
