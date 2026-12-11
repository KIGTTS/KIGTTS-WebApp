// Global mobile-style mouse drag-to-scroll with kinetic inertial glide.
// - Activates ONLY for primary mouse button (`pointerType === 'mouse'`, `button === 0`).
// - Respects `touch-action: none`, form inputs, sliders, canvases (unless opted in),
//   native scrollbars, and active reorder gestures (`data-kigtts-reordering="true"`).
// - Suppresses accidental `click` after dragging >= 6px, and prevents ghost `dragstart`.

const SLOP_PX = 6;
const DECEL_TIME_CONSTANT_MS = 325;
const MIN_GLIDE_VELOCITY = 0.08; // px/ms (80 px/s)
const STOP_GLIDE_VELOCITY = 0.02; // px/ms (20 px/s)
const MAX_GLIDE_VELOCITY = 3.5; // px/ms

const EXCLUDED_SELECTOR = [
  'input',
  'textarea',
  'select',
  'option',
  '[contenteditable="true"]',
  '[draggable="true"]',
  '[role="slider"]',
  '[role="scrollbar"]',
  '[data-no-drag-scroll="true"]',
  'canvas:not([data-allow-drag-scroll="true"])',
].join(',');

interface Sample {
  pos: number;
  time: number;
}

interface Candidates {
  elY: HTMLElement | null;
  elX: HTMLElement | null;
}

function isScrollableOverflow(val: string): boolean {
  return val === 'auto' || val === 'scroll' || val === 'overlay';
}

function isOnVerticalScrollbar(el: HTMLElement, clientX: number): boolean {
  const rect = el.getBoundingClientRect();
  const scrollbarW = el.offsetWidth - el.clientWidth - el.clientLeft;
  return scrollbarW > 2 && clientX >= rect.left + el.clientLeft + el.clientWidth;
}

function isOnHorizontalScrollbar(el: HTMLElement, clientY: number): boolean {
  const rect = el.getBoundingClientRect();
  const scrollbarH = el.offsetHeight - el.clientHeight - el.clientTop;
  return scrollbarH > 2 && clientY >= rect.top + el.clientTop + el.clientHeight;
}

function findScrollableAncestors(target: Element, clientX: number, clientY: number): Candidates | null {
  if (target.closest(EXCLUDED_SELECTOR)) return null;

  let elY: HTMLElement | null = null;
  let elX: HTMLElement | null = null;
  let cur: Element | null = target;

  while (cur && cur !== document.documentElement) {
    if (cur instanceof HTMLElement) {
      const style = window.getComputedStyle(cur);
      // Mirror real mobile browsers: `touch-action: none` means this element owns pointer drags
      if (style.touchAction === 'none') {
        if (!elY && !elX) return null;
        break;
      }

      if (!elY && isScrollableOverflow(style.overflowY) && cur.scrollHeight > cur.clientHeight + 1) {
        if (isOnVerticalScrollbar(cur, clientX)) return null;
        elY = cur;
      }
      if (!elX && isScrollableOverflow(style.overflowX) && cur.scrollWidth > cur.clientWidth + 1) {
        if (isOnHorizontalScrollbar(cur, clientY)) return null;
        elX = cur;
      }
      if (elY && elX) break;
    }
    cur = cur.parentElement;
  }

  if (!elY && !elX) return null;
  return { elY, elX };
}

function isReducedMotionOrInk(): boolean {
  if (document.documentElement.dataset.inkScreen === 'true') return true;
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

export function installMouseDragScroll(): () => void {
  let momentumRaf: number | null = null;
  let clickSuppressCleanup: (() => void) | null = null;

  const stopMomentum = () => {
    if (momentumRaf !== null) {
      cancelAnimationFrame(momentumRaf);
      momentumRaf = null;
    }
  };

  const clearClickSuppress = () => {
    if (clickSuppressCleanup) {
      clickSuppressCleanup();
      clickSuppressCleanup = null;
    }
  };

  const armClickSuppress = () => {
    clearClickSuppress();
    const block = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      clearClickSuppress();
    };
    const timer = window.setTimeout(clearClickSuppress, 90);
    window.addEventListener('click', block, { capture: true });
    clickSuppressCleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('click', block, { capture: true });
    };
  };

  let session: {
    pointerId: number;
    startX: number;
    startY: number;
    elY: HTMLElement | null;
    elX: HTMLElement | null;
    lockedAxis: 'x' | 'y' | null;
    lockedEl: HTMLElement | null;
    lockOriginClient: number;
    lockStartScroll: number;
    prevScrollBehavior: string;
    samples: Sample[];
  } | null = null;

  const startMomentum = (el: HTMLElement, axis: 'x' | 'y', initialVel: number) => {
    stopMomentum();
    if (isReducedMotionOrInk()) return;
    let vel = Math.max(-MAX_GLIDE_VELOCITY, Math.min(MAX_GLIDE_VELOCITY, initialVel));
    if (Math.abs(vel) < MIN_GLIDE_VELOCITY) return;

    let lastTime = performance.now();
    let accum = axis === 'y' ? el.scrollTop : el.scrollLeft;

    const tick = (now: number) => {
      const dt = Math.max(1, Math.min(34, now - lastTime));
      lastTime = now;

      vel *= Math.exp(-dt / DECEL_TIME_CONSTANT_MS);
      if (Math.abs(vel) < STOP_GLIDE_VELOCITY) {
        momentumRaf = null;
        return;
      }

      const prev = axis === 'y' ? el.scrollTop : el.scrollLeft;
      accum -= vel * dt;
      if (axis === 'y') {
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        if (accum <= 0 || accum >= max) {
          el.scrollTop = Math.max(0, Math.min(max, accum));
          momentumRaf = null;
          return;
        }
        el.scrollTop = accum;
        if (Math.abs(accum - prev) >= 1 && el.scrollTop === prev) {
          momentumRaf = null;
          return;
        }
      } else {
        const max = Math.max(0, el.scrollWidth - el.clientWidth);
        if (accum <= 0 || accum >= max) {
          el.scrollLeft = Math.max(0, Math.min(max, accum));
          momentumRaf = null;
          return;
        }
        el.scrollLeft = accum;
        if (Math.abs(accum - prev) >= 1 && el.scrollLeft === prev) {
          momentumRaf = null;
          return;
        }
      }

      momentumRaf = requestAnimationFrame(tick);
    };

    momentumRaf = requestAnimationFrame(tick);
  };

  const cleanupSession = (applyMomentum: boolean) => {
    if (!session) return;
    const s = session;
    session = null;

    if (s.lockedEl && s.lockedAxis) {
      s.lockedEl.style.scrollBehavior = s.prevScrollBehavior;
      document.documentElement.classList.remove('is-mouse-drag-scrolling');
      armClickSuppress();

      if (applyMomentum && s.samples.length >= 2) {
        const now = performance.now();
        const latest = s.samples[s.samples.length - 1];
        if (now - latest.time <= 110) {
          // Find oldest sample within 110ms window for smooth velocity estimate
          let oldest = s.samples[0];
          for (let i = s.samples.length - 2; i >= 0; i--) {
            if (latest.time - s.samples[i].time <= 110) {
              oldest = s.samples[i];
            } else {
              break;
            }
          }
          const dt = latest.time - oldest.time;
          if (dt >= 8) {
            const vel = (latest.pos - oldest.pos) / dt;
            startMomentum(s.lockedEl, s.lockedAxis, vel);
          }
        }
      }
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    // Stop any running momentum glide immediately when user interacts again
    stopMomentum();

    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (document.documentElement.dataset.kigttsReordering === 'true') return;
    if (!(e.target instanceof Element)) return;

    const candidates = findScrollableAncestors(e.target, e.clientX, e.clientY);
    if (!candidates) return;

    session = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      elY: candidates.elY,
      elX: candidates.elX,
      lockedAxis: null,
      lockedEl: null,
      lockOriginClient: 0,
      lockStartScroll: 0,
      prevScrollBehavior: '',
      samples: [],
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!session || e.pointerId !== session.pointerId) return;
    if (e.buttons === 0 || document.documentElement.dataset.kigttsReordering === 'true') {
      cleanupSession(false);
      return;
    }

    const dx = e.clientX - session.startX;
    const dy = e.clientY - session.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!session.lockedAxis) {
      if (Math.hypot(dx, dy) < SLOP_PX) return;

      let axis: 'x' | 'y' | null = null;
      let targetEl: HTMLElement | null = null;

      if (session.elX && session.elY) {
        if (absX >= absY) {
          axis = 'x';
          targetEl = session.elX;
        } else {
          axis = 'y';
          targetEl = session.elY;
        }
      } else if (session.elX) {
        if (absX >= 5 && absX >= absY * 0.5) {
          axis = 'x';
          targetEl = session.elX;
        } else if (absY > 14 && absY > absX * 2) {
          session = null;
          return;
        } else {
          return;
        }
      } else if (session.elY) {
        if (absY >= 5 && absY >= absX * 0.5) {
          axis = 'y';
          targetEl = session.elY;
        } else if (absX > 14 && absX > absY * 2) {
          session = null;
          return;
        } else {
          return;
        }
      }

      if (!axis || !targetEl) return;

      session.lockedAxis = axis;
      session.lockedEl = targetEl;
      session.lockOriginClient = axis === 'y' ? e.clientY : e.clientX;
      session.lockStartScroll = axis === 'y' ? targetEl.scrollTop : targetEl.scrollLeft;
      session.prevScrollBehavior = targetEl.style.scrollBehavior;
      targetEl.style.scrollBehavior = 'auto';
      session.samples = [{ pos: session.lockOriginClient, time: performance.now() }];

      document.documentElement.classList.add('is-mouse-drag-scrolling');
      window.getSelection()?.removeAllRanges();
      window.dispatchEvent(new CustomEvent('kigtts:drag-scroll-start'));
    }

    if (session.lockedAxis && session.lockedEl) {
      const clientPos = session.lockedAxis === 'y' ? e.clientY : e.clientX;
      const delta = clientPos - session.lockOriginClient;
      if (session.lockedAxis === 'y') {
        session.lockedEl.scrollTop = session.lockStartScroll - delta;
      } else {
        session.lockedEl.scrollLeft = session.lockStartScroll - delta;
      }

      const now = performance.now();
      session.samples.push({ pos: clientPos, time: now });
      if (session.samples.length > 8) {
        session.samples.shift();
      }
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!session || e.pointerId !== session.pointerId) return;
    cleanupSession(true);
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (!session || e.pointerId !== session.pointerId) return;
    cleanupSession(false);
  };

  const onBlur = () => {
    cleanupSession(false);
    stopMomentum();
  };

  const onWheel = () => {
    stopMomentum();
  };

  const onDragStart = (e: DragEvent) => {
    if (session) {
      e.preventDefault();
    }
  };

  // Bubble phase for pointerdown so child handlers calling e.preventDefault() run first
  window.addEventListener('pointerdown', onPointerDown, false);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('pointercancel', onPointerCancel, { passive: true });
  window.addEventListener('blur', onBlur);
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('dragstart', onDragStart, { capture: true });

  return () => {
    cleanupSession(false);
    stopMomentum();
    clearClickSuppress();
    window.removeEventListener('pointerdown', onPointerDown, false);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('dragstart', onDragStart, { capture: true });
  };
}
