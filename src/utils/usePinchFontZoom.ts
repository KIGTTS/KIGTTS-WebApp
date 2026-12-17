import { useEffect, useRef } from 'react';

interface PinchFontZoomOptions {
  enabled: boolean;
  value: number;
  /** Optional actually rendered value (e.g. after auto-fit capping) to eliminate inward-pinch dead zone. */
  effectiveValue?: number;
  min: number;
  max: number;
  /** Decimal precision for rounding live updates (default 1 decimal place). */
  decimals?: number;
  onChange: (next: number) => void;
  onPinchStart?: () => void;
  onPinchEnd?: () => void;
}

/**
 * Native KIGTTS 1.0.2 `SubtitleZoom.kt` web port:
 * - Two-finger touch pinch (`touchstart`/`touchmove`/`touchend`) scales font size multiplicatively.
 * - Trackpad / Ctrl+Wheel pinch (`wheel` with `ctrlKey`) scales smoothly on desktop & iPad trackpads.
 * - Suppresses trailing accidental taps/clicks for 420ms after lifting fingers so pinching never
 *   accidentally enters edit mode or copies a transcript line.
 */
export function usePinchFontZoom<T extends HTMLElement>({
  enabled,
  value,
  effectiveValue,
  min,
  max,
  decimals = 1,
  onChange,
  onPinchStart,
  onPinchEnd,
}: PinchFontZoomOptions) {
  const targetRef = useRef<T | null>(null);
  const isPinchingRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const valueRef = useRef(value);
  // Never let an asynchronous React re-render clobber the live pinch value mid-gesture
  if (!isPinchingRef.current) {
    valueRef.current = value;
  }
  const effectiveValueRef = useRef(effectiveValue ?? value);
  effectiveValueRef.current = effectiveValue ?? value;
  const minRef = useRef(min);
  minRef.current = min;
  const maxRef = useRef(max);
  maxRef.current = max;
  const decimalsRef = useRef(decimals);
  decimalsRef.current = decimals;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onPinchStartRef = useRef(onPinchStart);
  onPinchStartRef.current = onPinchStart;
  const onPinchEndRef = useRef(onPinchEnd);
  onPinchEndRef.current = onPinchEnd;

  useEffect(() => {
    const el = targetRef.current;
    if (!el) return;

    let startDist = 0;
    let startVal = valueRef.current;
    let effectiveStartVal = effectiveValueRef.current;
    let inwardAnchored = false;
    let zoomed = false;
    let pendingVal: number | null = null;
    let emitRaf: number | null = null;

    const flushPendingChange = () => {
      emitRaf = null;
      if (pendingVal !== null) {
        const next = pendingVal;
        pendingVal = null;
        onChangeRef.current(next);
      }
    };

    const scheduleChange = (next: number) => {
      pendingVal = next;
      if (emitRaf === null) {
        emitRaf = requestAnimationFrame(flushPendingChange);
      }
    };

    const roundAndClamp = (raw: number): number => {
      const clamped = Math.max(minRef.current, Math.min(maxRef.current, raw));
      const factor = Math.pow(10, decimalsRef.current);
      return Math.round(clamped * factor) / factor;
    };

    const touchDistance = (t0: Touch, t1: Touch): number =>
      Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const clearAccidentalSelection = () => {
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
        if (
          active.selectionStart !== null &&
          active.selectionEnd !== null &&
          active.selectionStart !== active.selectionEnd
        ) {
          try {
            active.setSelectionRange(active.selectionEnd, active.selectionEnd);
          } catch {
            // ignore
          }
        }
        return;
      }
      window.getSelection()?.removeAllRanges();
    };

    const beginPinch = (t0: Touch, t1: Touch) => {
      const d = touchDistance(t0, t1);
      startDist = Math.max(12, d);
      startVal = valueRef.current;
      effectiveStartVal = Math.max(minRef.current, Math.min(startVal, effectiveValueRef.current));
      inwardAnchored = false;
      zoomed = false;
      isPinchingRef.current = true;
      document.documentElement.dataset.kigttsPinching = 'true';
      window.dispatchEvent(new CustomEvent('kigtts:pinch-start'));
      clearAccidentalSelection();
      onPinchStartRef.current?.();
    };

    const finishPinchAllLifted = () => {
      if (emitRaf !== null) {
        cancelAnimationFrame(emitRaf);
        flushPendingChange();
      }
      isPinchingRef.current = false;
      delete document.documentElement.dataset.kigttsPinching;
      suppressClickUntilRef.current = performance.now() + 420;
      if (zoomed) {
        onPinchEndRef.current?.();
      }
      zoomed = false;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!enabledRef.current) return;
      if (e.touches.length >= 2) {
        beginPinch(e.touches[0], e.touches[1]);
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!enabledRef.current) return;
      if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        const d = touchDistance(e.touches[0], e.touches[1]);
        if (!isPinchingRef.current) {
          beginPinch(e.touches[0], e.touches[1]);
          return;
        }
        if (startDist >= 12 && d >= 8) {
          let ratio = d / startDist;
          // If rendered text was auto-fit capped below preferred size, anchor inward pinch
          // to the actually displayed size so shrinking responds immediately with zero dead-zone.
          if (ratio < 0.97 && !inwardAnchored && startVal > effectiveStartVal + 0.5) {
            startVal = effectiveStartVal;
            startDist = Math.max(12, d);
            inwardAnchored = true;
            ratio = 1;
          }
          if (Number.isFinite(ratio) && ratio > 0) {
            const next = roundAndClamp(startVal * ratio);
            if (Math.abs(next - valueRef.current) >= 0.05) {
              zoomed = true;
              valueRef.current = next;
              scheduleChange(next);
            }
          }
        }
      } else if (isPinchingRef.current && e.cancelable) {
        // Keep preventing scroll/selection until the remaining finger lifts after a pinch
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const endPinch = (e: TouchEvent) => {
      if (!isPinchingRef.current) return;
      if (e.touches.length >= 2) {
        // Still two fingers down (e.g. lifted a 3rd finger): re-anchor smoothly
        startDist = Math.max(12, touchDistance(e.touches[0], e.touches[1]));
        startVal = valueRef.current;
        effectiveStartVal = Math.max(minRef.current, Math.min(startVal, effectiveValueRef.current));
        inwardAnchored = false;
        return;
      }
      if (e.touches.length === 0) {
        finishPinchAllLifted();
      } else {
        // 1 finger still remaining after a 2-finger pinch: block accidental tap on lift
        suppressClickUntilRef.current = performance.now() + 420;
      }
    };

    const onGesture = (e: Event) => {
      if (!enabledRef.current) return;
      if (e.cancelable) e.preventDefault();
    };

    const onWheel = (e: WheelEvent) => {
      if (!enabledRef.current || !e.ctrlKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.008);
      if (!Number.isFinite(factor) || factor <= 0) return;
      const base =
        factor < 1 && valueRef.current > effectiveValueRef.current + 0.5
          ? effectiveValueRef.current
          : valueRef.current;
      const next = roundAndClamp(base * factor);
      if (Math.abs(next - valueRef.current) >= 0.05) {
        valueRef.current = next;
        onChangeRef.current(next);
      }
    };

    // Capture-phase touch interception ensures 2-finger pinch works reliably even while
    // a child <textarea> is actively focused on iOS Safari & Android Chrome/Edge.
    // Listen for touchend/touchcancel on window so isPinchingRef never gets stuck if either
    // finger started or lifted slightly outside the container bounds.
    const onWindowBlur = () => {
      if (isPinchingRef.current) {
        finishPinchAllLifted();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    window.addEventListener('touchend', endPinch, { passive: true, capture: true });
    window.addEventListener('touchcancel', endPinch, { passive: true, capture: true });
    window.addEventListener('blur', onWindowBlur);
    el.addEventListener('gesturestart', onGesture, { passive: false, capture: true });
    el.addEventListener('gesturechange', onGesture, { passive: false, capture: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      if (emitRaf !== null) cancelAnimationFrame(emitRaf);
      if (isPinchingRef.current) {
        isPinchingRef.current = false;
        delete document.documentElement.dataset.kigttsPinching;
      }
      el.removeEventListener('touchstart', onTouchStart, true);
      el.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', endPinch, true);
      window.removeEventListener('touchcancel', endPinch, true);
      window.removeEventListener('blur', onWindowBlur);
      el.removeEventListener('gesturestart', onGesture, true);
      el.removeEventListener('gesturechange', onGesture, true);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  return { targetRef, isPinchingRef, suppressClickUntilRef };
}
