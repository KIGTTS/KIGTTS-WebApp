import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../state/AppContext';
import {
  dispatchCustomBackHandler,
  hasCustomBackHandler,
  markBackHandled,
  wasBackRecentlyHandled,
} from '../utils/backNavigation';
import {
  commitPredictiveReturnPose,
  resetPredictiveReturnPose,
  setPredictiveReturnPose,
} from '../utils/pageNavigationMotion';

const EDGE_WIDTH_PX = 36;
const LOWER_MIN_RATIO = 0.42;
const LOWER_MAX_RATIO = 0.96;
const LOCK_PX = 10;
const COMMIT_PX = 68;
const FLICK_MIN_PX = 42;
const FLICK_VELOCITY = 0.42; // px/ms

const CURVE_WIDTH = 56;
const CURVE_HEIGHT = 220;
const HALF_H = CURVE_HEIGHT / 2;

type GesturePhase = 'idle' | 'dragging' | 'committing' | 'cancelling';

interface SpringVisualState {
  phase: GesturePhase;
  side: 'left' | 'right';
  y: number;
  targetY: number;
  depth: number;
  targetDepth: number;
  chevronScale: number;
  targetChevronScale: number;
  chevronNudge: number;
  targetChevronNudge: number;
  pageProgress: number;
  targetPageProgress: number;
  opacity: number;
  targetOpacity: number;
  committed: boolean;
  drivingStackPreview: boolean;
  commitStartedAt: number;
  lastFrameTime: number;
}

/**
 * Android-style organic Bezier edge-back curve gesture along the lower left & right edges.
 * Uses a zero-rerender rAF spring loop for smooth entry, damped tracking, live predictive-return
 * page preview, and smooth retract on both commit and cancel.
 * Toggleable in Settings -> 操作反馈 -> 边缘滑动返回 (ON by default on iOS, OFF on Android).
 */
export const EdgeSwipeBack: React.FC = () => {
  const { canGoBack, navigateBack, haptic, persisted } = useApp();
  const enabled = persisted.feedback.edgeSwipeBack;
  const inkScreen = persisted.theme.inkScreen;
  const reducedMotion = persisted.subtitleAppearance.reducedMotion;
  const instant = inkScreen || reducedMotion;

  const [mounted, setMounted] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const hillPathRef = useRef<SVGPathElement | null>(null);
  const chevronGroupRef = useRef<SVGGElement | null>(null);

  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;
  const navigateBackRef = useRef(navigateBack);
  navigateBackRef.current = navigateBack;
  const hapticRef = useRef(haptic);
  hapticRef.current = haptic;
  const inkRef = useRef(inkScreen);
  inkRef.current = inkScreen;
  const instantRef = useRef(instant);
  instantRef.current = instant;

  const visualRef = useRef<SpringVisualState>({
    phase: 'idle',
    side: 'right',
    y: 0,
    targetY: 0,
    depth: 0,
    targetDepth: 0,
    chevronScale: 0.82,
    targetChevronScale: 0.82,
    chevronNudge: 0,
    targetChevronNudge: 0,
    pageProgress: 0,
    targetPageProgress: 0,
    opacity: 1,
    targetOpacity: 1,
    committed: false,
    drivingStackPreview: false,
    commitStartedAt: 0,
    lastFrameTime: 0,
  });

  useEffect(() => {
    if (!enabled) {
      resetPredictiveReturnPose();
      setMounted(false);
      return;
    }

    let rafId: number | null = null;
    let activeTouch: {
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

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const paintDom = (v: SpringVisualState) => {
      const container = containerRef.current;
      const svg = svgRef.current;
      const hill = hillPathRef.current;
      const chevron = chevronGroupRef.current;
      if (!container || !svg || !hill || !chevron) return;

      const isLeft = v.side === 'left';
      container.style.top = `${v.y.toFixed(1)}px`;
      container.style.left = isLeft ? '0px' : 'auto';
      container.style.right = isLeft ? 'auto' : '0px';
      container.style.opacity = v.opacity.toFixed(3);
      svg.style.transform = isLeft ? 'scaleX(-1)' : 'none';

      const depth = Math.max(0, Math.min(46, v.depth));
      const peakX = CURVE_WIDTH - depth;
      // C1-smooth symmetric Bezier hill hugging the right bezel (mirrored for left edge)
      const hillPath = `M ${CURVE_WIDTH},0 C ${CURVE_WIDTH},46 ${peakX.toFixed(2)},72 ${peakX.toFixed(2)},${HALF_H} C ${peakX.toFixed(2)},148 ${CURVE_WIDTH},174 ${CURVE_WIDTH},${CURVE_HEIGHT} Z`;
      hill.setAttribute('d', hillPath);

      const isInk = inkRef.current;
      hill.setAttribute('fill', isInk ? 'var(--md-sys-color-on-surface)' : '#000000');
      const fillOpacity = isInk ? 1 : v.committed ? 0.94 : 0.84;
      hill.setAttribute('fill-opacity', fillOpacity.toFixed(3));

      const chevronAlpha = Math.max(0, Math.min(1, (depth - 7) / 13)) * v.opacity;
      const chevronX = CURVE_WIDTH - depth * 0.44 + v.chevronNudge;
      chevron.setAttribute(
        'transform',
        `translate(${chevronX.toFixed(2)}, ${HALF_H}) scale(${v.chevronScale.toFixed(3)})`,
      );
      chevron.setAttribute('opacity', chevronAlpha.toFixed(3));
      const chevronPath = chevron.firstElementChild;
      if (chevronPath) {
        chevronPath.setAttribute('stroke', isInk ? 'var(--md-sys-color-surface)' : '#FFFFFF');
      }
    };

    const tick = (now: number) => {
      const v = visualRef.current;
      if (v.phase === 'idle') {
        rafId = null;
        return;
      }

      const dtSec = v.lastFrameTime > 0 ? Math.min(0.05, Math.max(0.004, (now - v.lastFrameTime) / 1000)) : 0.016;
      v.lastFrameTime = now;

      if (v.phase === 'committing') {
        // Hold brief 55ms crisp inward chevron pop before gliding the hill smoothly back to bezel
        const elapsed = now - v.commitStartedAt;
        if (elapsed >= 50) {
          v.targetDepth = 0;
          v.targetOpacity = 0;
          v.targetChevronScale = 0.92;
          v.targetChevronNudge = -6;
        }
      }

      if (instantRef.current) {
        v.depth = v.targetDepth;
        v.y = v.targetY;
        v.chevronScale = v.targetChevronScale;
        v.chevronNudge = v.targetChevronNudge;
        v.pageProgress = v.targetPageProgress;
        v.opacity = v.targetOpacity;
      } else {
        const depthRate = v.phase === 'dragging' ? 24 : 18;
        const kDepth = 1 - Math.exp(-dtSec * depthRate);
        const kY = 1 - Math.exp(-dtSec * 18);
        const kScale = 1 - Math.exp(-dtSec * 22);
        const kPage = 1 - Math.exp(-dtSec * (v.phase === 'dragging' ? 20 : 18));
        const kOpacity = 1 - Math.exp(-dtSec * 16);

        v.depth += (v.targetDepth - v.depth) * kDepth;
        v.y += (v.targetY - v.y) * kY;
        v.chevronScale += (v.targetChevronScale - v.chevronScale) * kScale;
        v.chevronNudge += (v.targetChevronNudge - v.chevronNudge) * kScale;
        v.pageProgress += (v.targetPageProgress - v.pageProgress) * kPage;
        v.opacity += (v.targetOpacity - v.opacity) * kOpacity;
      }

      paintDom(v);

      if (v.drivingStackPreview) {
        if (v.phase === 'dragging') {
          setPredictiveReturnPose({
            active: true,
            settling: false,
            progress: v.pageProgress,
            side: v.side,
          });
        } else if (v.phase === 'cancelling') {
          setPredictiveReturnPose({
            active: false,
            settling: v.pageProgress > 0.002,
            progress: v.pageProgress > 0.002 ? v.pageProgress : 0,
            side: v.side,
          });
        }
      }

      const doneRetracting =
        (v.phase === 'committing' || v.phase === 'cancelling') &&
        v.depth < 0.35 &&
        v.opacity < 0.04 &&
        (!v.drivingStackPreview || v.phase === 'committing' || v.pageProgress < 0.003);

      if (doneRetracting) {
        if (v.phase === 'cancelling' && v.drivingStackPreview) {
          resetPredictiveReturnPose();
        }
        v.phase = 'idle';
        v.drivingStackPreview = false;
        rafId = null;
        setMounted(false);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (rafId === null) {
        visualRef.current.lastFrameTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const hasBackTarget = () => canGoBackRef.current || hasCustomBackHandler();

    const triggerBack = (handoffProgress: number, side: 'left' | 'right') => {
      if (wasBackRecentlyHandled()) return;
      markBackHandled();
      if (dispatchCustomBackHandler()) {
        resetPredictiveReturnPose();
        hapticRef.current(10);
        return;
      }
      if (canGoBackRef.current) {
        // Preserve foreground & parent DOM transforms so PageStackLayer glides seamlessly out
        commitPredictiveReturnPose();
        navigateBackRef.current(
          handoffProgress > 0.01 ? { progress: handoffProgress, side } : undefined,
        );
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        activeTouch = null;
        return;
      }
      if (!hasBackTarget()) return;

      const t = e.touches[0];
      const vw = window.innerWidth;
      const vv = window.visualViewport;
      const visibleH = vv ? vv.height : window.innerHeight;
      const kbOpen = document.documentElement.dataset.keyboardOpen === 'true';
      // When the soft keyboard is open (e.g. subtitle editing mode), allow edge-back along
      // almost the entire left/right bezel of the visible area above the keyboard.
      const minRatio = kbOpen ? 0.12 : LOWER_MIN_RATIO;
      const maxRatio = LOWER_MAX_RATIO;

      if (t.clientY < visibleH * minRatio || t.clientY > visibleH * maxRatio) return;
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

      activeTouch = {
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
      if (!activeTouch) return;
      if (e.touches.length > 1) {
        const cur = activeTouch;
        activeTouch = null;
        if (cur.locked) {
          const v = visualRef.current;
          v.phase = 'cancelling';
          v.targetDepth = 0;
          v.targetOpacity = 0;
          v.targetPageProgress = 0;
          v.targetChevronScale = 0.72;
          v.committed = false;
          ensureLoop();
        }
        return;
      }
      const t = findTouch(e.touches, activeTouch.touchId);
      if (!t) return;

      const dx = t.clientX - activeTouch.startX;
      const dy = t.clientY - activeTouch.startY;
      const inward = activeTouch.side === 'left' ? dx : -dx;

      if (!activeTouch.locked) {
        if (Math.abs(dy) >= 14 && Math.abs(dy) > inward * 1.1) {
          activeTouch = null;
          return;
        }
        if (inward <= -8) {
          activeTouch = null;
          return;
        }
        if (inward < LOCK_PX || inward <= Math.abs(dy) * 1.25) {
          return;
        }
        activeTouch.locked = true;

        const vv = window.visualViewport;
        const visibleH = vv ? vv.height : window.innerHeight;
        const kbOpen = document.documentElement.dataset.keyboardOpen === 'true';
        const minY = visibleH * (kbOpen ? 0.14 : LOWER_MIN_RATIO);
        const startY = Math.max(minY, Math.min(visibleH * 0.9, t.clientY));
        const v = visualRef.current;
        v.phase = 'dragging';
        v.side = activeTouch.side;
        v.y = startY;
        v.targetY = startY;
        v.depth = 0;
        v.chevronScale = 0.78;
        v.chevronNudge = 0;
        v.targetChevronNudge = 0;
        v.pageProgress = 0;
        v.opacity = 1;
        v.targetOpacity = 1;
        v.committed = false;
        v.drivingStackPreview = !hasCustomBackHandler() && canGoBackRef.current && !instantRef.current;
        setMounted(true);
        ensureLoop();
      }

      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - activeTouch.lastTime);
      const stepInward =
        activeTouch.side === 'left' ? t.clientX - activeTouch.lastX : activeTouch.lastX - t.clientX;
      activeTouch.velocity = activeTouch.velocity * 0.4 + (stepInward / dt) * 0.6;
      activeTouch.lastX = t.clientX;
      activeTouch.lastTime = now;

      const clampedInward = Math.max(0, inward);
      const nowCommitted = clampedInward >= COMMIT_PX;
      if (nowCommitted && !activeTouch.committed) {
        hapticRef.current(14);
      }
      activeTouch.committed = nowCommitted;

      const progress = Math.min(1, clampedInward / COMMIT_PX);
      const overshoot = Math.max(0, clampedInward - COMMIT_PX);
      const targetDepth = Math.min(44, progress * 34 + Math.min(10, overshoot * 0.16));
      // Gently compressed predictive-return progress (0..1) matching Android PredictiveBack curve
      const rawPageProgress = Math.min(1, (clampedInward / (COMMIT_PX * 1.45)));
      const easedPageProgress = 1 - Math.pow(1 - rawPageProgress, 1.35);

      const vv = window.visualViewport;
      const visibleH = vv ? vv.height : window.innerHeight;
      const kbOpen = document.documentElement.dataset.keyboardOpen === 'true';
      const minY = visibleH * (kbOpen ? 0.14 : LOWER_MIN_RATIO);
      const clampedY = Math.max(minY, Math.min(visibleH * 0.9, t.clientY));

      const v = visualRef.current;
      v.targetY = clampedY;
      v.targetDepth = targetDepth;
      v.committed = nowCommitted;
      v.targetChevronScale = nowCommitted ? 1.15 : 0.84 + progress * 0.18;
      v.targetChevronNudge = nowCommitted ? -1.5 : 0;
      v.targetPageProgress = easedPageProgress;
      v.targetOpacity = 1;
      ensureLoop();
    };

    const finish = (e: TouchEvent, cancelled: boolean) => {
      if (!activeTouch) return;
      const t = findTouch(e.changedTouches, activeTouch.touchId);
      if (!t && !cancelled) return;

      const cur = activeTouch;
      activeTouch = null;
      if (!cur.locked) return;

      const endX = t ? t.clientX : cur.lastX;
      const inward = cur.side === 'left' ? endX - cur.startX : cur.startX - endX;
      const shouldCommit =
        !cancelled &&
        (inward >= COMMIT_PX || (inward >= FLICK_MIN_PX && cur.velocity >= FLICK_VELOCITY));

      const v = visualRef.current;
      if (shouldCommit) {
        const handoffProgress = v.drivingStackPreview ? v.pageProgress : 0;
        v.drivingStackPreview = false;
        v.phase = 'committing';
        v.commitStartedAt = performance.now();
        v.committed = true;
        // Brief tactile pop before smooth retraction into bezel (never blinks out abruptly!)
        v.targetChevronScale = 1.24;
        v.targetChevronNudge = -3.5;
        if (instantRef.current) {
          v.targetDepth = 0;
          v.targetOpacity = 0;
        }
        ensureLoop();
        triggerBack(handoffProgress, cur.side);
      } else {
        v.phase = 'cancelling';
        v.committed = false;
        v.targetDepth = 0;
        v.targetOpacity = 0;
        v.targetChevronScale = 0.72;
        v.targetChevronNudge = 2;
        v.targetPageProgress = 0;
        ensureLoop();
      }
    };

    const onTouchEnd = (e: TouchEvent) => finish(e, false);
    const onTouchCancel = (e: TouchEvent) => finish(e, true);

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      stopLoop();
      resetPredictiveReturnPose();
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [enabled]);

  if (!enabled || !mounted) return null;

  const isLeft = visualRef.current.side === 'left';

  return createPortal(
    <div
      ref={containerRef}
      data-testid="edge-swipe-indicator"
      aria-hidden="true"
      className="edge-swipe-curve"
      style={{
        top: visualRef.current.y,
        left: isLeft ? 0 : 'auto',
        right: isLeft ? 'auto' : 0,
      }}
    >
      <svg
        ref={svgRef}
        width={CURVE_WIDTH}
        height={CURVE_HEIGHT}
        viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
        style={{
          display: 'block',
          overflow: 'visible',
          transform: isLeft ? 'scaleX(-1)' : 'none',
        }}
      >
        <path
          ref={hillPathRef}
          d={`M ${CURVE_WIDTH},0 C ${CURVE_WIDTH},46 ${CURVE_WIDTH},72 ${CURVE_WIDTH},${HALF_H} C ${CURVE_WIDTH},148 ${CURVE_WIDTH},174 ${CURVE_WIDTH},${CURVE_HEIGHT} Z`}
          fill={inkScreen ? 'var(--md-sys-color-on-surface)' : '#000000'}
          fillOpacity={inkScreen ? 1 : 0.84}
        />
        <g
          ref={chevronGroupRef}
          transform={`translate(${CURVE_WIDTH}, ${HALF_H}) scale(0.82)`}
          opacity={0}
        >
          <path
            d="M 3.2,-6.4 L -3.2,0 L 3.2,6.4"
            fill="none"
            stroke={inkScreen ? 'var(--md-sys-color-surface)' : '#FFFFFF'}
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
