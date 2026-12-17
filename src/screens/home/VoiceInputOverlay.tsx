// Exact 1:1 Web port of native Android KIGTTS hold-to-talk voice input:
// - `VoiceInputSurface.kt` (translucent scrim + auto-scrolling live transcript + submitting badge)
// - `VoiceInputReleaseZones.kt` (READ / CANCEL / CONTINUOUS concentric arcs + bottom SEND arc)
// - `VoiceArcLayout.kt` + `VoiceReleaseShapes.kt` + `VoiceArcLabel.kt` (annular circular fillets + tangent-curved labels)
// - `VoiceInputGestureState.kt` + `VoiceInputGestures.kt` (retains initiating touch across overlay mount)

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import { SymbolIcon } from '../../components/BrandMark';
import { registerBackHandler } from '../../utils/backNavigation';

export type VoiceReleaseTarget = 'SEND' | 'READ' | 'CANCEL' | 'CONTINUOUS';

export interface VoiceHoldAnchor {
  clientX: number;
  clientY: number;
  isTouch: boolean;
  touchId: number | null;
  pointerId: number | null;
}

interface Pt {
  x: number;
  y: number;
}

interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface VoiceArcPose {
  center: Pt;
  radius: number;
  start: number;
  end: number;
  thickness: number;
  bounds: RectBox;
}

interface VoiceArcCurve {
  center: Pt;
  radius: number;
  from: number;
  sweep: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Exact port of `VoiceArcLayout.kt` `voiceArcCurves()` */
function voiceArcCurves(pose: VoiceArcPose, roundness: number): VoiceArcCurve[] {
  const half = pose.thickness / 2;
  const corner = clamp(half * roundness, 0.01, half);
  const outer = pose.radius + half;
  const inner = pose.radius - half;
  const start = pose.start - Math.asin(clamp(half / pose.radius, -1, 1));
  const end = pose.end + Math.asin(clamp(half / pose.radius, -1, 1));
  const outerAngle = Math.asin(clamp(corner / Math.max(0.01, outer - corner), -1, 1));
  const innerAngle = Math.asin(clamp(corner / Math.max(0.01, inner + corner), -1, 1));
  const quarter = Math.PI / 2;
  const radial = (r: number, a: number): Pt => ({
    x: pose.center.x + r * Math.cos(a),
    y: pose.center.y + r * Math.sin(a),
  });

  return [
    { center: pose.center, radius: outer, from: start + outerAngle, sweep: end - start - 2 * outerAngle },
    { center: radial(outer - corner, end - outerAngle), radius: corner, from: end - outerAngle, sweep: quarter + outerAngle },
    { center: radial(inner + corner, end - innerAngle), radius: corner, from: end + quarter, sweep: quarter - innerAngle },
    { center: pose.center, radius: inner, from: end - innerAngle, sweep: start - end + 2 * innerAngle },
    { center: radial(inner + corner, start + innerAngle), radius: corner, from: start + innerAngle + 2 * quarter, sweep: quarter - innerAngle },
    { center: radial(outer - corner, start + outerAngle), radius: corner, from: start - quarter, sweep: quarter + outerAngle },
  ];
}

/** Exact port of `VoiceArcLayout.kt` `voiceArcPoses()` */
function voiceArcPoses(length: number, weights: number[]): VoiceArcPose[] {
  const safeLen = Math.max(200, length);
  const radius = safeLen * 1.35;
  const center: Pt = { x: safeLen / 2, y: radius + 42 };
  const count = Math.max(1, weights.length);
  const thickness = Math.max(30, Math.min(64, (safeLen - 16) / count - 8));
  const weightSum = Math.max(1, weights.reduce((a, b) => a + b, 0));
  const unit = (safeLen - 16) / weightSum;
  let left = 8;

  return weights.map((weight) => {
    const span = unit * weight;
    const from = left + thickness / 2 + 3;
    const to = Math.max(from, left + span - thickness / 2 - 3);
    left += span;

    const angleAt = (x: number) => -Math.PI / 2 + Math.asin(clamp((x - center.x) / radius, -1, 1));
    const start = angleAt(from);
    const end = angleAt(to);
    const half = thickness / 2;
    const basePose: VoiceArcPose = {
      center,
      radius,
      start,
      end,
      thickness,
      bounds: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
    };

    const quarter = Math.PI / 2;
    const pts: Pt[] = [];
    for (const curve of voiceArcCurves(basePose, Math.min(12 / half, 1))) {
      const curveEnd = curve.from + curve.sweep;
      const lo = Math.min(curve.from, curveEnd);
      const hi = Math.max(curve.from, curveEnd);
      const angles = [curve.from, curveEnd];
      for (let i = Math.floor(lo / quarter); i <= Math.ceil(hi / quarter); i++) {
        const a = i * quarter;
        if (a >= lo && a <= hi) angles.push(a);
      }
      for (const a of angles) {
        pts.push({
          x: curve.center.x + curve.radius * Math.cos(a),
          y: curve.center.y + curve.radius * Math.sin(a),
        });
      }
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    return {
      ...basePose,
      bounds: {
        left: minX,
        top: minY,
        right: maxX,
        bottom: maxY,
        width: maxX - minX,
        height: maxY - minY,
      },
    };
  });
}

function toContainerRect(bounds: RectBox, length: number, landscape: boolean): RectBox {
  if (!landscape) return bounds;
  const left = bounds.top;
  const top = length - bounds.right;
  const right = bounds.bottom;
  const bottom = length - bounds.left;
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

/** Exact port of `VoiceArcSegment.createOutline()` into SVG path data in container coordinates */
function buildArcSvgPath(
  pose: VoiceArcPose,
  length: number,
  landscape: boolean,
  roundness: number,
): string {
  const quarter = Math.PI / 2;
  const mapPt = (p: Pt): Pt => (landscape ? { x: p.y, y: length - p.x } : p);
  const curves = voiceArcCurves(pose, roundness);
  const parts: string[] = [];

  curves.forEach((curve, idx) => {
    const startPt = mapPt({
      x: curve.center.x + curve.radius * Math.cos(curve.from),
      y: curve.center.y + curve.radius * Math.sin(curve.from),
    });
    parts.push(`${idx === 0 ? 'M' : 'L'} ${startPt.x.toFixed(2)} ${startPt.y.toFixed(2)}`);

    const steps = Math.max(1, Math.ceil(Math.abs(curve.sweep) / quarter));
    const step = curve.sweep / steps;
    for (let s = 0; s < steps; s++) {
      const a = curve.from + step * s;
      const b = a + step;
      const k = (4 / 3) * Math.tan(step / 4);
      const p1 = mapPt({
        x: curve.center.x + curve.radius * (Math.cos(a) - k * Math.sin(a)),
        y: curve.center.y + curve.radius * (Math.sin(a) + k * Math.cos(a)),
      });
      const p2 = mapPt({
        x: curve.center.x + curve.radius * (Math.cos(b) + k * Math.sin(b)),
        y: curve.center.y + curve.radius * (Math.sin(b) - k * Math.cos(b)),
      });
      const p3 = mapPt({
        x: curve.center.x + curve.radius * Math.cos(b),
        y: curve.center.y + curve.radius * Math.sin(b),
      });
      parts.push(
        `C ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}, ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
      );
    }
  });
  parts.push('Z');
  return parts.join(' ');
}

/** Exact port of `VoiceReleaseShapes.kt` `VoiceSendArc` in container coordinates */
function buildSendArcSvgPath(length: number, zoneDepth: number, sendDepth: number, landscape: boolean): string {
  const safeLen = Math.max(200, length);
  const radius = Math.max(safeLen / 2 + 1, safeLen * 1.35 - 90);
  const offset = zoneDepth - sendDepth;
  const mapPt = (x: number, y: number): Pt =>
    landscape ? { x: offset + y, y: safeLen - x } : { x, y: offset + y };

  const cmds: string[] = [];
  const samples = 64;
  for (let i = 0; i <= samples; i++) {
    const x = (safeLen * i) / samples;
    const dx = x - safeLen / 2;
    const y = radius - Math.sqrt(Math.max(0, radius * radius - dx * dx));
    const pt = mapPt(x, y);
    cmds.push(`${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`);
  }
  const br = mapPt(safeLen, sendDepth);
  const bl = mapPt(0, sendDepth);
  cmds.push(`L ${br.x.toFixed(2)} ${br.y.toFixed(2)}`);
  cmds.push(`L ${bl.x.toFixed(2)} ${bl.y.toFixed(2)}`);
  cmds.push('Z');
  return cmds.join(' ');
}

interface ArcZoneDef {
  id: Exclude<VoiceReleaseTarget, 'SEND'>;
  label: string;
  icon: string;
}

/** Exact tangent-curved icon + glyph label along the arc centerline (`VoiceArcLabel.kt`) */
const VoiceArcTangentLabel: React.FC<{
  label: string;
  icon: string;
  pose: VoiceArcPose;
  length: number;
  landscape: boolean;
  showLabel: boolean;
  color: string;
}> = ({ label, icon, pose, length, landscape, showLabel, color }) => {
  const glyphs = useMemo(() => (showLabel ? Array.from(label) : []), [label, showLabel]);
  const iconW = 20;
  const glyphW = 13;
  const gap = showLabel ? 5 : 0;
  const arcLenLimit = Math.max(iconW, pose.radius * (pose.end - pose.start) + pose.thickness - 16);

  const visibleGlyphs = useMemo(() => {
    if (!showLabel) return [];
    const out: string[] = [];
    let used = iconW + gap;
    for (let i = 0; i < glyphs.length; i++) {
      const rem = i < glyphs.length - 1 ? glyphW : 0;
      if (used + glyphW + rem > arcLenLimit) {
        out.push('…');
        break;
      }
      out.push(glyphs[i]);
      used += glyphW;
    }
    return out;
  }, [glyphs, showLabel, gap, arcLenLimit]);

  const totalW = iconW + (visibleGlyphs.length > 0 ? gap + visibleGlyphs.length * glyphW : 0);
  const midAngle = (pose.start + pose.end) / 2;

  const placeAt = (along: number) => {
    const angle = midAngle + along / pose.radius;
    const rawX = pose.center.x + pose.radius * Math.cos(angle);
    const rawY = pose.center.y + pose.radius * Math.sin(angle);
    const x = landscape ? rawY : rawX;
    const y = landscape ? length - rawX : rawY;
    const rotDeg = (angle * 180) / Math.PI + 90 - (landscape ? 90 : 0);
    return { x, y, rotDeg };
  };

  let cursor = -totalW / 2;
  const iconPos = placeAt(cursor + iconW / 2);
  cursor += iconW + (visibleGlyphs.length > 0 ? gap : 0);

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', color }}>
      <span
        style={{
          position: 'absolute',
          left: iconPos.x,
          top: iconPos.y,
          transform: `translate(-50%, -50%) rotate(${iconPos.rotDeg.toFixed(2)}deg)`,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          lineHeight: 1,
        }}
      >
        <SymbolIcon name={icon} size={20} />
      </span>
      {visibleGlyphs.map((ch, idx) => {
        const pos = placeAt(cursor + glyphW / 2);
        cursor += glyphW;
        return (
          <span
            key={idx}
            style={{
              position: 'absolute',
              left: pos.x,
              top: pos.y,
              transform: `translate(-50%, -50%) rotate(${pos.rotDeg.toFixed(2)}deg)`,
              fontSize: 12.5,
              fontWeight: 'var(--kigtts-weight-semibold)',
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            {ch}
          </span>
        );
      })}
    </div>
  );
};

export const VoiceInputOverlay: React.FC<{
  holdAnchor: VoiceHoldAnchor | null;
  onClearHoldAnchor: () => void;
}> = ({ holdAnchor, onClearHoldAnchor }) => {
  const {
    persisted,
    voiceInputActive,
    voiceInputText,
    voiceInputSubmitting,
    continuousVoiceInput,
    endVoiceInput,
    continueVoiceInput,
    haptic,
  } = useApp();
  const { t } = useI18n();

  const visible = voiceInputActive && !continuousVoiceInput;
  const reducedMotion = persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion;
  const [mounted, setMounted] = useState(visible);
  const [entered, setEntered] = useState(visible);

  // Two-phase enter/exit fade+slide (`VoiceInputSurface.kt:29-31`: 160ms/200ms in, 120ms/170ms out)
  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (reducedMotion) {
        setEntered(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setEntered(false);
    if (reducedMotion) {
      setMounted(false);
      return;
    }
    const tid = window.setTimeout(() => setMounted(false), 180);
    return () => window.clearTimeout(tid);
  }, [visible, reducedMotion]);

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  useEffect(() => {
    if (!mounted) return;
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mounted]);

  const landscape = viewport.w > viewport.h;
  const zoneDepth = 272;
  const sendDepth = 140;
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const [zoneLength, setZoneLength] = useState(() => (landscape ? viewport.h : viewport.w));

  useEffect(() => {
    const el = zoneRef.current;
    if (!mounted || !el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const len = landscape ? r.height : r.width;
      if (len > 40) setZoneLength(len);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mounted, landscape]);

  // Auto-scroll live transcript to bottom (`VoiceInputSurface.kt:38`)
  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [voiceInputText]);

  const arcItems = useMemo<ArcZoneDef[]>(() => {
    const list: ArcZoneDef[] = [];
    if (!persisted.autoPlayback) {
      list.push({
        id: 'READ',
        label: t('listening.send_and_read', undefined, '发送并朗读'),
        icon: 'volume_up',
      });
    }
    list.push({
      id: 'CANCEL',
      label: t('action.cancel', undefined, '取消'),
      icon: 'close',
    });
    list.push({
      id: 'CONTINUOUS',
      label: t('listening.continuous', undefined, '持续识别'),
      icon: 'hearing',
    });
    return list;
  }, [persisted.autoPlayback, t]);

  const [selectedTarget, setSelectedTarget] = useState<VoiceReleaseTarget>('SEND');
  const [armed, setArmed] = useState(false);
  const selectedRef = useRef<VoiceReleaseTarget>('SEND');
  selectedRef.current = selectedTarget;
  const aimedRef = useRef(false);
  const prevSelectionRef = useRef<VoiceReleaseTarget | null>(null);

  // Sync armed flag whenever a new hold starts
  useEffect(() => {
    if (visible && holdAnchor) {
      setArmed(true);
      setSelectedTarget('SEND');
      selectedRef.current = 'SEND';
      aimedRef.current = false;
      prevSelectionRef.current = 'SEND';
    } else if (!visible) {
      setArmed(false);
      aimedRef.current = false;
      prevSelectionRef.current = null;
    }
  }, [visible, holdAnchor]);

  // Segment tick haptic when crossing into another release zone (`VoiceInputReleaseZones.kt:49`)
  useEffect(() => {
    if (!armed || !visible) return;
    if (prevSelectionRef.current !== null && prevSelectionRef.current !== selectedTarget) {
      haptic(8);
    }
    prevSelectionRef.current = selectedTarget;
  }, [armed, visible, selectedTarget, haptic]);

  // Register Back handler & Escape key to cancel voice input (`KigttsApp.kt:142`)
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClearHoldAnchor();
        endVoiceInput(false);
      }
    };
    window.addEventListener('keydown', onKey);
    const unregisterBack = registerBackHandler(() => {
      onClearHoldAnchor();
      endVoiceInput(false);
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unregisterBack();
    };
  }, [visible, endVoiceInput, onClearHoldAnchor]);

  const dispatchTarget = useCallback(
    (target: VoiceReleaseTarget) => {
      setArmed(false);
      onClearHoldAnchor();
      switch (target) {
        case 'SEND':
          endVoiceInput(true, false);
          break;
        case 'READ':
          endVoiceInput(true, true);
          break;
        case 'CANCEL':
          endVoiceInput(false);
          break;
        case 'CONTINUOUS':
          continueVoiceInput();
          break;
      }
    },
    [endVoiceInput, continueVoiceInput, onClearHoldAnchor],
  );

  // Base (un-deformed) hit areas so hover targets stay rock-steady while shapes expand
  const baseWeights = useMemo(() => arcItems.map(() => 1), [arcItems]);
  const hitPoses = useMemo(() => voiceArcPoses(zoneLength, baseWeights), [zoneLength, baseWeights]);
  const hitRects = useMemo(
    () =>
      arcItems.map((item, idx) => ({
        id: item.id,
        rect: toContainerRect(hitPoses[idx].bounds, zoneLength, landscape),
      })),
    [arcItems, hitPoses, zoneLength, landscape],
  );
  const hitRectsRef = useRef(hitRects);
  hitRectsRef.current = hitRects;

  // Expanded weights for the currently highlighted arc segment (+12% per `VoiceInputReleaseZones.kt:70`)
  const activeWeights = useMemo(
    () => arcItems.map((item) => (selectedTarget === item.id ? 1.12 : 1)),
    [arcItems, selectedTarget],
  );
  const visualPoses = useMemo(
    () => voiceArcPoses(zoneLength, activeWeights),
    [zoneLength, activeWeights],
  );

  const hitTestClientPoint = useCallback(
    (clientX: number, clientY: number): VoiceReleaseTarget => {
      const container = zoneRef.current;
      if (!container) return 'SEND';
      const box = container.getBoundingClientRect();
      const lx = clientX - box.left;
      const ly = clientY - box.top;
      for (const entry of hitRectsRef.current) {
        const r = entry.rect;
        if (lx >= r.left - 4 && lx <= r.right + 4 && ly >= r.top - 6 && ly <= r.bottom + 6) {
          return entry.id;
        }
      }
      return 'SEND';
    },
    [],
  );

  // Global gesture tracking while holding the initiating finger/mouse (`VoiceInputGestures.kt`)
  useEffect(() => {
    if (!visible || !holdAnchor) return;
    const anchor = holdAnchor;
    const touchSlop = 10;

    const handleMovePoint = (clientX: number, clientY: number) => {
      if (!aimedRef.current) {
        if (Math.hypot(clientX - anchor.clientX, clientY - anchor.clientY) > touchSlop) {
          aimedRef.current = true;
        }
      }
      if (aimedRef.current) {
        const next = hitTestClientPoint(clientX, clientY);
        if (next !== selectedRef.current) {
          selectedRef.current = next;
          setSelectedTarget(next);
        }
      }
    };

    const useTouchEvents = anchor.isTouch && anchor.touchId !== null;

    const onTouchMove = (e: TouchEvent) => {
      if (!useTouchEvents) return;
      if (e.cancelable) e.preventDefault();
      let touch: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        const cand = e.touches[i];
        if (cand.identifier === anchor.touchId) {
          touch = cand;
          break;
        }
      }
      if (touch) handleMovePoint(touch.clientX, touch.clientY);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!useTouchEvents) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === anchor.touchId) {
          dispatchTarget(e.type === 'touchcancel' ? 'CANCEL' : selectedRef.current);
          break;
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (useTouchEvents) return;
      if (anchor.pointerId !== null && e.pointerId !== anchor.pointerId) return;
      handleMovePoint(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (useTouchEvents) return;
      if (anchor.pointerId !== null && e.pointerId !== anchor.pointerId) return;
      dispatchTarget(e.type === 'pointercancel' ? 'CANCEL' : selectedRef.current);
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('contextmenu', onContextMenu, { capture: true });
    return () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('contextmenu', onContextMenu, { capture: true });
    };
  }, [visible, holdAnchor, hitTestClientPoint, dispatchTarget]);

  if (!mounted) return null;

  const svgW = landscape ? zoneDepth : zoneLength;
  const svgH = landscape ? zoneLength : zoneDepth;
  const sendHighlight = selectedTarget === 'SEND';
  const sendPath = buildSendArcSvgPath(zoneLength, zoneDepth, sendDepth, landscape);

  return createPortal(
    <div
      data-testid="voice-input-live"
      className={`voice-input-scrim ${entered ? 'is-visible' : ''} ${reducedMotion ? 'is-instant' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="voice-input-shell"
        style={{
          flexDirection: landscape ? 'row' : 'column',
          paddingTop: 'var(--kigtts-safe-top)',
          paddingBottom: 'var(--kigtts-safe-bottom)',
          paddingLeft: 'var(--kigtts-safe-left)',
          paddingRight: 'var(--kigtts-safe-right)',
        }}
      >
        {/* Auto-scrolling live transcript (`VoiceInputSurface.kt:41-49`) */}
        <div className="voice-input-transcript-wrap">
          {voiceInputSubmitting && (
            <div data-testid="voice-input-submitting" className="voice-input-submitting">
              {t('listening.submitting', undefined, '正在发送…')}
            </div>
          )}
          <div ref={transcriptRef} data-testid="voice-input-text" className="voice-input-text">
            {voiceInputText.trim() || t('listening.awaiting', undefined, '正在聆听…')}
          </div>
        </div>

        {/* Concentric Circular Arc Release Zones (`VoiceInputReleaseZones.kt`) */}
        <div
          ref={zoneRef}
          data-testid="voice-input-release-zones"
          style={{
            position: 'relative',
            flexShrink: 0,
            ...(landscape
              ? { width: zoneDepth, height: '100%' }
              : { width: '100%', height: zoneDepth }),
            userSelect: 'none',
            WebkitUserSelect: 'none',
            touchAction: 'none',
          }}
        >
          <svg
            width={svgW}
            height={svgH}
            viewBox={`0 0 ${svgW} ${svgH}`}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible' }}
          >
            {arcItems.map((item, idx) => {
              const pose = visualPoses[idx];
              const active = selectedTarget === item.id;
              const roundness = active ? Math.min(12 / (pose.thickness / 2), 1) : 1;
              const d = buildArcSvgPath(pose, zoneLength, landscape, roundness);
              return (
                <path
                  key={item.id}
                  data-testid={`voice-input-${item.id.toLowerCase()}`}
                  data-selected={active ? 'true' : 'false'}
                  role="button"
                  aria-label={item.label}
                  d={d}
                  fill={
                    active
                      ? 'var(--md-sys-color-primary-container)'
                      : 'color-mix(in srgb, var(--md-sys-color-surface-container-highest) 88%, transparent)'
                  }
                  style={{
                    cursor: 'pointer',
                    transition: reducedMotion ? 'none' : 'fill 140ms ease',
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    haptic(10);
                    dispatchTarget(item.id);
                  }}
                />
              );
            })}

            <path
              data-testid="voice-input-send"
              data-selected={sendHighlight ? 'true' : 'false'}
              role="button"
              aria-label={armed ? t('listening.release_send', undefined, '松开 发送') : t('action.send', undefined, '发送')}
              d={sendPath}
              fill={
                sendHighlight
                  ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 95%, transparent)'
                  : 'color-mix(in srgb, var(--md-sys-color-surface-container-high) 82%, transparent)'
              }
              style={{
                cursor: 'pointer',
                transition: reducedMotion ? 'none' : 'fill 140ms ease',
              }}
              onClick={(e) => {
                e.stopPropagation();
                haptic(10);
                dispatchTarget('SEND');
              }}
            />
          </svg>

          {/* Curved tangent-aligned labels along each arc segment (`VoiceArcLabel.kt`) */}
          {arcItems.map((item, idx) => {
            const pose = visualPoses[idx];
            const rect = toContainerRect(pose.bounds, zoneLength, landscape);
            const active = selectedTarget === item.id;
            const showLabel = (landscape ? rect.height : rect.width) >= 82;
            return (
              <VoiceArcTangentLabel
                key={item.id}
                label={item.label}
                icon={item.icon}
                pose={pose}
                length={zoneLength}
                landscape={landscape}
                showLabel={showLabel}
                color={
                  active
                    ? 'var(--md-sys-color-on-primary-container)'
                    : 'var(--md-sys-color-on-surface)'
                }
              />
            );
          })}

          {/* Send Arc centered icon + label (`VoiceInputReleaseZones.kt:111-115`) */}
          <div
            style={{
              position: 'absolute',
              pointerEvents: 'none',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              color: sendHighlight
                ? 'var(--md-sys-color-on-primary-container)'
                : 'var(--md-sys-color-on-surface)',
              ...(landscape
                ? { right: 0, top: 0, bottom: 0, width: sendDepth }
                : { left: 0, right: 0, bottom: 0, height: sendDepth }),
            }}
          >
            <SymbolIcon name="send" size={24} />
            <span style={{ fontSize: 14, fontWeight: 'var(--kigtts-weight-semibold)' }}>
              {armed
                ? t('listening.release_send', undefined, '松开 发送')
                : t('action.send', undefined, '发送')}
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
