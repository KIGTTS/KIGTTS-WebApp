import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../state/AppContext';
import { SymbolIcon } from './BrandMark';
import {
  dispatchCustomBackHandler,
  hasCustomBackHandler,
  markBackHandled,
  wasBackRecentlyHandled,
} from '../utils/backNavigation';

const EDGE_WIDTH_PX = 36;
const LOWER_MIN_RATIO = 0.42;
const LOWER_MAX_RATIO = 0.96;
const LOCK_PX = 12;
const COMMIT_PX = 68;
const FLICK_MIN_PX = 42;
const FLICK_VELOCITY = 0.42; // px/ms

interface IndicatorState {
  side: 'left' | 'right';
  y: number;
  inwardDx: number;
  committed: boolean;
  retracting: boolean;
}

/**
 * Mobile / iOS Lower Left & Right Edge Swipe-Back gesture.
 * Allows comfortable one-handed back navigation on iPhone / iPad (especially in
 * standalone PWA mode where Safari's browser chrome & right-edge swipe are absent).
 */
export const EdgeSwipeBack: React.FC = () => {
  const { canGoBack, navigateBack, haptic, persisted } = useApp();
  const [indicator, setIndicator] = useState<IndicatorState | null>(null);

  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;
  const navigateBackRef = useRef(navigateBack);
  navigateBackRef.current = navigateBack;
  const hapticRef = useRef(haptic);
  hapticRef.current = haptic;
  const inkRef = useRef(persisted.theme.inkScreen);
  inkRef.current = persisted.theme.inkScreen;

  useEffect(() => {
    let active: {
      touchId: number;
      side: 'left' | 'right';
      startX: number;
      startY: number;
      lastX: number;
      lastTime: number;
      velocity: number;
      locked: boolean;
      committed: boolean;
    } | null = null;
    let hideTimer: number | null = null;

    const clearHideTimer = () => {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
    };

    const hasBackTarget = () => canGoBackRef.current || hasCustomBackHandler();

    const triggerBack = () => {
      if (wasBackRecentlyHandled()) return;
      markBackHandled();
      if (dispatchCustomBackHandler()) {
        hapticRef.current(10);
        return;
      }
      if (canGoBackRef.current) {
        navigateBackRef.current();
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        active = null;
        return;
      }
      if (!hasBackTarget()) return;

      const t = e.touches[0];
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      // Restrict strictly to lower-left and lower-right screen edge zones
      if (t.clientY < vh * LOWER_MIN_RATIO || t.clientY > vh * LOWER_MAX_RATIO) return;
      const side: 'left' | 'right' | null =
        t.clientX <= EDGE_WIDTH_PX
          ? 'left'
          : t.clientX >= vw - EDGE_WIDTH_PX
            ? 'right'
            : null;
      if (!side) return;

      // Never hijack range sliders right next to screen edges
      if (
        e.target instanceof Element &&
        e.target.closest('input[type="range"], [role="slider"], [data-no-edge-back="true"]')
      ) {
        return;
      }

      clearHideTimer();
      active = {
        touchId: t.identifier,
        side,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: performance.now(),
        velocity: 0,
        locked: false,
        committed: false,
      };
    };

    const findTouch = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length > 1) {
        active = null;
        setIndicator(null);
        return;
      }
      const t = findTouch(e.touches, active.touchId);
      if (!t) return;

      const dx = t.clientX - active.startX;
      const dy = t.clientY - active.startY;
      const inward = active.side === 'left' ? dx : -dx;

      if (!active.locked) {
        // Cancel cleanly if user intends vertical scrolling or outward swipe
        if (Math.abs(dy) >= 14 && Math.abs(dy) > inward * 1.1) {
          active = null;
          return;
        }
        if (inward <= -8) {
          active = null;
          return;
        }
        if (inward < LOCK_PX || inward <= Math.abs(dy) * 1.35) {
          return;
        }
        active.locked = true;
      }

      // Prevent iOS Safari horizontal bounce while predictive back bubble is active
      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - active.lastTime);
      const stepInward = active.side === 'left' ? t.clientX - active.lastX : active.lastX - t.clientX;
      active.velocity = active.velocity * 0.4 + (stepInward / dt) * 0.6;
      active.lastX = t.clientX;
      active.lastTime = now;

      const clampedInward = Math.max(0, inward);
      const nowCommitted = clampedInward >= COMMIT_PX;
      if (nowCommitted && !active.committed) {
        hapticRef.current(14);
      }
      active.committed = nowCommitted;

      const vh = window.innerHeight;
      const clampedY = Math.max(vh * LOWER_MIN_RATIO, Math.min(vh * 0.92, t.clientY));
      setIndicator({
        side: active.side,
        y: clampedY,
        inwardDx: clampedInward,
        committed: nowCommitted,
        retracting: false,
      });
    };

    const finish = (e: TouchEvent, cancelled: boolean) => {
      if (!active) return;
      const t = findTouch(e.changedTouches, active.touchId);
      if (!t && !cancelled) return;

      const cur = active;
      active = null;
      if (!cur.locked) return;

      const endX = t ? t.clientX : cur.lastX;
      const inward = cur.side === 'left' ? endX - cur.startX : cur.startX - endX;
      const shouldCommit =
        !cancelled &&
        (inward >= COMMIT_PX || (inward >= FLICK_MIN_PX && cur.velocity >= FLICK_VELOCITY));

      if (shouldCommit) {
        setIndicator(null);
        triggerBack();
      } else {
        setIndicator((prev) => (prev ? { ...prev, inwardDx: 0, committed: false, retracting: true } : null));
        hideTimer = window.setTimeout(() => setIndicator(null), inkRef.current ? 0 : 190);
      }
    };

    const onTouchEnd = (e: TouchEvent) => finish(e, false);
    const onTouchCancel = (e: TouchEvent) => finish(e, true);

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      clearHideTimer();
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);

  if (!indicator) return null;

  const progress = Math.min(1, indicator.inwardDx / COMMIT_PX);
  const overshoot = Math.max(0, indicator.inwardDx - COMMIT_PX);
  const travel = progress * 24 + Math.min(14, overshoot * 0.22);
  const translateX =
    indicator.side === 'left'
      ? -44 + travel + (indicator.inwardDx > 0 ? 18 : 0)
      : 44 - travel - (indicator.inwardDx > 0 ? 18 : 0);
  const scale = indicator.retracting ? 0.72 : 0.8 + progress * 0.22 + (indicator.committed ? 0.06 : 0);

  return createPortal(
    <div
      data-testid="edge-swipe-indicator"
      aria-hidden="true"
      className={`edge-swipe-pill ${indicator.committed ? 'is-committed' : ''} ${
        indicator.retracting ? 'is-retracting' : ''
      }`}
      style={{
        top: indicator.y,
        left: indicator.side === 'left' ? 0 : undefined,
        right: indicator.side === 'right' ? 0 : undefined,
        transform: `translate3d(${translateX}px, -50%, 0) scale(${scale})`,
        opacity: indicator.retracting ? 0 : Math.min(1, 0.25 + progress * 0.85),
      }}
    >
      <SymbolIcon name="arrow_back" size={22} />
    </div>,
    document.body,
  );
};
