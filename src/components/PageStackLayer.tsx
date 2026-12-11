import React, { useEffect, useLayoutEffect, useRef } from 'react';
import type { Destination } from '../types/app';
import {
  PageActiveContext,
  type PredictiveReturnHandoff,
  subscribePredictiveReturn,
} from '../utils/pageNavigationMotion';

export type PageLayerRole = 'foreground' | 'background' | 'buried' | 'exiting';

const EASE_SPATIAL = 'cubic-bezier(0.22, 1, 0.36, 1)';
const PUSH_MS = 320;
const POP_MS = 300;

interface PageStackLayerProps {
  entryId: number;
  dest: Destination;
  role: PageLayerRole;
  zIndex: number;
  slideDirection?: 1 | -1;
  coveredByDirection?: 1 | -1;
  instant: boolean;
  backgroundUrl: string | null;
  showBackdrop: boolean;
  isSecondaryBackdrop: boolean;
  bgScrimOpacity: number;
  handoff?: PredictiveReturnHandoff | null;
  onRetired?: (id: number) => void;
  children: React.ReactNode;
}

/**
 * Native KIGTTS 1.0.2 `PageMotion.kt` & `HomeSideDrawer.kt` web port:
 * - Standard pages (`slideDirection = 1`) push in from right (100% -> 0) and pop out right (0 -> 100%)
 *   while parent shifts -8%, scale 0.985, 12px radius, 12% scrim.
 * - Left-drawer pages such as Sketchpad (`slideDirection = -1`) push in from left (-100% -> 0) and
 *   pop out left (0 -> -100%) while parent shifts +8%, matching native `HomeSideDrawer.kt`.
 * - Live predictive-return updates DOM styles directly (zero React re-renders during drag).
 * - Cleans up `transform` once foreground settles so `position: fixed` overlays stay native on iOS/WebKit.
 */
export const PageStackLayer: React.FC<PageStackLayerProps> = ({
  entryId,
  dest,
  role,
  zIndex,
  slideDirection = 1,
  coveredByDirection = 1,
  instant,
  backgroundUrl,
  showBackdrop,
  isSecondaryBackdrop,
  bgScrimOpacity,
  handoff,
  onRetired,
  children,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const prevRoleRef = useRef<PageLayerRole | null>(null);
  const hasMountedRef = useRef(false);
  const settledTimerRef = useRef<number | null>(null);
  const retiredRef = useRef(false);

  const roleRef = useRef(role);
  roleRef.current = role;
  const instantRef = useRef(instant);
  instantRef.current = instant;
  const slideDirRef = useRef<1 | -1>(slideDirection);
  slideDirRef.current = slideDirection;
  const coveredDirRef = useRef<1 | -1>(coveredByDirection);
  coveredDirRef.current = coveredByDirection;
  const lastCoveredDirRef = useRef<1 | -1>(coveredByDirection);
  if (role === 'background' || role === 'buried') {
    lastCoveredDirRef.current = coveredByDirection;
  }
  const isHome = dest.name === 'home';

  const clearSettledTimer = () => {
    if (settledTimerRef.current !== null) {
      window.clearTimeout(settledTimerRef.current);
      settledTimerRef.current = null;
    }
  };

  // Keep inert synchronized with foreground interactivity (blocks focus/Tab/clicks on non-foreground layers)
  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    (el as HTMLDivElement & { inert: boolean }).inert = role !== 'foreground';
  }, [role]);

  // Role transition state machine (Mount / Push / Background / Restore / Exiting)
  useLayoutEffect(() => {
    const el = layerRef.current;
    const scrim = scrimRef.current;
    if (!el) return;

    clearSettledTimer();
    const prevRole = prevRoleRef.current;
    const isInitialMount = !hasMountedRef.current;
    hasMountedRef.current = true;
    prevRoleRef.current = role;

    if (instant) {
      el.style.transition = 'none';
      el.style.willChange = 'auto';
      el.style.boxShadow = '';
      el.style.borderRadius = '';
      el.style.opacity = '';
      if (role === 'foreground') {
        el.style.visibility = 'visible';
        el.style.transform = '';
      } else if (role === 'background' || role === 'buried') {
        el.style.visibility = 'hidden';
        el.style.transform = '';
      } else if (role === 'exiting') {
        el.style.visibility = 'hidden';
        if (!retiredRef.current) {
          retiredRef.current = true;
          onRetired?.(entryId);
        }
      }
      if (scrim) {
        scrim.style.transition = 'none';
        scrim.style.opacity = '0';
      }
      return;
    }

    if (role === 'buried') {
      el.style.transition = 'none';
      el.style.willChange = 'auto';
      el.style.visibility = 'hidden';
      el.style.transform = `translate3d(${-8 * coveredByDirection}%, 0, 0) scale(0.985)`;
      el.style.borderRadius = '12px';
      el.style.boxShadow = '';
      if (scrim) {
        scrim.style.transition = 'none';
        scrim.style.opacity = '0.12';
      }
      return;
    }

    el.style.visibility = 'visible';

    if (role === 'foreground') {
      if (isInitialMount) {
        if (isHome) {
          el.style.transition = 'none';
          el.style.transform = '';
          el.style.borderRadius = '';
          el.style.boxShadow = '';
          el.style.willChange = 'auto';
          if (scrim) {
            scrim.style.transition = 'none';
            scrim.style.opacity = '0';
          }
          return;
        }
        // Forward Push Enter: 100% -> 0 (or -100% -> 0 for left-drawer pages like Sketchpad)
        el.style.willChange = 'transform';
        el.style.transition = 'none';
        el.style.transform = `translate3d(${100 * slideDirection}%, 0, 0)`;
        el.style.borderRadius = '0px';
        el.style.boxShadow = `${-8 * slideDirection}px 0 28px rgba(0, 0, 0, 0.16)`;
        void el.offsetWidth;
        el.style.transition = `transform ${PUSH_MS}ms ${EASE_SPATIAL}, box-shadow ${PUSH_MS}ms ease`;
        el.style.transform = 'translate3d(0, 0, 0)';
        el.style.boxShadow = '0 0 0 rgba(0, 0, 0, 0)';
        settledTimerRef.current = window.setTimeout(() => {
          if (roleRef.current === 'foreground' && layerRef.current) {
            layerRef.current.style.transition = 'none';
            layerRef.current.style.transform = '';
            layerRef.current.style.borderRadius = '';
            layerRef.current.style.boxShadow = '';
            layerRef.current.style.willChange = 'auto';
          }
        }, PUSH_MS + 24);
        return;
      }

      if (prevRole === 'foreground' && el.style.transform) {
        // StrictMode double-invoke recovery: re-arm cleanup if enter/restore transform is still active
        settledTimerRef.current = window.setTimeout(() => {
          if (roleRef.current === 'foreground' && layerRef.current) {
            layerRef.current.style.transition = 'none';
            layerRef.current.style.transform = '';
            layerRef.current.style.borderRadius = '';
            layerRef.current.style.boxShadow = '';
            layerRef.current.style.willChange = 'auto';
          }
        }, PUSH_MS + 24);
      }

      if (prevRole === 'background' || prevRole === 'buried') {
        // Parent Restore on Back Pop: current pose (±8% or partial predictive peek) -> 0
        el.style.willChange = 'transform, border-radius';
        if (!el.style.transform) {
          el.style.transition = 'none';
          el.style.transform = `translate3d(${-8 * lastCoveredDirRef.current}%, 0, 0) scale(0.985)`;
          el.style.borderRadius = '12px';
        }
        void el.offsetWidth;
        el.style.transition = `transform ${POP_MS}ms ${EASE_SPATIAL}, border-radius ${POP_MS}ms ${EASE_SPATIAL}`;
        el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        el.style.borderRadius = '0px';
        el.style.boxShadow = '';
        if (scrim) {
          scrim.style.transition = `opacity ${POP_MS}ms ${EASE_SPATIAL}`;
          scrim.style.opacity = '0';
        }
        settledTimerRef.current = window.setTimeout(() => {
          if (roleRef.current === 'foreground' && layerRef.current) {
            layerRef.current.style.transition = 'none';
            layerRef.current.style.transform = '';
            layerRef.current.style.borderRadius = '';
            layerRef.current.style.boxShadow = '';
            layerRef.current.style.willChange = 'auto';
          }
        }, POP_MS + 24);
      }
      return;
    }

    if (role === 'background') {
      const bgShift = -8 * coveredByDirection;
      if (prevRole === 'foreground') {
        // Foreground covered by a pushed child page: 0 -> ±8%, scale 0.985, 12px radius, 12% scrim
        el.style.willChange = 'transform, border-radius';
        if (!el.style.transform) {
          el.style.transition = 'none';
          el.style.transform = 'translate3d(0, 0, 0) scale(1)';
          el.style.borderRadius = '0px';
          if (scrim) {
            scrim.style.transition = 'none';
            scrim.style.opacity = '0';
          }
        }
        void el.offsetWidth;
        el.style.transition = `transform ${PUSH_MS}ms ${EASE_SPATIAL}, border-radius ${PUSH_MS}ms ${EASE_SPATIAL}`;
        el.style.transform = `translate3d(${bgShift}%, 0, 0) scale(0.985)`;
        el.style.borderRadius = '12px';
        el.style.boxShadow = '';
        if (scrim) {
          scrim.style.transition = `opacity ${PUSH_MS}ms ${EASE_SPATIAL}`;
          scrim.style.opacity = '0.12';
        }
      } else {
        // Restoring from buried -> immediate background behind a returning stack page
        el.style.transition = 'none';
        el.style.willChange = 'transform, border-radius';
        el.style.transform = `translate3d(${bgShift}%, 0, 0) scale(0.985)`;
        el.style.borderRadius = '12px';
        el.style.boxShadow = '';
        if (scrim) {
          scrim.style.transition = 'none';
          scrim.style.opacity = '0.12';
        }
      }
      return;
    }

    if (role === 'exiting') {
      // Back Pop Exit: start from exact current pose (0 or predictive-return handoff) -> ±100%
      el.style.willChange = 'transform, border-radius';
      if (!el.style.transform) {
        const p = handoff?.progress ?? 0;
        el.style.transition = 'none';
        if (p > 0) {
          const tx = 26 * p * slideDirection;
          const scale = 1 - 0.06 * p;
          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;
          el.style.borderRadius = `${(28 * p).toFixed(1)}px`;
          el.style.boxShadow = `${-10 * slideDirection}px 0 32px rgba(0, 0, 0, ${(0.22 * p).toFixed(3)})`;
        } else {
          el.style.transform = 'translate3d(0, 0, 0) scale(1)';
          el.style.borderRadius = '0px';
          el.style.boxShadow = `${-8 * slideDirection}px 0 28px rgba(0, 0, 0, 0.16)`;
        }
      }
      void el.offsetWidth;
      el.style.transition = `transform ${POP_MS}ms ${EASE_SPATIAL}, border-radius ${POP_MS}ms ${EASE_SPATIAL}, box-shadow ${POP_MS}ms ease`;
      el.style.transform = `translate3d(${100 * slideDirection}%, 0, 0) scale(1)`;
      el.style.borderRadius = '0px';
      el.style.boxShadow = `${-4 * slideDirection}px 0 18px rgba(0, 0, 0, 0.04)`;

      const retire = () => {
        if (retiredRef.current) return;
        retiredRef.current = true;
        clearSettledTimer();
        onRetired?.(entryId);
      };

      const onEnd = (e: TransitionEvent) => {
        if (e.target === el && e.propertyName === 'transform') {
          el.removeEventListener('transitionend', onEnd);
          retire();
        }
      };
      el.addEventListener('transitionend', onEnd);
      settledTimerRef.current = window.setTimeout(() => {
        el.removeEventListener('transitionend', onEnd);
        retire();
      }, POP_MS + 48);

      return () => {
        el.removeEventListener('transitionend', onEnd);
      };
    }

    return () => {
      clearSettledTimer();
    };
  }, [role, instant, isHome, slideDirection, coveredByDirection, entryId, handoff, onRetired]);

  // Live 60fps predictive return preview subscription (zero React re-renders)
  useEffect(() => {
    const unsubscribe = subscribePredictiveReturn((pose) => {
      if (instantRef.current) return;
      const el = layerRef.current;
      const scrim = scrimRef.current;
      if (!el) return;
      const r = roleRef.current;

      if (r === 'foreground' && !isHome) {
        const dir = slideDirRef.current;
        if (pose.active || pose.settling) {
          clearSettledTimer();
          const p = Math.max(0, Math.min(1, pose.progress));
          const tx = 26 * p * dir;
          const scale = 1 - 0.06 * p;
          const radius = 28 * p;
          el.style.willChange = 'transform, border-radius';
          el.style.transition = 'none';
          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;
          el.style.borderRadius = `${radius.toFixed(1)}px`;
          el.style.boxShadow = `${-10 * dir}px 0 32px rgba(0, 0, 0, ${(0.22 * p).toFixed(3)})`;
        } else {
          // Gesture finished settling back to rest without committing
          el.style.transition = 'none';
          el.style.transform = '';
          el.style.borderRadius = '';
          el.style.boxShadow = '';
          el.style.willChange = 'auto';
        }
      } else if (r === 'background') {
        const bgShift = -8 * coveredDirRef.current;
        if (pose.active || pose.settling) {
          const p = Math.max(0, Math.min(1, pose.progress));
          const underlay = 1 - p;
          el.style.willChange = 'transform, border-radius';
          el.style.transition = 'none';
          el.style.transform = `translate3d(${(bgShift * underlay).toFixed(3)}%, 0, 0) scale(${(1 - 0.015 * underlay).toFixed(4)})`;
          el.style.borderRadius = `${(12 * underlay).toFixed(1)}px`;
          if (scrim) {
            scrim.style.transition = 'none';
            scrim.style.opacity = (0.12 * underlay).toFixed(4);
          }
        } else {
          // Back at resting covered background pose
          el.style.transition = 'none';
          el.style.transform = `translate3d(${bgShift}%, 0, 0) scale(0.985)`;
          el.style.borderRadius = '12px';
          if (scrim) {
            scrim.style.transition = 'none';
            scrim.style.opacity = '0.12';
          }
        }
      }
    });
    return () => {
      unsubscribe();
    };
  }, [isHome]);

  return (
    <div
      ref={layerRef}
      className={`page-layer is-${role} ${showBackdrop && backgroundUrl ? 'has-backdrop' : ''}`}
      data-page-role={role}
      data-page-name={dest.name}
      data-slide-dir={slideDirection}
      aria-hidden={role !== 'foreground'}
      style={{ zIndex }}
    >
      {showBackdrop && backgroundUrl && (
        <div className={`page-layer-bg ${isSecondaryBackdrop ? 'is-secondary' : ''}`} aria-hidden="true">
          <div
            className="page-layer-bg-img"
            style={{ backgroundImage: `url("${backgroundUrl}")` }}
          />
          <div className="app-bg-scrim" style={{ opacity: bgScrimOpacity }} />
        </div>
      )}
      <PageActiveContext.Provider value={role === 'foreground'}>
        <div className="page-layer-content">{children}</div>
      </PageActiveContext.Provider>
      <div ref={scrimRef} className="page-layer-scrim" aria-hidden="true" />
    </div>
  );
};
