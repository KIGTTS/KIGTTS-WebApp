import React, { useEffect, useRef, useState } from 'react';
import {
  WELCOME_ART_ASPECT,
  WELCOME_ART_HEIGHT,
  WELCOME_ART_WIDTH,
  WelcomeMotion,
  WelcomeRig,
  getCachedWelcomeRig,
  hitWelcomePart,
  loadWelcomeRig,
  neutralPose,
  renderWelcomeMascot,
  Vec2,
} from './welcomeMascotEngine';
import {
  GravityPermissionState,
  getGravityPermissionState,
  requestGravityPermission,
  subscribeGravityPermission,
  subscribeGravityTilt,
} from '../utils/gravitySensor';
import { SymbolIcon } from './BrandMark';

interface WelcomeMascotProps {
  maxWidth?: number | string;
  inkScreen?: boolean;
  reducedMotion?: boolean;
  active?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Semantic test id (e.g. 'about-mascot' or 'onboarding-welcome-art') */
  testId?: string;
}

export const WelcomeMascot: React.FC<WelcomeMascotProps> = ({
  maxWidth = 420,
  inkScreen = false,
  reducedMotion: reducedMotionProp = false,
  active = true,
  className = '',
  style,
  testId = 'welcome-mascot',
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const motionRef = useRef<WelcomeMotion>(new WelcomeMotion());
  const tiltRef = useRef<Vec2>({ x: 0, y: 0 });
  const activeMousePointerRef = useRef<number | null>(null);
  const activeTouchPointerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [rig, setRig] = useState<WelcomeRig | null>(() => getCachedWelcomeRig());
  const [visible, setVisible] = useState(true);
  const [appeared, setAppeared] = useState(false);
  const [cursorMode, setCursorMode] = useState<'default' | 'grab' | 'grabbing'>('default');
  const [gravityPerm, setGravityPerm] = useState<GravityPermissionState>(() => getGravityPermissionState());
  const [osReducedMotion, setOsReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const reducedMotion = reducedMotionProp || osReducedMotion;

  // Respect OS reduced-motion preference dynamically
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setOsReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Track iOS/Web motion sensor permission state
  useEffect(() => subscribeGravityPermission(setGravityPerm), []);

  // Load & parse bundled welcome.svg rig once
  useEffect(() => {
    let alive = true;
    if (!rig) {
      loadWelcomeRig()
        .then((loaded) => {
          if (alive) setRig(loaded);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [rig]);

  // IntersectionObserver matching AboutMascot.kt:
  // animate only while >= 20% visible; start entrance once first seen
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setAppeared(true);
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const isVis = entry.isIntersecting && entry.intersectionRatio >= 0.15;
        setVisible(isVis);
        if (isVis) setAppeared(true);
      },
      { threshold: [0, 0.15, 0.25, 0.5] },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Cross-platform gravity tilt sensing (Android devicemotion + iOS permission-gated gravity)
  // Mirrors native Android `rememberOnboardingTilt` (`OnboardingFlowers.kt`) & `AboutMascot.kt`.
  useEffect(() => {
    if (inkScreen || reducedMotion || !visible || !active) {
      tiltRef.current = { x: 0, y: 0 };
      return;
    }
    const unsub = subscribeGravityTilt(({ characterTilt }) => {
      tiltRef.current = characterTilt;
    });
    return () => {
      unsub();
      tiltRef.current = { x: 0, y: 0 };
    };
  }, [inkScreen, reducedMotion, visible, active]);

  // Helper: convert client coordinates into artboard (1536 x 1024) coordinates
  const toArtCoords = (clientX: number, clientY: number): Vec2 | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) * WELCOME_ART_WIDTH) / rect.width,
      y: ((clientY - rect.top) * WELCOME_ART_HEIGHT) / rect.height,
    };
  };

  // Main animation & HiDPI canvas rendering loop
  useEffect(() => {
    if (!rig || !appeared) return;
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cssW = 0;
    let cssH = 0;
    let dpr = 1;

    const syncCanvasSize = () => {
      const rect = box.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const nextDpr = Math.min(2.5, window.devicePixelRatio || 1);
      if (nextW !== cssW || nextH !== cssH || nextDpr !== dpr) {
        cssW = nextW;
        cssH = nextH;
        dpr = nextDpr;
        canvas.width = Math.max(1, Math.round(cssW * dpr));
        canvas.height = Math.max(1, Math.round(cssH * dpr));
      }
    };

    syncCanvasSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncCanvasSize) : null;
    ro?.observe(box);

    if (inkScreen) {
      renderWelcomeMascot(ctx, rig, neutralPose(), cssW, cssH, dpr);
      return () => ro?.disconnect();
    }

    if (!visible || !active) {
      renderWelcomeMascot(ctx, rig, motionRef.current.pose, cssW, cssH, dpr);
      return () => ro?.disconnect();
    }

    let rafId = 0;
    let prev = performance.now();

    const frame = (now: number) => {
      if (document.hidden) {
        prev = now;
        rafId = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.max(0.001, Math.min(0.032, (now - prev) / 1000));
      prev = now;
      const pose = motionRef.current.step(dt, tiltRef.current, reducedMotion);
      syncCanvasSize();
      renderWelcomeMascot(ctx, rig, pose, cssW, cssH, dpr);
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [rig, appeared, visible, active, inkScreen, reducedMotion]);

  // Global mouse drag tracking (so dragging an ear past the canvas edge works smoothly,
  // while NEVER intercepting wheel events or blocking touch scroll!)
  useEffect(() => {
    const onWinMove = (e: PointerEvent) => {
      if (activeMousePointerRef.current !== e.pointerId) return;
      const pos = toArtCoords(e.clientX, e.clientY);
      if (pos) motionRef.current.drag(pos);
    };
    const onWinUp = (e: PointerEvent) => {
      if (activeMousePointerRef.current !== e.pointerId) return;
      activeMousePointerRef.current = null;
      motionRef.current.release();
      const pos = toArtCoords(e.clientX, e.clientY);
      if (pos) {
        motionRef.current.hover(pos);
        const hit = hitWelcomePart(pos);
        setCursorMode(hit === 'LEFT_EAR' || hit === 'RIGHT_EAR' || hit === 'ZIPPER' ? 'grab' : 'default');
      } else {
        setCursorMode('default');
      }
    };
    const onDragScrollStart = () => {
      if (activeMousePointerRef.current !== null) {
        activeMousePointerRef.current = null;
        motionRef.current.release();
        setCursorMode('default');
      }
    };
    window.addEventListener('pointermove', onWinMove, { passive: true });
    window.addEventListener('pointerup', onWinUp, { passive: true });
    window.addEventListener('pointercancel', onWinUp, { passive: true });
    window.addEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      window.removeEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    };
  }, []);

  // Scroll-safe pointer handlers:
  // - CSS `touch-action: pan-y` guarantees native vertical scrolling on touchscreens!
  // - Never calls `preventDefault()` or `setPointerCapture()` on touch!
  // - If user swipes vertically on touch, browser triggers `pointercancel` and scrolls smoothly.
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (inkScreen || !rig) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pos = toArtCoords(e.clientX, e.clientY);
    if (!pos) return;
    const hit = motionRef.current.press(pos);
    if (!hit) return;

    if (e.pointerType === 'mouse') {
      activeMousePointerRef.current = e.pointerId;
      if (hit === 'LEFT_EAR' || hit === 'RIGHT_EAR' || hit === 'ZIPPER') {
        e.preventDefault(); // Own drag for ear-tug / zipper-swing; let non-grab areas drag-scroll page!
        setCursorMode('grabbing');
      }
    } else {
      activeTouchPointerRef.current = e.pointerId;
      touchStartRef.current = { x: e.clientX, y: e.clientY };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (inkScreen || !rig) return;
    const pos = toArtCoords(e.clientX, e.clientY);
    if (!pos) return;

    if (e.pointerType === 'mouse') {
      if (activeMousePointerRef.current === e.pointerId) {
        motionRef.current.drag(pos);
      } else {
        motionRef.current.hover(pos);
        const hit = hitWelcomePart(pos);
        setCursorMode(hit === 'LEFT_EAR' || hit === 'RIGHT_EAR' || hit === 'ZIPPER' ? 'grab' : 'default');
      }
      return;
    }

    // Touch move: release immediately if gesture clearly became vertical scroll
    if (activeTouchPointerRef.current === e.pointerId) {
      const start = touchStartRef.current;
      if (start) {
        const dx = Math.abs(e.clientX - start.x);
        const dy = Math.abs(e.clientY - start.y);
        if (dy > 14 && dy > dx * 1.25) {
          activeTouchPointerRef.current = null;
          touchStartRef.current = null;
          motionRef.current.release();
          return;
        }
      }
      motionRef.current.drag(pos);
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTouchPointerRef.current === e.pointerId) {
      activeTouchPointerRef.current = null;
      touchStartRef.current = null;
      motionRef.current.release();
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && activeMousePointerRef.current === null) {
      motionRef.current.hover(null);
      setCursorMode('default');
    }
  };

  return (
    <div
      ref={boxRef}
      data-testid={testId}
      className={className}
      style={{
        position: 'relative',
        width: '100%',
        maxWidth,
        aspectRatio: `${WELCOME_ART_ASPECT}`,
        overflow: 'hidden',
        touchAction: 'pan-y',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        opacity: inkScreen ? 0.88 : 1,
        ...style,
      }}
    >
      {/* Instant static fallback while SVG vector rig parses (~20ms once) */}
      {!rig && (
        <img
          src="./assets/onboarding/welcome.svg"
          alt="KIGTTS 看板娘"
          draggable={false}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
          }}
        />
      )}
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="KIGTTS 兔耳少女动态立绘"
        data-allow-drag-scroll="true"
        onClick={() => {
          // On iOS 13–27, tapping the mascot seamlessly unlocks gravity sensing in a direct user gesture
          if (gravityPerm === 'prompt' && !inkScreen && !reducedMotion) {
            void requestGravityPermission();
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onPointerLeave={handlePointerLeave}
        style={{
          display: rig ? 'block' : 'none',
          width: '100%',
          height: '100%',
          touchAction: 'pan-y',
          cursor: cursorMode,
        }}
      />
      {gravityPerm === 'prompt' && !inkScreen && !reducedMotion && visible && active && (
        <button
          type="button"
          data-testid="mascot-gravity-btn"
          className="mascot-gravity-pill"
          onClick={(e) => {
            e.stopPropagation();
            void requestGravityPermission();
          }}
        >
          <SymbolIcon name="screen_rotation" size={14} />
          <span>开启重力感应</span>
        </button>
      )}
    </div>
  );
};
