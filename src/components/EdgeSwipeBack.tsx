import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../state/AppContext';
import {
  dispatchCustomBackHandler,
  hasCustomBackHandler,
  markBackHandled,
  wasBackRecentlyHandled,
} from '../utils/backNavigation';

const EDGE_WIDTH_PX = 36;
const LOWER_MIN_RATIO = 0.42;
const LOWER_MAX_RATIO = 0.96;
const LOCK_PX = 10;
const COMMIT_PX = 68;
const FLICK_MIN_PX = 42;
const FLICK_VELOCITY = 0.42; // px/ms

const CURVE_WIDTH = 56;
const CURVE_HEIGHT = 220;

interface IndicatorState {
  side: 'left' | 'right';
  y: number;
  inwardDx: number;
  committed: boolean;
  retracting: boolean;
}

/**
 * Android-style organic Bezier edge-back curve gesture along the lower left & right edges.
 * Toggleable in Settings -> 操作反馈 -> 边缘滑动返回 (ON by default on iOS, OFF on Android).
 */
export const EdgeSwipeBack: React.FC = () => {
  const { canGoBack, navigateBack, haptic, persisted } = useApp();
  const enabled = persisted.feedback.edgeSwipeBack;
  const inkScreen = persisted.theme.inkScreen;
  const [indicator, setIndicator] = useState<IndicatorState | null>(null);

  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;
  const navigateBackRef = useRef(navigateBack);
  navigateBackRef.current = navigateBack;
  const hapticRef = useRef(haptic);
  hapticRef.current = haptic;
  const inkRef = useRef(inkScreen);
  inkRef.current = inkScreen;

  useEffect(() => {
    if (!enabled) {
      setIndicator(null);
      return;
    }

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

      if (t.clientY < vh * LOWER_MIN_RATIO || t.clientY > vh * LOWER_MAX_RATIO) return;
      const side: 'left' | 'right' | null =
        t.clientX <= EDGE_WIDTH_PX
          ? 'left'
          : t.clientX >= vw - EDGE_WIDTH_PX
            ? 'right'
            : null;
      if (!side) return;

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
        if (Math.abs(dy) >= 14 && Math.abs(dy) > inward * 1.1) {
          active = null;
          return;
        }
        if (inward <= -8) {
          active = null;
          return;
        }
        if (inward < LOCK_PX || inward <= Math.abs(dy) * 1.25) {
          return;
        }
        active.locked = true;
      }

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
      const clampedY = Math.max(vh * LOWER_MIN_RATIO, Math.min(vh * 0.9, t.clientY));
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
        setIndicator((prev) => (prev ? { ...prev, retracting: true, committed: false } : null));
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
  }, [enabled]);

  if (!enabled || !indicator) return null;

  // Compute smooth rubber-banded hill peak depth matching Android / HyperOS edge-back curve
  const progress = Math.min(1, indicator.inwardDx / COMMIT_PX);
  const overshoot = Math.max(0, indicator.inwardDx - COMMIT_PX);
  const depth = Math.min(44, progress * 34 + Math.min(10, overshoot * 0.16));
  const peakX = CURVE_WIDTH - depth;
  const halfH = CURVE_HEIGHT / 2;

  // C1-smooth symmetric Bezier hill hugging the right screen bezel (x = CURVE_WIDTH);
  // left edge mirrors horizontally via scaleX(-1) so the chevron points inward cleanly on both sides.
  const hillPath = `M ${CURVE_WIDTH},0 C ${CURVE_WIDTH},46 ${peakX},72 ${peakX},${halfH} C ${peakX},148 ${CURVE_WIDTH},174 ${CURVE_WIDTH},${CURVE_HEIGHT} Z`;

  const chevronOpacity = Math.max(0, Math.min(1, (depth - 9) / 14));
  const chevronX = CURVE_WIDTH - depth * 0.44;
  const chevronScale = indicator.committed ? 1.16 : 0.88 + progress * 0.16;

  const isLeft = indicator.side === 'left';
  const fill = inkScreen ? 'var(--md-sys-color-on-surface)' : '#000000';
  const stroke = inkScreen ? 'var(--md-sys-color-surface)' : '#FFFFFF';
  const fillOpacity = inkScreen ? 1 : indicator.committed ? 0.94 : 0.84;

  return createPortal(
    <div
      data-testid="edge-swipe-indicator"
      aria-hidden="true"
      className={`edge-swipe-curve ${isLeft ? 'is-left' : 'is-right'} ${
        indicator.retracting ? 'is-retracting' : ''
      }`}
      style={{
        top: indicator.y,
        left: isLeft ? 0 : undefined,
        right: isLeft ? undefined : 0,
      }}
    >
      <svg
        width={CURVE_WIDTH}
        height={CURVE_HEIGHT}
        viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
        style={{
          display: 'block',
          overflow: 'visible',
          transform: isLeft ? 'scaleX(-1)' : undefined,
        }}
      >
        <path d={hillPath} fill={fill} fillOpacity={fillOpacity} />
        <g
          transform={`translate(${chevronX.toFixed(2)}, ${halfH}) scale(${chevronScale.toFixed(3)})`}
          opacity={chevronOpacity}
          style={{ transition: 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          <path
            d="M 3.2,-6.4 L -3.2,0 L 3.2,6.4"
            fill="none"
            stroke={stroke}
            strokeWidth={2.3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>,
    document.body,
  );
};
