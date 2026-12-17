import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface ReorderOverlayState {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  settling: boolean;
}

export interface UseReorderOptions {
  /** Ordered keys currently displayed in the container */
  keys: string[];
  /** Called whenever the dragged item crosses into another item's slot */
  onMove: (fromKey: string, toKey: string) => void;
  /** Restrict drag & auto-scroll to horizontal axis (e.g. CategoryTabs / single-row PEEK) */
  horizontalOnly?: boolean;
  /** Scrollable viewport element ref for edge auto-scroll */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  /** Disable spring/lift animations in ink-screen mode */
  inkScreen?: boolean;
  /** Optional haptic feedback callback */
  onStep?: () => void;
  /** Called if a long-press finishes without moving past touch slop */
  onStationaryHold?: (key: string, clientX: number, clientY: number) => void;
}

interface ActiveDrag {
  key: string;
  pointerId: number;
  touchId: number | null;
  isTouch: boolean;
  isHandle: boolean;
  startClientX: number;
  startClientY: number;
  currentClientX: number;
  currentClientY: number;
  originLeft: number;
  originTop: number;
  width: number;
  height: number;
  movedPastSlop: boolean;
  didSwap: boolean;
  acceptedRect: { left: number; top: number; right: number; bottom: number } | null;
}

interface PendingDrag {
  key: string;
  pointerId: number;
  touchId: number | null;
  isTouch: boolean;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  isHandle: boolean;
  timer: number | null;
}

/**
 * Mobile-safe, zero-flicker counterpart of KIGTTS ReorderGestures.kt + ReorderDrop.kt:
 *  - Lifts immediately when long-press arms (instant visual & haptic feedback)
 *  - Non-passive `touchmove` `preventDefault()` + touch identifier tracking makes touch drags
 *    100% immune to native horizontal/vertical scroll takeover & Android 400ms `pointercancel`
 *  - Guarded per-element FLIP cleanup timers prevent mid-glide snaps
 *  - Atomic same-frame drop handoff (no 110ms double-alpha crossfade flicker)
 */
export function useReorder({
  keys,
  onMove,
  horizontalOnly = false,
  scrollContainerRef,
  inkScreen = false,
  onStep,
  onStationaryHold,
}: UseReorderOptions) {
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const flipTimersRef = useRef<WeakMap<HTMLElement, number>>(new WeakMap());
  const activeRef = useRef<ActiveDrag | null>(null);
  const pendingRef = useRef<PendingDrag | null>(null);
  const lastTouchRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const suppressContextUntilRef = useRef(0);
  const rafScrollRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);

  const [overlay, setOverlay] = useState<ReorderOverlayState | null>(null);

  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  const onHoldRef = useRef(onStationaryHold);
  onHoldRef.current = onStationaryHold;
  const inkRef = useRef(inkScreen);
  inkRef.current = inkScreen;
  const horizRef = useRef(horizontalOnly);
  horizRef.current = horizontalOnly;

  const registerItem = useCallback((key: string) => {
    return (el: HTMLElement | null) => {
      if (el) itemRefs.current.set(key, el);
      else itemRefs.current.delete(key);
    };
  }, []);

  // FLIP animation: whenever `keys` order changes after a snapshot, glide all moved neighbors!
  useLayoutEffect(() => {
    const prev = prevRectsRef.current;
    if (prev.size === 0) return;
    prevRectsRef.current = new Map();

    if (inkRef.current) return;

    const activeKey = activeRef.current?.key;
    for (const [k, el] of itemRefs.current.entries()) {
      if (k === activeKey) continue;
      const before = prev.get(k);
      if (!before) continue;
      const after = el.getBoundingClientRect();
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

      const prevTimer = flipTimersRef.current.get(el);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
      }

      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      // Force layout commit so the subsequent transition glides cleanly
      void el.offsetWidth;
      el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0)';
      const tid = window.setTimeout(() => {
        if (flipTimersRef.current.get(el) === tid) {
          flipTimersRef.current.delete(el);
          el.style.transition = '';
          el.style.transform = '';
        }
      }, 235);
      flipTimersRef.current.set(el, tid);
    }
  }, [keys]);

  const snapshotRects = () => {
    const map = new Map<string, DOMRect>();
    for (const [k, el] of itemRefs.current.entries()) {
      map.set(k, el.getBoundingClientRect());
    }
    prevRectsRef.current = map;
  };

  const checkHit = useCallback(() => {
    const dr = activeRef.current;
    if (!dr) return;
    const px = dr.currentClientX;
    const py = dr.currentClientY;

    if (
      dr.acceptedRect &&
      px >= dr.acceptedRect.left &&
      px <= dr.acceptedRect.right &&
      py >= dr.acceptedRect.top &&
      py <= dr.acceptedRect.bottom
    ) {
      return;
    }

    for (const [candidateKey, el] of itemRefs.current.entries()) {
      if (candidateKey === dr.key) continue;
      const rect = el.getBoundingClientRect();
      const inside = horizRef.current
        ? px >= rect.left && px <= rect.right
        : px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
      if (inside) {
        const pad = Math.min(rect.width, rect.height) * 0.08;
        dr.acceptedRect = {
          left: rect.left - pad,
          top: rect.top - pad,
          right: rect.right + pad,
          bottom: rect.bottom + pad,
        };
        dr.didSwap = true;
        dr.movedPastSlop = true;
        snapshotRects();
        onMoveRef.current(dr.key, candidateKey);
        onStepRef.current?.();
        return;
      }
    }
  }, []);

  const stopAutoScroll = () => {
    if (rafScrollRef.current !== null) {
      cancelAnimationFrame(rafScrollRef.current);
      rafScrollRef.current = null;
    }
  };

  const startAutoScroll = useCallback(() => {
    stopAutoScroll();
    const tick = () => {
      const dr = activeRef.current;
      const scroller = scrollContainerRef?.current;
      if (!dr || !scroller) {
        rafScrollRef.current = null;
        return;
      }
      const rect = scroller.getBoundingClientRect();
      const edge = 48;
      let delta = 0;
      if (horizRef.current) {
        if (dr.currentClientX < rect.left + edge) {
          delta = -Math.min(edge, rect.left + edge - dr.currentClientX) / 4;
        } else if (dr.currentClientX > rect.right - edge) {
          delta = Math.min(edge, dr.currentClientX - (rect.right - edge)) / 4;
        }
        if (delta !== 0) {
          const prev = scroller.scrollLeft;
          scroller.scrollLeft += delta;
          const moved = scroller.scrollLeft - prev;
          if (moved !== 0 && dr.acceptedRect) {
            dr.acceptedRect.left -= moved;
            dr.acceptedRect.right -= moved;
          }
          checkHit();
        }
      } else {
        if (dr.currentClientY < rect.top + edge) {
          delta = -Math.min(edge, rect.top + edge - dr.currentClientY) / 4;
        } else if (dr.currentClientY > rect.bottom - edge) {
          delta = Math.min(edge, dr.currentClientY - (rect.bottom - edge)) / 4;
        }
        if (delta !== 0) {
          const prev = scroller.scrollTop;
          scroller.scrollTop += delta;
          const moved = scroller.scrollTop - prev;
          if (moved !== 0 && dr.acceptedRect) {
            dr.acceptedRect.top -= moved;
            dr.acceptedRect.bottom -= moved;
          }
          checkHit();
        }
      }
      rafScrollRef.current = requestAnimationFrame(tick);
    };
    rafScrollRef.current = requestAnimationFrame(tick);
  }, [checkHit, scrollContainerRef]);

  const beginActiveDrag = useCallback(
    (
      key: string,
      pointerId: number,
      touchId: number | null,
      isTouch: boolean,
      isHandle: boolean,
      startX: number,
      startY: number,
      curX: number,
      curY: number,
      initialMoved = false,
    ) => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      const el = itemRefs.current.get(key);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const dr: ActiveDrag = {
        key,
        pointerId,
        touchId,
        isTouch,
        isHandle,
        startClientX: startX,
        startClientY: startY,
        currentClientX: curX,
        currentClientY: curY,
        originLeft: rect.left,
        originTop: rect.top,
        width: rect.width,
        height: rect.height,
        movedPastSlop: initialMoved || isHandle,
        didSwap: false,
        acceptedRect: null,
      };
      activeRef.current = dr;
      document.documentElement.dataset.kigttsReordering = 'true';
      const dx = curX - startX;
      const dy = horizRef.current ? 0 : curY - startY;
      setOverlay({
        key,
        x: rect.left + dx,
        y: rect.top + dy,
        width: rect.width,
        height: rect.height,
        settling: false,
      });
      onStepRef.current?.();
      startAutoScroll();
      if (initialMoved || isHandle) {
        checkHit();
      }
    },
    [checkHit, startAutoScroll],
  );

  const updateActivePosition = useCallback(
    (clientX: number, clientY: number) => {
      const dr = activeRef.current;
      if (!dr) return;
      dr.currentClientX = clientX;
      dr.currentClientY = clientY;
      const dx = clientX - dr.startClientX;
      const dy = horizRef.current ? 0 : clientY - dr.startClientY;
      if (!dr.movedPastSlop && Math.hypot(dx, dy) > 8) {
        dr.movedPastSlop = true;
      }
      setOverlay((cur) =>
        cur && !cur.settling
          ? { ...cur, x: dr.originLeft + dx, y: dr.originTop + dy }
          : cur,
      );
      if (dr.movedPastSlop) {
        checkHit();
      }
    },
    [checkHit],
  );

  const finishDrag = useCallback((cancelled = false) => {
    stopAutoScroll();
    const dr = activeRef.current;
    if (!dr) return;
    activeRef.current = null;
    delete document.documentElement.dataset.kigttsReordering;
    suppressClickUntilRef.current = performance.now() + 320;
    suppressContextUntilRef.current = performance.now() + 450;

    // Stationary long-press release (didn't move or swap) -> open context menu if caller wants one
    if (!cancelled && !dr.isHandle && !dr.movedPastSlop && !dr.didSwap && onHoldRef.current) {
      setOverlay(null);
      onHoldRef.current(dr.key, dr.currentClientX, dr.currentClientY);
      return;
    }

    const targetEl = itemRefs.current.get(dr.key);
    if (!targetEl || inkRef.current) {
      setOverlay(null);
      return;
    }

    const prevTimer = flipTimersRef.current.get(targetEl);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      flipTimersRef.current.delete(targetEl);
    }
    targetEl.style.transition = '';
    targetEl.style.transform = '';

    const dest = targetEl.getBoundingClientRect();
    const alreadyAligned =
      Math.abs(dr.originLeft + (dr.currentClientX - dr.startClientX) - dest.left) < 1 &&
      Math.abs(dr.originTop + (horizRef.current ? 0 : dr.currentClientY - dr.startClientY) - dest.top) < 1 &&
      !dr.didSwap;

    setOverlay({
      key: dr.key,
      x: dest.left,
      y: dest.top,
      width: dest.width,
      height: dest.height,
      settling: true,
    });

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    // Atomic single-frame handoff after the 180ms glide & shadow settle finish -> zero double-alpha flicker!
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      setOverlay((cur) => (cur && cur.key === dr.key ? null : cur));
    }, alreadyAligned ? 110 : 185);
  }, []);

  useEffect(() => {
    const onWindowTouchStart = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (t) {
        lastTouchRef.current = { id: t.identifier, x: t.clientX, y: t.clientY, time: performance.now() };
      }
      // If a pending touch entry was created just before/after touchstart without a touchId, bind it
      const p = pendingRef.current;
      if (p && p.isTouch && p.touchId === null && t) {
        p.touchId = t.identifier;
      }
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      const p = pendingRef.current;
      if (p && p.isTouch) {
        let touch: Touch | null = null;
        for (let i = 0; i < e.touches.length; i++) {
          const cand = e.touches[i];
          if (p.touchId === null || cand.identifier === p.touchId) {
            touch = cand;
            break;
          }
        }
        if (!touch) return;
        p.lastX = touch.clientX;
        p.lastY = touch.clientY;
        const dist = Math.hypot(touch.clientX - p.startX, touch.clientY - p.startY);
        if (p.isHandle) {
          if (e.cancelable) e.preventDefault();
          if (dist > 5) {
            const snap = p;
            pendingRef.current = null;
            beginActiveDrag(
              snap.key,
              snap.pointerId,
              touch.identifier,
              true,
              true,
              snap.startX,
              snap.startY,
              touch.clientX,
              touch.clientY,
              true,
            );
          }
          return;
        }
        // Before long-press timer fires: allow natural scroll/swipe if finger moves > 9px
        if (dist > 9) {
          if (p.timer) clearTimeout(p.timer);
          pendingRef.current = null;
        }
        return;
      }

      const dr = activeRef.current;
      if (!dr || !dr.isTouch) return;
      // Block native scrolling/pull-to-refresh/edge gestures while actively reordering!
      if (e.cancelable) e.preventDefault();
      let touch: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        const cand = e.touches[i];
        if (dr.touchId === null || cand.identifier === dr.touchId) {
          touch = cand;
          break;
        }
      }
      if (!touch) return;
      updateActivePosition(touch.clientX, touch.clientY);
    };

    const onWindowTouchEnd = (e: TouchEvent) => {
      const p = pendingRef.current;
      if (p && p.isTouch) {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (p.touchId === null || t.identifier === p.touchId) {
            if (p.timer) clearTimeout(p.timer);
            pendingRef.current = null;
            delete document.documentElement.dataset.kigttsReordering;
            break;
          }
        }
      }

      const dr = activeRef.current;
      if (dr && dr.isTouch) {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (dr.touchId === null || t.identifier === dr.touchId) {
            finishDrag(e.type === 'touchcancel');
            break;
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      // Real touch gestures with a live touchId are driven exclusively by non-passive touch events above (immune to pointercancel!)
      if (e.pointerType === 'touch' && (pendingRef.current?.touchId != null || activeRef.current?.touchId != null)) return;

      const pending = pendingRef.current;
      if (pending && pending.touchId === null && e.pointerId === pending.pointerId) {
        pending.lastX = e.clientX;
        pending.lastY = e.clientY;
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (pending.isHandle) {
          if (dist > 5) {
            const p = pending;
            pendingRef.current = null;
            beginActiveDrag(
              p.key,
              p.pointerId,
              null,
              p.isTouch,
              true,
              p.startX,
              p.startY,
              e.clientX,
              e.clientY,
              true,
            );
          }
          return;
        }
        if (dist > 8) {
          if (pending.timer) clearTimeout(pending.timer);
          pendingRef.current = null;
        }
        return;
      }

      const dr = activeRef.current;
      if (!dr || dr.touchId !== null || e.pointerId !== dr.pointerId) return;
      updateActivePosition(e.clientX, e.clientY);
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        // Ignore spurious Android 400ms pointercancel during an active real touch drag (handled by touchend/touchcancel)
        if (activeRef.current?.touchId != null || pendingRef.current?.touchId != null) {
          return;
        }
      }

      const pending = pendingRef.current;
      if (pending && pending.touchId === null && e.pointerId === pending.pointerId) {
        if (pending.timer) clearTimeout(pending.timer);
        pendingRef.current = null;
        delete document.documentElement.dataset.kigttsReordering;
        return;
      }

      const dr = activeRef.current;
      if (dr && dr.touchId === null && e.pointerId === dr.pointerId) {
        finishDrag(e.type === 'pointercancel');
      }
    };

    const onContextMenuCapture = (e: MouseEvent) => {
      if (
        activeRef.current !== null ||
        pendingRef.current !== null ||
        performance.now() < suppressContextUntilRef.current
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onDragScrollStart = () => {
      const pending = pendingRef.current;
      if (pending && !pending.isHandle) {
        if (pending.timer) clearTimeout(pending.timer);
        pendingRef.current = null;
      }
    };

    window.addEventListener('touchstart', onWindowTouchStart, { capture: true, passive: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUpOrCancel);
    window.addEventListener('pointercancel', onPointerUpOrCancel);
    window.addEventListener('contextmenu', onContextMenuCapture, { capture: true });
    window.addEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    return () => {
      window.removeEventListener('touchstart', onWindowTouchStart, { capture: true });
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchEnd);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      window.removeEventListener('contextmenu', onContextMenuCapture, { capture: true });
      window.removeEventListener('kigtts:drag-scroll-start', onDragScrollStart);
      if (pendingRef.current?.timer) clearTimeout(pendingRef.current.timer);
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      delete document.documentElement.dataset.kigttsReordering;
      stopAutoScroll();
    };
  }, [beginActiveDrag, finishDrag, updateActivePosition]);

  const resolveRecentTouchId = (x: number, y: number): number | null => {
    const lt = lastTouchRef.current;
    if (lt && performance.now() - lt.time < 120 && Math.hypot(lt.x - x, lt.y - y) < 36) {
      return lt.id;
    }
    return null;
  };

  const startHandleDrag = useCallback((key: string, e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    if (e.pointerType !== 'touch') {
      e.preventDefault();
    }
    if (pendingRef.current?.timer) clearTimeout(pendingRef.current.timer);
    const isTouch = e.pointerType === 'touch';
    pendingRef.current = {
      key,
      pointerId: e.pointerId,
      touchId: isTouch ? resolveRecentTouchId(e.clientX, e.clientY) : null,
      isTouch,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      isHandle: true,
      timer: null,
    };
  }, []);

  const startLongPressDrag = useCallback(
    (key: string, e: React.PointerEvent, delayMs = 300) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (pendingRef.current?.timer) clearTimeout(pendingRef.current.timer);
      const isTouch = e.pointerType === 'touch';
      const entry: PendingDrag = {
        key,
        pointerId: e.pointerId,
        touchId: isTouch ? resolveRecentTouchId(e.clientX, e.clientY) : null,
        isTouch,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        isHandle: false,
        timer: null,
      };
      entry.timer = window.setTimeout(() => {
        if (pendingRef.current !== entry) return;
        pendingRef.current = null;
        // Lift immediately when long-press arms -> instant visual lift + non-passive touch lock!
        beginActiveDrag(
          entry.key,
          entry.pointerId,
          entry.touchId,
          entry.isTouch,
          false,
          entry.startX,
          entry.startY,
          entry.lastX,
          entry.lastY,
          false,
        );
      }, delayMs);
      pendingRef.current = entry;
    },
    [beginActiveDrag],
  );

  const shouldSuppressClick = useCallback(() => {
    return activeRef.current !== null || performance.now() < suppressClickUntilRef.current;
  }, []);

  return {
    registerItem,
    overlay,
    isHiddenSlot: (key: string) => overlay !== null && overlay.key === key,
    startHandleDrag,
    startLongPressDrag,
    shouldSuppressClick,
  };
}
