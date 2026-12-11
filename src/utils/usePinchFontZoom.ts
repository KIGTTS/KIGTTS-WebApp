import { useEffect, useRef } from 'react';

interface PinchFontZoomOptions {
  enabled: boolean;
  value: number;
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
 * - Suppresses trailing accidental taps/clicks for 280ms after lifting fingers so pinching never
 *   accidentally enters edit mode or copies a transcript line.
 */
export function usePinchFontZoom<T extends HTMLElement>({
  enabled,
  value,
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
  valueRef.current = value;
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

    const onTouchStart = (e: TouchEvent) => {
      if (!enabledRef.current) return;
      if (e.touches.length >= 2) {
        const d = touchDistance(e.touches[0], e.touches[1]);
        startDist = Math.max(12, d);
        startVal = valueRef.current;
        zoomed = false;
        isPinchingRef.current = true;
        onPinchStartRef.current?.();
        if (e.cancelable) e.preventDefault();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!enabledRef.current) return;
      if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        const d = touchDistance(e.touches[0], e.touches[1]);
        if (!isPinchingRef.current) {
          startDist = Math.max(12, d);
          startVal = valueRef.current;
          zoomed = false;
          isPinchingRef.current = true;
          onPinchStartRef.current?.();
          return;
        }
        if (startDist >= 12 && d >= 8) {
          const ratio = d / startDist;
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
        // Keep preventing scroll until the remaining finger lifts after a pinch
        e.preventDefault();
      }
    };

    const endPinch = (e: TouchEvent) => {
      if (!isPinchingRef.current) return;
      if (e.touches.length >= 2) {
        // Still two fingers down (e.g. lifted a 3rd finger): re-anchor smoothly
        startDist = Math.max(12, touchDistance(e.touches[0], e.touches[1]));
        startVal = valueRef.current;
        return;
      }
      if (e.touches.length === 0) {
        if (emitRaf !== null) {
          cancelAnimationFrame(emitRaf);
          flushPendingChange();
        }
        isPinchingRef.current = false;
        suppressClickUntilRef.current = performance.now() + 280;
        if (zoomed) {
          onPinchEndRef.current?.();
        }
        zoomed = false;
      } else {
        // 1 finger still remaining after a 2-finger pinch: block accidental tap on lift
        suppressClickUntilRef.current = performance.now() + 280;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!enabledRef.current || !e.ctrlKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.008);
      if (!Number.isFinite(factor) || factor <= 0) return;
      const next = roundAndClamp(valueRef.current * factor);
      if (Math.abs(next - valueRef.current) >= 0.05) {
        valueRef.current = next;
        onChangeRef.current(next);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', endPinch, { passive: true });
    el.addEventListener('touchcancel', endPinch, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      if (emitRaf !== null) cancelAnimationFrame(emitRaf);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', endPinch);
      el.removeEventListener('touchcancel', endPinch);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  return { targetRef, isPinchingRef, suppressClickUntilRef };
}
