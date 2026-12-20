import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { EraserType, PaperPattern, PenType, SketchArtwork, SketchPoint, SketchStroke } from '../../types/app';
import {
  ColorPickerModal,
  DetentSlider,
  ModalDialog,
  PageScaffold,
  SegmentedChoice,
  useAnimatedPresence,
} from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { registerBackHandler } from '../../utils/backNavigation';

const SKETCH_COLORS = [
  '#1A1C1C',
  '#FFFFFF',
  '#038387',
  '#2E7D6F',
  '#3A6EA5',
  '#7D5BA6',
  '#D6456B',
  '#E07A3C',
  '#EAB308',
  '#4F7D3B',
];

const PAPER_TINTS: { labelKey: string; label: string; value: string | null }[] = [
  { labelKey: 'sketch.tint.theme', label: '跟随主题', value: null },
  { labelKey: 'sketch.tint.white', label: '纯白', value: '#FFFFFF' },
  { labelKey: 'sketch.tint.cream', label: '米白', value: '#FDF9F0' },
  { labelKey: 'sketch.tint.mint', label: '浅青', value: '#EFF7F6' },
  { labelKey: 'sketch.tint.dark', label: '深黑', value: '#16191A' },
];

function colorLuminance(color: string, fallbackDark: boolean): number {
  const s = color.trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
  }
  const rgb = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) {
    return parseFloat(rgb[1]) * 0.2126 + parseFloat(rgb[2]) * 0.7152 + parseFloat(rgb[3]) * 0.0722;
  }
  return fallbackDark ? 24 : 240;
}

// Exact port of native SketchPaperPattern.kt (`drawSketchPaper`):
// Grid coordinates belong to the document; zooming out coarsens the step cleanly.
function drawPaperPattern(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pattern: PaperPattern,
  scale: number,
  panX: number,
  panY: number,
  bgColor: string,
  fallbackDark: boolean,
) {
  if (pattern === 'PLAIN') return;
  const shorter = Math.max(1, Math.min(w, h));
  const safeScale = Math.max(1e-6, scale);
  let worldStep = Math.max(1, shorter / 20);
  while (worldStep * safeScale < 12) worldStep *= 2;
  const step = worldStep * safeScale;

  const bright = colorLuminance(bgColor, fallbackDark) > 128;
  const patternColor = bright ? 'rgba(0, 0, 0, 0.165)' : 'rgba(255, 255, 255, 0.216)';

  ctx.save();
  ctx.strokeStyle = patternColor;
  ctx.fillStyle = patternColor;
  ctx.lineWidth = Math.max((shorter * safeScale) / 1400, 0.75);

  const ox = ((panX % step) + step) % step;
  const oy = ((panY % step) + step) % step;

  if (pattern === 'GRID') {
    ctx.beginPath();
    for (let x = ox; x <= w + 0.5; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = oy; y <= h + 0.5; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  } else if (pattern === 'LINES') {
    ctx.beginPath();
    for (let y = oy; y <= h + 0.5; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  } else if (pattern === 'DOTS') {
    const r = Math.max((shorter * safeScale) / 560, 1.15);
    ctx.beginPath();
    for (let y = oy; y <= h + r; y += step) {
      for (let x = ox; x <= w + r; x += step) {
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawStroke(ctx: CanvasRenderingContext2D, s: SketchStroke, paperColor: string) {
  if (s.points.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.erase ? paperColor : s.color;
  ctx.lineWidth = s.size;

  if (!s.erase && s.penType === 'MARKER') {
    ctx.globalAlpha = 0.42;
    ctx.lineCap = 'square';
    ctx.lineWidth = s.size * 1.45;
  } else if (!s.erase && s.penType === 'DASHED') {
    ctx.setLineDash([s.size * 2, s.size * 1.6]);
  } else if (!s.erase && s.penType === 'FOUNTAIN') {
    ctx.lineWidth = s.size * 1.15;
  }

  ctx.beginPath();
  if (s.points.length === 1) {
    ctx.fillStyle = ctx.strokeStyle;
    ctx.arc(s.points[0].x, s.points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(s.points[0].x, s.points[0].y);
    for (let i = 1; i < s.points.length - 1; i++) {
      const mx = (s.points[i].x + s.points[i + 1].x) / 2;
      const my = (s.points[i].y + s.points[i + 1].y) / 2;
      ctx.quadraticCurveTo(s.points[i].x, s.points[i].y, mx, my);
    }
    const last = s.points[s.points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

function pointNearStroke(pt: SketchPoint, s: SketchStroke, radius: number): boolean {
  const r2 = (radius + s.size * 0.5) ** 2;
  for (const p of s.points) {
    const dx = p.x - pt.x;
    const dy = p.y - pt.y;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

export const SketchScreen: React.FC = () => {
  const { persisted, updatePersisted, navigateBack, showToast, systemDark } = useApp();
  const { t } = useI18n();
  const isDarkTheme =
    persisted.theme.mode === 'DARK' || (persisted.theme.mode === 'SYSTEM' && systemDark);
  const defaultPenColor = isDarkTheme ? '#FFFFFF' : '#1A1C1C';

  const initialDraft = persisted.sketchDraft;
  const isLegacyEmptyPlainDraft =
    Boolean(initialDraft) &&
    initialDraft!.id === 'draft' &&
    initialDraft!.strokes.length === 0 &&
    initialDraft!.paperPattern === 'PLAIN' &&
    !initialDraft!.paperPatternEdited &&
    initialDraft!.paperColor === null;

  const [strokes, setStrokes] = useState<SketchStroke[]>(() => initialDraft?.strokes ?? []);
  const [redoStack, setRedoStack] = useState<SketchStroke[][]>([]);
  const [paperPattern, setPaperPattern] = useState<PaperPattern>(() =>
    !initialDraft || isLegacyEmptyPlainDraft ? 'DOTS' : initialDraft.paperPattern,
  );
  const [paperPatternEdited, setPaperPatternEdited] = useState<boolean>(() =>
    Boolean(initialDraft?.paperPatternEdited),
  );
  const [paperColor, setPaperColor] = useState<string | null>(
    () => initialDraft?.paperColor ?? null,
  );
  const [activeArtworkId, setActiveArtworkId] = useState<string | null>(
    () => initialDraft?.id ?? null,
  );

  // Tools
  const [tool, setTool] = useState<'PEN' | 'ERASER' | 'PAN'>('PEN');
  const [penType, setPenType] = useState<PenType>('NORMAL');
  const [eraserType, setEraserType] = useState<EraserType>('STROKE');
  const [penSize, setPenSize] = useState(6);
  const [eraserSize, setEraserSize] = useState(28);
  const [color, setColor] = useState(() => defaultPenColor);
  const colorCustomizedRef = useRef(false);

  useEffect(() => {
    if (!colorCustomizedRef.current) {
      setColor(defaultPenColor);
    }
  }, [defaultPenColor]);

  // Popovers & dialogs
  const [toolMenu, setToolMenu] = useState<'PEN' | 'ERASER' | null>(null);
  const lastToolMenuRef = useRef<'PEN' | 'ERASER'>('PEN');
  if (toolMenu) lastToolMenuRef.current = toolMenu;
  const toolPopover = useAnimatedPresence(Boolean(toolMenu), 170);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [paperDialogOpen, setPaperDialogOpen] = useState(false);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);

  useEffect(() => {
    if (!toolMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setToolMenu(null);
    };
    window.addEventListener('keydown', onKey);
    const unregisterBack = registerBackHandler(() => {
      setToolMenu(null);
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unregisterBack();
    };
  }, [toolMenu]);

  // Viewport zoom / pan
  const [transform, setTransform] = useState({ scale: 1, x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentStrokeRef = useRef<SketchStroke | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; start: { scale: number; x: number; y: number } } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const [landscape, setLandscape] = useState(() => window.innerWidth > window.innerHeight && window.innerWidth >= 720);

  useEffect(() => {
    const onResize = () => setLandscape(window.innerWidth > window.innerHeight && window.innerWidth >= 720);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Auto-save live draft to persisted state
  useEffect(() => {
    const timer = window.setTimeout(() => {
      updatePersisted((prev) => ({
        ...prev,
        sketchDraft: {
          id: activeArtworkId || 'draft',
          title: t('sketch.unsaved_draft', undefined, '未保存草稿'),
          strokes,
          paperPattern,
          paperPatternEdited,
          paperColor,
          updatedAt: Date.now(),
        },
      }));
    }, 400);
    return () => clearTimeout(timer);
  }, [strokes, paperPattern, paperPatternEdited, paperColor, activeArtworkId, updatePersisted]);

  const resolvedPaperBg = useCallback(() => {
    if (paperColor) return paperColor;
    const css = getComputedStyle(document.documentElement)
      .getPropertyValue('--md-sys-color-surface-container-lowest')
      .trim();
    return css || '#FFFFFF';
  }, [paperColor]);

  // Render canvas
  const render = useCallback(
    (extraStroke?: SketchStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const bg = resolvedPaperBg();
      const fallbackDark = document.documentElement.dataset.theme === 'dark' && !paperColor;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      drawPaperPattern(ctx, w, h, paperPattern, transform.scale, transform.x, transform.y, bg, fallbackDark);

      ctx.translate(transform.x, transform.y);
      ctx.scale(transform.scale, transform.scale);

      for (const s of strokes) {
        drawStroke(ctx, s, bg);
      }
      if (extraStroke) {
        drawStroke(ctx, extraStroke, bg);
      }
      ctx.restore();
    },
    [strokes, paperPattern, paperColor, transform, resolvedPaperBg],
  );

  useEffect(() => {
    render(currentStrokeRef.current);
  }, [render]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      setLandscape(window.innerWidth > window.innerHeight && window.innerWidth >= 720);
      render(currentStrokeRef.current);
    };
    const obs = new ResizeObserver(syncSize);
    obs.observe(canvas);
    window.addEventListener('resize', syncSize);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, [render]);

  // Non-passive wheel zoom so wheel scrolling never interferes with the page
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setTransform((prev) => {
        const nextScale = Math.max(0.3, Math.min(5, prev.scale * factor));
        const wx = (cx - prev.x) / prev.scale;
        const wy = (cy - prev.y) / prev.scale;
        return {
          scale: nextScale,
          x: cx - wx * nextScale,
          y: cy - wy * nextScale,
        };
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const toWorld = (clientX: number, clientY: number): SketchPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - transform.x) / transform.scale,
      y: (clientY - rect.top - transform.y) / transform.scale,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    setToolMenu(null);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger pinch zoom & pan
    if (pointersRef.current.size === 2) {
      currentStrokeRef.current = null;
      panStartRef.current = null;
      setIsPanning(false);
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = {
        dist: Math.max(1, dist),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        start: { ...transform },
      };
      return;
    }

    if (tool === 'PAN' || e.button === 1 || e.button === 2) {
      panStartRef.current = { x: e.clientX, y: e.clientY, startX: transform.x, startY: transform.y };
      setIsPanning(true);
      return;
    }

    const pt = toWorld(e.clientX, e.clientY);
    if (tool === 'ERASER' && eraserType === 'STROKE') {
      const radius = eraserSize / transform.scale;
      setStrokes((prev) => {
        const filtered = prev.filter((s) => !pointNearStroke(pt, s, radius));
        if (filtered.length !== prev.length) {
          setRedoStack([]);
        }
        return filtered;
      });
      return;
    }

    const newStroke: SketchStroke = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      points: [pt],
      color,
      size: (tool === 'ERASER' ? eraserSize : penSize) / transform.scale,
      penType,
      erase: tool === 'ERASER',
    };
    currentStrokeRef.current = newStroke;
    render(newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const canvas = canvasRef.current;
    if (!canvas) return;

    const pinch = pinchRef.current;
    if (pointersRef.current.size === 2 && pinch) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const ratio = dist / pinch.dist;
      const nextScale = Math.max(0.3, Math.min(5, pinch.start.scale * ratio));
      const rect = canvas.getBoundingClientRect();
      const pivotX = pinch.midX - rect.left;
      const pivotY = pinch.midY - rect.top;
      const wx = (pivotX - pinch.start.x) / pinch.start.scale;
      const wy = (pivotY - pinch.start.y) / pinch.start.scale;
      setTransform({
        scale: nextScale,
        x: midX - rect.left - wx * nextScale,
        y: midY - rect.top - wy * nextScale,
      });
      return;
    }

    const pan = panStartRef.current;
    if (pan) {
      // Snapshot coordinates synchronously BEFORE calling setTransform so React batching
      // never reads panStartRef.current after pointerup clears it!
      const nextX = pan.startX + (e.clientX - pan.x);
      const nextY = pan.startY + (e.clientY - pan.y);
      setTransform((prev) => ({ ...prev, x: nextX, y: nextY }));
      return;
    }

    const pt = toWorld(e.clientX, e.clientY);
    if (tool === 'ERASER' && eraserType === 'STROKE') {
      const radius = eraserSize / transform.scale;
      setStrokes((prev) => prev.filter((s) => !pointNearStroke(pt, s, radius)));
      return;
    }

    if (currentStrokeRef.current) {
      currentStrokeRef.current.points.push(pt);
      render(currentStrokeRef.current);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      panStartRef.current = null;
      setIsPanning(false);
    }

    if (currentStrokeRef.current) {
      const finished = currentStrokeRef.current;
      currentStrokeRef.current = null;
      setStrokes((prev) => [...prev, finished]);
      setRedoStack([]);
    }
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    setRedoStack((r) => [strokes, ...r]);
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const [next, ...rest] = redoStack;
    setRedoStack(rest);
    setStrokes(next);
  };

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `kigtts-sketch-${Date.now()}.png`;
    a.click();
    showToast(t('sketch.exported_png', undefined, '已导出画板 PNG'));
  };

  const saveToGallery = () => {
    const canvas = canvasRef.current;
    const thumb = canvas ? canvas.toDataURL('image/webp', 0.65) : undefined;
    const id = activeArtworkId && activeArtworkId !== 'draft' ? activeArtworkId : `sketch_${Date.now()}`;
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const art: SketchArtwork = {
      id,
      title: t('sketch.default_title', { time: timeStr }, `签名画板 ${timeStr}`),
      strokes,
      paperPattern,
      paperColor,
      updatedAt: Date.now(),
      thumbnailDataUrl: thumb,
    };
    setActiveArtworkId(id);
    updatePersisted((prev) => {
      const exists = prev.sketchGallery.some((g) => g.id === id);
      return {
        ...prev,
        sketchGallery: exists
          ? prev.sketchGallery.map((g) => (g.id === id ? art : g))
          : [art, ...prev.sketchGallery],
      };
    });
    showToast(t('sketch.saved_web', undefined, '已保存到画板作品集（随时可打开续画）'));
  };

  const loadArtwork = (art: SketchArtwork) => {
    setStrokes(art.strokes);
    setPaperPattern(art.paperPattern);
    setPaperColor(art.paperColor);
    setActiveArtworkId(art.id);
    setRedoStack([]);
    setTransform({ scale: 1, x: 0, y: 0 });
    setGalleryOpen(false);
    showToast(t('sketch.opened_toast', { title: art.title }, `已打开「${art.title}」`));
  };

  return (
    <PageScaffold
      title={t('quick.sketch', undefined, '手写画板')}
      onBack={navigateBack}
      large={false}
      noScroll
      actions={
        <>
          <button
            type="button"
            className="plain-icon-btn"
            title={t('sketch.artwork', undefined, '画板作品集')}
            onClick={() => setGalleryOpen(true)}
          >
            <SymbolIcon name="collections" size={22} />
          </button>
          <button
            type="button"
            className="plain-icon-btn"
            title={t('sketch.show_all', undefined, '重置视图')}
            onClick={() => setTransform({ scale: 1, x: 0, y: 0 })}
          >
            <SymbolIcon name="fit_screen" size={22} />
          </button>
          <button
            type="button"
            className="plain-icon-btn"
            title={t('sketch.paper', undefined, '纸张底纹')}
            onClick={() => setPaperDialogOpen(true)}
          >
            <SymbolIcon name="grid_on" size={22} />
          </button>
          <button
            type="button"
            className="plain-icon-btn"
            title={t('sketch.export_png', undefined, '导出 PNG')}
            onClick={exportPng}
          >
            <SymbolIcon name="download" size={22} />
          </button>
        </>
      }
    >
      <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          data-allow-multitouch="true"
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            touchAction: 'none',
            cursor: tool === 'PAN' ? (isPanning ? 'grabbing' : 'grab') : 'crosshair',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
        />

        {/* Zoom indicator pill when zoomed */}
        {Math.abs(transform.scale - 1) > 0.03 && (
          <button
            type="button"
            onClick={() => setTransform({ scale: 1, x: 0, y: 0 })}
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              padding: '6px 12px',
              borderRadius: 999,
              background: 'var(--md-sys-color-surface-container-high)',
              color: 'var(--md-sys-color-on-surface)',
              fontSize: 12.5,
              fontWeight: 'var(--kigtts-weight-semibold)',
              boxShadow: '0 2px 10px rgba(0,0,0,0.12)',
            }}
          >
            {t('sketch.zoom_reset', { percent: Math.round(transform.scale * 100) }, `${Math.round(transform.scale * 100)}% · 重置`)}
          </button>
        )}

        {/* Floating M3E Sketch Toolbar (SketchToolbar.kt) */}
        <div
          style={{
            position: 'absolute',
            ...(landscape
              ? { right: 16, top: '50%', transform: 'translateY(-50%)', flexDirection: 'column' as const }
              : { bottom: 'calc(18px + var(--kigtts-safe-bottom))', left: '50%', transform: 'translateX(-50%)', flexDirection: 'row' as const }),
            display: 'flex',
            alignItems: 'center',
            gap: landscape ? 6 : 4,
            padding: landscape ? 8 : '6px 8px',
            maxWidth: landscape ? undefined : 'calc(100% - 16px)',
            borderRadius: 999,
            background: 'var(--md-sys-color-surface-container-high)',
            boxShadow: '0 6px 24px rgba(0,0,0,0.16)',
            zIndex: 20,
          }}
        >
          {/* Pen button */}
          <button
            type="button"
            title={t('sketch.brush', undefined, '画笔')}
            onClick={() => {
              if (tool === 'PEN') setToolMenu((m) => (m === 'PEN' ? null : 'PEN'));
              else {
                setTool('PEN');
                setToolMenu(null);
              }
            }}
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: tool === 'PEN' ? 'var(--md-sys-color-primary)' : 'transparent',
              color: tool === 'PEN' ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface)',
            }}
          >
            <SymbolIcon name="edit" size={21} />
          </button>

          {/* Eraser button */}
          <button
            type="button"
            title={t('sketch.eraser', undefined, '橡皮擦')}
            onClick={() => {
              if (tool === 'ERASER') setToolMenu((m) => (m === 'ERASER' ? null : 'ERASER'));
              else {
                setTool('ERASER');
                setToolMenu(null);
              }
            }}
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: tool === 'ERASER' ? 'var(--md-sys-color-primary)' : 'transparent',
              color: tool === 'ERASER' ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface)',
            }}
          >
            <SymbolIcon name="ink_eraser" size={21} />
          </button>

          {/* Pan / Hand tool */}
          <button
            type="button"
            title={t('sketch.pan_canvas', undefined, '平移画布')}
            onClick={() => {
              setTool((cur) => (cur === 'PAN' ? 'PEN' : 'PAN'));
              setToolMenu(null);
            }}
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: tool === 'PAN' ? 'var(--md-sys-color-primary)' : 'transparent',
              color: tool === 'PAN' ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface)',
            }}
          >
            <SymbolIcon name="pan_tool" size={20} />
          </button>

          {/* Color swatch */}
          <button
            type="button"
            data-testid="sketch-color-swatch"
            data-pen-color={color}
            title={t('sketch.pen_color', undefined, '画笔颜色')}
            onClick={() => {
              setToolMenu(null);
              setColorPickerOpen(true);
            }}
            style={{
              width: 42,
              height: 42,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <span
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: color,
                border: '2px solid var(--md-sys-color-outline)',
              }}
            />
          </button>

          <button
            type="button"
            title={t('accessibility.undo', undefined, '撤销')}
            disabled={strokes.length === 0}
            onClick={handleUndo}
            style={{ width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <SymbolIcon name="undo" size={20} />
          </button>

          <button
            type="button"
            title={t('accessibility.redo', undefined, '重做')}
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            style={{ width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <SymbolIcon name="redo" size={20} />
          </button>

          <button
            type="button"
            title={t('sketch.save_board', undefined, '保存到画板作品集')}
            onClick={saveToGallery}
            style={{ width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <SymbolIcon name="save" size={20} />
          </button>

          <button
            type="button"
            title={t('sketch.clear_board', undefined, '清空画板')}
            onClick={() => setClearDialogOpen(true)}
            style={{ width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <SymbolIcon name="delete_outline" size={20} />
          </button>
        </div>

        {/* Pen / Eraser popover (smooth enter + exit motion) */}
        {toolPopover.mounted && (
          <div
            data-testid="sketch-tool-popover"
            className={`sketch-tool-popover ${landscape ? 'is-landscape' : 'is-portrait'} ${toolPopover.visible ? 'is-open' : toolPopover.closing ? 'is-closing' : ''}`}
            style={{ pointerEvents: toolMenu ? 'auto' : 'none' }}
          >
            {lastToolMenuRef.current === 'PEN' ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>
                  <span>{t('sketch.pen_width', undefined, '画笔粗细')}</span>
                  <span>{penSize}px</span>
                </div>
                <DetentSlider min={1} max={36} step={1} defaultValue={6} value={penSize} onChange={setPenSize} />
                <SegmentedChoice<PenType>
                  value={penType}
                  onChange={setPenType}
                  options={[
                    { value: 'NORMAL', label: t('sketch.pen.round', undefined, '圆笔') },
                    { value: 'MARKER', label: t('sketch.pen.marker', undefined, '马克') },
                    { value: 'FOUNTAIN', label: t('sketch.pen.fountain', undefined, '钢笔') },
                    { value: 'DASHED', label: t('sketch.pen.dashed', undefined, '虚线') },
                  ]}
                />
              </>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>
                  <span>{t('sketch.eraser_size', undefined, '橡皮擦大小')}</span>
                  <span>{eraserSize}px</span>
                </div>
                <DetentSlider min={8} max={96} step={2} defaultValue={28} value={eraserSize} onChange={setEraserSize} />
                <SegmentedChoice<EraserType>
                  value={eraserType}
                  onChange={setEraserType}
                  options={[
                    { value: 'STROKE', label: t('sketch.eraser.stroke', undefined, '整笔擦除') },
                    { value: 'PIXEL', label: t('sketch.eraser.pixel', undefined, '局部擦除') },
                  ]}
                />
              </>
            )}
          </div>
        )}
      </div>

      {/* Color Picker */}
      <ColorPickerModal
        open={colorPickerOpen}
        title={t('sketch.pen_color', undefined, '画笔颜色')}
        value={color}
        swatches={SKETCH_COLORS}
        onConfirm={(hex) => {
          colorCustomizedRef.current = true;
          setColor(hex);
          setTool('PEN');
          setColorPickerOpen(false);
        }}
        onClose={() => setColorPickerOpen(false)}
      />

      {/* Paper Background Dialog */}
      <ModalDialog
        open={paperDialogOpen}
        title={t('sketch.paper', undefined, '纸张样式')}
        onClose={() => setPaperDialogOpen(false)}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setPaperDialogOpen(false)}>
            {t('action.done', undefined, '完成')}
          </button>
        }
      >
        <div style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-semibold)' }}>
          {t('sketch.paper_pattern', undefined, '底纸纹理')}
        </div>
        <SegmentedChoice<PaperPattern>
          value={paperPattern}
          onChange={(next) => {
            setPaperPattern(next);
            setPaperPatternEdited(true);
          }}
          options={[
            { value: 'PLAIN', label: t('sketch.pattern.plain', undefined, '纯色') },
            { value: 'GRID', label: t('sketch.pattern.grid', undefined, '方格本') },
            { value: 'DOTS', label: t('sketch.pattern.dots', undefined, '点阵') },
            { value: 'LINES', label: t('sketch.pattern.lines', undefined, '横线') },
          ]}
        />
        <div style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-semibold)', marginTop: 4 }}>
          {t('sketch.paper_color', undefined, '纸张颜色')}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {PAPER_TINTS.map((tint) => {
            const active = paperColor === tint.value;
            return (
              <button
                key={tint.labelKey}
                type="button"
                onClick={() => setPaperColor(tint.value)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 999,
                  background: active
                    ? 'var(--md-sys-color-primary)'
                    : 'var(--md-sys-color-surface-container-low)',
                  color: active
                    ? 'var(--md-sys-color-on-primary)'
                    : 'var(--md-sys-color-on-surface)',
                  fontSize: 13,
                  fontWeight: 'var(--kigtts-weight-medium)',
                }}
              >
                {t(tint.labelKey, undefined, tint.label)}
              </button>
            );
          })}
        </div>
      </ModalDialog>

      {/* Clear Confirmation Dialog */}
      <ModalDialog
        open={clearDialogOpen}
        title={t('sketch.clear', undefined, '清空当前画板？')}
        onClose={() => setClearDialogOpen(false)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setClearDialogOpen(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={() => {
                setRedoStack([strokes]);
                setStrokes([]);
                setClearDialogOpen(false);
              }}
            >
              {t('action.clear', undefined, '清空')}
            </button>
          </>
        }
      >
        <span>{t('sketch.clear_body', undefined, '当前画板上的笔画将被移除。')}</span>
      </ModalDialog>

      {/* Sketch Gallery Modal */}
      <ModalDialog
        open={galleryOpen}
        title={t('sketch.artwork', undefined, '画板作品集')}
        onClose={() => setGalleryOpen(false)}
        maxWidth={560}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setGalleryOpen(false)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        {persisted.sketchGallery.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t(
              'sketch.gallery_empty_web',
              undefined,
              '还没有保存的画板作品。点击工具栏上的保存图标即可收录，之后随时可打开继续添笔。',
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
            {persisted.sketchGallery.map((art) => (
              <div
                key={art.id}
                style={{
                  borderRadius: 16,
                  overflow: 'hidden',
                  background: 'var(--md-sys-color-surface-container-low)',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <button
                  type="button"
                  onClick={() => loadArtwork(art)}
                  style={{
                    aspectRatio: '4/3',
                    width: '100%',
                    background: art.paperColor || '#ffffff',
                    overflow: 'hidden',
                  }}
                >
                  {art.thumbnailDataUrl ? (
                    <img
                      src={art.thumbnailDataUrl}
                      alt={art.title}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <SymbolIcon name="draw" size={28} />
                  )}
                </button>
                <div style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ flex: 1, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {art.title}
                  </span>
                  <button
                    type="button"
                    title={t('action.delete', undefined, '删除')}
                    onClick={() =>
                      updatePersisted((prev) => ({
                        ...prev,
                        sketchGallery: prev.sketchGallery.filter((g) => g.id !== art.id),
                      }))
                    }
                    style={{ color: 'var(--md-sys-color-error)', display: 'inline-flex' }}
                  >
                    <SymbolIcon name="delete_outline" size={18} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>
    </PageScaffold>
  );
};
