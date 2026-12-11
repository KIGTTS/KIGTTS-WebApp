import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface ReorderOverlayState {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  settling: boolean;
  landed: boolean;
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
  startClientX: number;
  startClientY: number;
  currentClientX: number;
  currentClientY: number;
  originLeft: number;
  originTop: number;
  width: number;
  height: number;
  acceptedRect: { left: number; top: number; right: number; bottom: number } | null;
}

/**
 * Exact web counterpart of KIGTTS 1.0.2 ReorderGestures.kt + ReorderDrop.kt +
 * Modifier.animateItem():
 *  - Pointer-driven lifted floating card overlay (scale 1.02 + 8dp shadow)
 *  - Real-time FLIP neighbor gliding with 8% hysteresis (acceptedSlot)
 *  - 48px edge auto-scroll during drag
 *  - 180ms smooth drop landing back into destination slot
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
  const activeRef = useRef<ActiveDrag | null>(null);
  const pendingRef = useRef<{
    key: string;
    pointerId: number;
    startX: number;
    startY: number;
    isHandle: boolean;
    longPressReady: boolean;
    timer: number | null;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const rafScrollRef = useRef<number | null>(null);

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

      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      // Force layout commit so the subsequent transition glides cleanly
      void el.offsetWidth;
      el.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0)';
      const cleanup = () => {
        el.style.transition = '';
        el.style.transform = '';
      };
      window.setTimeout(cleanup, 250);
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
    (key: string, pointerId: number, startX: number, startY: number, curX: number, curY: number) => {
      const el = itemRefs.current.get(key);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const dr: ActiveDrag = {
        key,
        pointerId,
        startClientX: startX,
        startClientY: startY,
        currentClientX: curX,
        currentClientY: curY,
        originLeft: rect.left,
        originTop: rect.top,
        width: rect.width,
        height: rect.height,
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
        landed: false,
      });
      onStepRef.current?.();
      startAutoScroll();
      checkHit();
    },
    [checkHit, startAutoScroll],
  );

  const finishDrag = useCallback(() => {
    stopAutoScroll();
    const dr = activeRef.current;
    if (!dr) return;
    activeRef.current = null;
    delete document.documentElement.dataset.kigttsReordering;
    suppressClickUntilRef.current = performance.now() + 260;

    const targetEl = itemRefs.current.get(dr.key);
    if (!targetEl || inkRef.current) {
      setOverlay(null);
      return;
    }

    targetEl.style.transition = '';
    targetEl.style.transform = '';
    const dest = targetEl.getBoundingClientRect();
    setOverlay({
      key: dr.key,
      x: dest.left,
      y: dest.top,
      width: dest.width,
      height: dest.height,
      settling: true,
      landed: false,
    });

    // Deterministic 180ms drop landing -> reveal underlying slot -> fade overlay (ReorderDrop.kt)
    window.setTimeout(() => {
      setOverlay((cur) => (cur && cur.key === dr.key ? { ...cur, landed: true } : cur));
      window.setTimeout(() => {
        setOverlay((cur) => (cur && cur.key === dr.key ? null : cur));
      }, 110);
    }, 185);
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingRef.current;
      if (pending && e.pointerId === pending.pointerId) {
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        const dist = horizRef.current ? Math.abs(dx) : Math.hypot(dx, dy);

        if (pending.isHandle) {
          if (dist > 6) {
            const p = pending;
            pendingRef.current = null;
            beginActiveDrag(p.key, p.pointerId, p.startX, p.startY, e.clientX, e.clientY);
          }
          return;
        }

        // Long-press mode
        if (!pending.longPressReady) {
          if (dist > 6) {
            if (pending.timer) clearTimeout(pending.timer);
            pendingRef.current = null;
          }
        } else if (dist > 7) {
          const p = pending;
          pendingRef.current = null;
          beginActiveDrag(p.key, p.pointerId, p.startX, p.startY, e.clientX, e.clientY);
        }
        return;
      }

      const dr = activeRef.current;
      if (!dr || e.pointerId !== dr.pointerId) return;
      dr.currentClientX = e.clientX;
      dr.currentClientY = e.clientY;
      const dx = e.clientX - dr.startClientX;
      const dy = horizRef.current ? 0 : e.clientY - dr.startClientY;
      setOverlay((cur) =>
        cur && !cur.settling
          ? { ...cur, x: dr.originLeft + dx, y: dr.originTop + dy }
          : cur,
      );
      checkHit();
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      const pending = pendingRef.current;
      if (pending && e.pointerId === pending.pointerId) {
        if (pending.timer) clearTimeout(pending.timer);
        const wasLongHold = !pending.isHandle && pending.longPressReady;
        const heldKey = pending.key;
        pendingRef.current = null;
        delete document.documentElement.dataset.kigttsReordering;
        if (wasLongHold && e.type === 'pointerup' && onHoldRef.current) {
          suppressClickUntilRef.current = performance.now() + 260;
          onHoldRef.current(heldKey, e.clientX, e.clientY);
        }
        return;
      }

      const dr = activeRef.current;
      if (dr && e.pointerId === dr.pointerId) {
        finishDrag();
      }
    };

    const onDragScrollStart = () => {
      const pending = pendingRef.current;
      if (pending && !pending.isHandle && !pending.longPressReady) {
        if (pending.timer) clearTimeout(pending.timer);
        pendingRef.current = null;
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUpOrCancel);
    window.addEventListener('pointercancel', onPointerUpOrCancel);
    window.addEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      window.removeEventListener('kigtts:drag-scroll-start', onDragScrollStart);
      delete document.documentElement.dataset.kigttsReordering;
      stopAutoScroll();
    };
  }, [beginActiveDrag, checkHit, finishDrag]);

  const startHandleDrag = useCallback((key: string, e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    if (pendingRef.current?.timer) clearTimeout(pendingRef.current.timer);
    pendingRef.current = {
      key,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      isHandle: true,
      longPressReady: true,
      timer: null,
    };
  }, []);

  const startLongPressDrag = useCallback((key: string, e: React.PointerEvent, delayMs = 340) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (pendingRef.current?.timer) clearTimeout(pendingRef.current.timer);
    const entry = {
      key,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      isHandle: false,
      longPressReady: false,
      timer: null as number | null,
    };
    entry.timer = window.setTimeout(() => {
      if (pendingRef.current === entry) {
        entry.longPressReady = true;
        document.documentElement.dataset.kigttsReordering = 'true';
        onStepRef.current?.();
      }
    }, delayMs);
    pendingRef.current = entry;
  }, []);

  const shouldSuppressClick = useCallback(() => {
    return activeRef.current !== null || performance.now() < suppressClickUntilRef.current;
  }, []);

  return {
    registerItem,
    overlay,
    isHiddenSlot: (key: string) => overlay !== null && overlay.key === key && !overlay.landed,
    startHandleDrag,
    startLongPressDrag,
    shouldSuppressClick,
  };
}
