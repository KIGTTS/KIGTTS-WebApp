import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ExpressionAnchor, ExpressionEffect, ExpressionLayer } from '../../types/app';
import { SymbolIcon } from '../../components/BrandMark';
import { DetentSlider, M3Switch, ModalDialog } from '../../components/M3Controls';
import { useI18n } from '../../i18n/i18n';
import {
  compileExpressionEffect,
  computeLayerPlacement,
  createNewExpressionDraft,
  drawCompiledExpression,
  encodeImageFileToExpressionLayer,
  EXPRESSION_ANCHORS,
  EXPRESSION_LAYER_EDGE,
  EXPRESSION_PREVIEW_FACE,
  expressionThumbnailCacheKey,
  isBlurFaceEnabled,
  loadExpressionPreviewPortrait,
  parseExpressionPackText,
  renderExpressionThumbnailUrl,
  serializeExpressionPack,
  transformExpressionLayer,
  type CompiledWebExpression,
} from '../../utils/cameraExpressions';

type TranslateFn = (key: string, params?: Record<string, string | number>, fallback?: string) => string;

const ANCHOR_FALLBACKS: Record<ExpressionAnchor, string> = {
  FACE: '整张脸',
  EYES: '双眼',
  LEFT_EYE: '左眼',
  RIGHT_EYE: '右眼',
  MOUTH: '嘴巴',
  NOSE: '鼻尖',
  FOREHEAD: '额头',
};

// ---------------------------------------------------------------------------
// Cached 160x160 Avatar Thumbnail Hook (`ExpressionThumbnail.kt`)
// ---------------------------------------------------------------------------

export const ExpressionThumbnailImg: React.FC<{
  effect: ExpressionEffect;
  alt: string;
}> = ({ effect, alt }) => {
  const cacheKey = expressionThumbnailCacheKey(effect);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    renderExpressionThumbnailUrl(effect)
      .then((u) => {
        if (!cancelled && u) setUrl(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cacheKey, effect]);

  if (!url) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--md-sys-color-on-surface-variant)',
          opacity: 0.6,
        }}
      >
        <SymbolIcon name="face" size={26} />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      draggable={false}
      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
    />
  );
};

// ---------------------------------------------------------------------------
// Viewfinder Face Sticker Picker Drawer (`CameraFaceStickerPicker.kt`)
// ---------------------------------------------------------------------------

interface CameraExpressionPickerDrawerProps {
  effects: ExpressionEffect[];
  selectedId: string | null;
  vertical: boolean;
  visible: boolean;
  instant: boolean;
  clearanceStyle: React.CSSProperties;
  trackerState: 'idle' | 'loading' | 'ready' | 'error';
  t: TranslateFn;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  onOpenManager: () => void;
}

export const CameraExpressionPickerDrawer: React.FC<CameraExpressionPickerDrawerProps> = ({
  effects,
  selectedId,
  vertical,
  visible,
  instant,
  clearanceStyle,
  trackerState,
  t,
  onSelect,
  onClose,
  onOpenManager,
}) => {
  const renderTiles = () => (
    <>
      <button
        type="button"
        data-testid="camera-sticker-off"
        data-active={selectedId === null ? 'true' : 'false'}
        onClick={() => onSelect(null)}
        style={{
          position: 'relative',
          width: 80,
          height: 80,
          flexShrink: 0,
          borderRadius: 12,
          overflow: 'hidden',
          background: 'var(--md-sys-color-surface-container-high)',
          color: 'var(--md-sys-color-on-surface)',
          border:
            selectedId === null
              ? '3px solid var(--md-sys-color-primary)'
              : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <SymbolIcon name="block" size={26} style={{ marginBottom: 10, opacity: 0.82 }} />
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 34,
            background: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.78))',
            display: 'flex',
            alignItems: 'flex-end',
            padding: '0 7px 5px',
          }}
        >
          <span
            style={{
              color: '#fff',
              fontSize: 11.5,
              fontWeight: selectedId === null ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
            }}
          >
            {t('option.off', undefined, '关闭')}
          </span>
        </div>
      </button>

      {effects.map((fx) => {
        const active = selectedId === fx.id;
        return (
          <button
            key={fx.id}
            type="button"
            data-testid={`camera-sticker-${fx.id}`}
            data-active={active ? 'true' : 'false'}
            onClick={() => onSelect(fx.id)}
            style={{
              position: 'relative',
              width: 80,
              height: 80,
              flexShrink: 0,
              borderRadius: 12,
              overflow: 'hidden',
              background: 'var(--md-sys-color-surface-container-high)',
              border: active
                ? '3px solid var(--md-sys-color-primary)'
                : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
              padding: 0,
            }}
          >
            <ExpressionThumbnailImg effect={fx} alt={fx.name} />
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: 36,
                background: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.78))',
                display: 'flex',
                alignItems: 'flex-end',
                padding: '0 7px 5px',
                textAlign: 'left',
              }}
            >
              <span
                style={{
                  color: '#fff',
                  fontSize: 11.5,
                  fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                  lineHeight: 1.18,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {fx.name}
              </span>
            </div>
          </button>
        );
      })}
    </>
  );

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      data-testid="camera-sticker-picker"
      data-tracker-state={trackerState}
      className={`cam-filters-drawer ${vertical ? 'is-vertical' : ''} ${visible ? 'is-open' : ''} ${instant ? 'is-instant' : ''}`}
      style={clearanceStyle}
    >
      {vertical ? (
        <>
          <div
            style={{
              width: 40,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <button
              type="button"
              className="plain-icon-btn"
              style={{ width: 38, height: 38 }}
              title={t('action.close', undefined, '关闭')}
              onClick={onClose}
            >
              <SymbolIcon name="chevron_right" size={22} />
            </button>
            <button
              type="button"
              data-testid="camera-sticker-manage-btn"
              className="plain-icon-btn"
              style={{ width: 38, height: 38 }}
              title={t('expression.edit', undefined, '编辑贴纸')}
              onClick={onOpenManager}
            >
              <SymbolIcon name="edit" size={20} />
            </button>
            {trackerState === 'loading' && (
              <span
                title={t('expression.model_loading_title', undefined, '正在初始化面部追踪模型')}
                style={{
                  fontSize: 10,
                  color: 'var(--md-sys-color-primary)',
                  writingMode: 'vertical-rl',
                  marginTop: 'auto',
                  opacity: 0.85,
                }}
              >
                {t('expression.model_loading_btn', undefined, '加载模型…')}
              </span>
            )}
          </div>
          <div
            data-testid="camera-sticker-strip"
            style={{
              width: 80,
              height: '100%',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              scrollbarWidth: 'none',
            }}
          >
            {renderTiles()}
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 40 }}>
            <span
              style={{
                flex: 1,
                paddingLeft: 4,
                fontSize: 13.5,
                fontWeight: 'var(--kigtts-weight-semibold)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <span>{t('expression.title', undefined, '面部贴纸')}</span>
              {trackerState === 'loading' && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 'var(--kigtts-weight-medium)',
                    color: 'var(--md-sys-color-primary)',
                  }}
                >
                  {t('expression.model_loading', undefined, '模型加载中…')}
                </span>
              )}
              {trackerState === 'error' && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 'var(--kigtts-weight-medium)',
                    color: 'var(--md-sys-color-error)',
                  }}
                >
                  {t('expression.model_failed', undefined, '追踪模型加载失败')}
                </span>
              )}
            </span>
            <button
              type="button"
              data-testid="camera-sticker-manage-btn"
              className="plain-icon-btn"
              style={{ width: 38, height: 38 }}
              title={t('expression.edit', undefined, '编辑贴纸')}
              onClick={onOpenManager}
            >
              <SymbolIcon name="edit" size={20} />
            </button>
            <button
              type="button"
              className="plain-icon-btn"
              style={{ width: 38, height: 38 }}
              title={t('action.close', undefined, '关闭')}
              onClick={onClose}
            >
              <SymbolIcon name="expand_more" size={22} />
            </button>
          </div>
          <div
            data-testid="camera-sticker-strip"
            style={{
              display: 'flex',
              gap: 8,
              overflowX: 'auto',
              paddingBottom: 2,
              scrollbarWidth: 'none',
            }}
          >
            {renderTiles()}
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Interactive Avatar Preview Canvas (`ExpressionArtPreview.kt`)
// ---------------------------------------------------------------------------

const ExpressionArtPreviewCanvas: React.FC<{
  effect: ExpressionEffect;
  selectedLayerIdx: number;
  onChangeLayer: (idx: number, next: ExpressionLayer) => void;
}> = ({ effect, selectedLayerIdx, onChangeLayer }) => {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compiledRef = useRef<CompiledWebExpression | null>(null);
  const portraitRef = useRef<{ faceless: boolean; img: HTMLImageElement } | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const effectRef = useRef(effect);
  effectRef.current = effect;
  const selectedRef = useRef(selectedLayerIdx);
  selectedRef.current = selectedLayerIdx;

  const blurFace = isBlurFaceEnabled(effect);
  const artworkSig = expressionThumbnailCacheKey(effect);

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadExpressionPreviewPortrait(blurFace), compileExpressionEffect(effect)])
      .then(([img, comp]) => {
        if (cancelled) return;
        portraitRef.current = { faceless: blurFace, img };
        compiledRef.current = comp;
        setRenderTick((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [blurFace, artworkSig, effect]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 260;
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const scale = size / EXPRESSION_LAYER_EDGE;
    ctx.save();
    ctx.scale(scale, scale);
    if (portraitRef.current) {
      ctx.drawImage(portraitRef.current.img, 0, 0, EXPRESSION_LAYER_EDGE, EXPRESSION_LAYER_EDGE);
      ctx.fillStyle = 'rgba(128, 128, 128, 0.14)';
      ctx.fillRect(0, 0, EXPRESSION_LAYER_EDGE, EXPRESSION_LAYER_EDGE);
    }
    if (compiledRef.current) {
      drawCompiledExpression(
        ctx,
        { ...compiledRef.current, effect, blurFace: false },
        [EXPRESSION_PREVIEW_FACE],
        EXPRESSION_LAYER_EDGE,
      );
    }

    // Draw active anchor indicator (`drawTrackingPoints`)
    const layer = effect.layers[selectedLayerIdx];
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim() || '#1a696c';
    if (layer) {
      const f = EXPRESSION_PREVIEW_FACE;
      const eyeCx = (f.leftEye.x + f.rightEye.x) * 0.5;
      const eyeCy = (f.leftEye.y + f.rightEye.y) * 0.5;
      const eyeDist = Math.hypot(f.rightEye.x - f.leftEye.x, f.rightEye.y - f.leftEye.y);
      const pts: { x: number; y: number }[] = [];
      if (layer.anchor === 'FACE') {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(f.left, f.top, f.right - f.left, f.bottom - f.top, 20);
        ctx.stroke();
      } else if (layer.anchor === 'EYES') {
        pts.push(f.leftEye, f.rightEye);
      } else if (layer.anchor === 'LEFT_EYE') {
        pts.push(f.leftEye);
      } else if (layer.anchor === 'RIGHT_EYE') {
        pts.push(f.rightEye);
      } else if (layer.anchor === 'NOSE') {
        pts.push(f.nose);
      } else if (layer.anchor === 'MOUTH') {
        pts.push({ x: (f.leftMouth.x + f.rightMouth.x) * 0.5, y: (f.leftMouth.y + f.rightMouth.y) * 0.5 });
      } else if (layer.anchor === 'FOREHEAD') {
        pts.push({ x: eyeCx, y: eyeCy - 0.65 * eyeDist });
      }
      for (const pt of pts) {
        ctx.fillStyle = 'rgba(26, 105, 108, 0.22)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw selection frame around selected layer
      const p = computeLayerPlacement(layer, f);
      ctx.save();
      ctx.translate(p.centerX, p.centerY);
      ctx.rotate((p.angleDeg * Math.PI) / 180);
      ctx.strokeStyle = accent;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.6;
      ctx.strokeRect(-p.edge * 0.5, -p.edge * 0.5, p.edge, p.edge);
      ctx.restore();
    }
    ctx.restore();
  }, [effect, selectedLayerIdx, renderTick]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const dx = ((e.clientX - drag.lastX) * EXPRESSION_LAYER_EDGE) / rect.width;
    const dy = ((e.clientY - drag.lastY) * EXPRESSION_LAYER_EDGE) / rect.height;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    const idx = selectedRef.current;
    const layer = effectRef.current.layers[idx];
    if (!layer) return;
    onChangeLayer(idx, transformExpressionLayer(layer, EXPRESSION_PREVIEW_FACE, dx, dy, 1, 0));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  return (
    <div
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        padding: 10,
        borderRadius: 18,
        background: 'var(--md-sys-color-surface-container-low)',
      }}
    >
      <canvas
        ref={canvasRef}
        data-testid="expression-preview"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: 240,
          height: 240,
          borderRadius: 14,
          touchAction: 'none',
          cursor: 'grab',
          display: 'block',
        }}
      />
      <span style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
        {t('expression.drag_preview_hint', undefined, '可直接拖动预览图微调当前图层位置')}
      </span>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Expression Manager & Custom Editor Modal (`CameraExpressionManagementPage.kt` + `ExpressionDraftEditor.kt`)
// ---------------------------------------------------------------------------

interface CameraExpressionManagerModalProps {
  open: boolean;
  effects: ExpressionEffect[];
  selectedId: string | null;
  t: TranslateFn;
  onClose: () => void;
  onApply: (id: string | null) => void;
  onSaveEffect: (effect: ExpressionEffect) => void;
  onDeleteEffect: (id: string) => void;
  onImportPack: (effects: ExpressionEffect[]) => void;
  showToast: (msg: string) => void;
}

export const CameraExpressionManagerModal: React.FC<CameraExpressionManagerModalProps> = ({
  open,
  effects,
  selectedId,
  t,
  onClose,
  onApply,
  onSaveEffect,
  onDeleteEffect,
  onImportPack,
  showToast,
}) => {
  const [draft, setDraft] = useState<ExpressionEffect | null>(null);
  const [layerIdx, setLayerIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const packInputRef = useRef<HTMLInputElement | null>(null);
  const layerFileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceLayerTargetRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setDraft(null);
      setLayerIdx(0);
    }
  }, [open]);

  const handleImportPackFile = async (file: File) => {
    try {
      const text = await file.text();
      const pack = parseExpressionPackText(text);
      onImportPack(pack.effects);
      showToast(t('expression.installed', undefined, '已添加面部贴纸'));
    } catch {
      showToast(t('expression.file_invalid', undefined, '无法读取或保存贴纸，请检查文件或存储空间'));
    }
  };

  const handleExportEffect = (effect: ExpressionEffect) => {
    try {
      const json = serializeExpressionPack(effect);
      const blob = new Blob([json], { type: 'application/vnd.kigtts.expression+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${effect.name.replace(/[\\/:*?"<>|]/g, '_') || 'sticker'}.kigexpression`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(t('expression.exported', undefined, '已导出 .kigexpression 文件'));
    } catch {
      showToast(t('expression.file_invalid', undefined, '无法读取或保存贴纸'));
    }
  };

  const handleLayerImageFile = async (file: File) => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const newLayer = await encodeImageFileToExpressionLayer(file);
      const target = replaceLayerTargetRef.current;
      replaceLayerTargetRef.current = null;
      setDraft((prev) => {
        if (!prev) return prev;
        if (target !== null && target >= 0 && target < prev.layers.length) {
          const nextLayers = prev.layers.map((l, i) =>
            i === target ? { ...l, svg: newLayer.svg, bitmapWebp: newLayer.bitmapWebp } : l,
          );
          return { ...prev, layers: nextLayers };
        }
        if (prev.layers.length >= 8) return prev;
        setLayerIdx(prev.layers.length);
        return { ...prev, layers: [...prev.layers, newLayer] };
      });
    } catch {
      showToast(t('photo.sticker_import_failed', undefined, '无法导入图片作为贴纸图层'));
    } finally {
      setBusy(false);
    }
  };

  const updateDraftLayer = useCallback((idx: number, nextLayer: ExpressionLayer) => {
    setDraft((prev) => {
      if (!prev || idx < 0 || idx >= prev.layers.length) return prev;
      const layers = prev.layers.slice();
      layers[idx] = nextLayer;
      return { ...prev, layers };
    });
  }, []);

  if (!open) return null;

  const activeLayer = draft ? draft.layers[Math.min(layerIdx, draft.layers.length - 1)] : null;

  return (
    <ModalDialog
      open={open}
      title={draft ? t('expression.edit', undefined, '编辑贴纸') : t('expression.title', undefined, '面部贴纸')}
      onClose={() => {
        if (draft) {
          setDraft(null);
          setLayerIdx(0);
        } else {
          onClose();
        }
      }}
      maxWidth={460}
      actions={
        draft ? (
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              onClick={() => {
                setDraft(null);
                setLayerIdx(0);
              }}
            >
              {t('expression.back_list', undefined, '返回列表')}
            </button>
            <button
              type="button"
              data-testid="camera-expression-save"
              className="m3e-btn m3e-btn-filled"
              disabled={!draft.name.trim() || busy}
              onClick={() => {
                if (!draft.name.trim()) return;
                const saved: ExpressionEffect = { ...draft, name: draft.name.trim() };
                onSaveEffect(saved);
                onApply(saved.id);
                setDraft(null);
                setLayerIdx(0);
                showToast(t('expression.saved_applied', undefined, '贴纸已保存并启用'));
              }}
            >
              {t('action.save', undefined, '保存')}
            </button>
          </>
        ) : (
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
            {t('action.close', undefined, '关闭')}
          </button>
        )
      }
    >
      <input
        ref={packInputRef}
        type="file"
        accept=".kigexpression,.json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImportPackFile(f);
        }}
      />
      <input
        ref={layerFileInputRef}
        type="file"
        accept="image/*,.svg"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleLayerImageFile(f);
        }}
      />

      {!draft ? (
        <div data-testid="camera-expression-manager" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="camera-expression-new"
              className="m3e-btn m3e-btn-tonal"
              onClick={() => {
                setDraft(createNewExpressionDraft());
                setLayerIdx(0);
              }}
            >
              <SymbolIcon name="add" size={18} />
              <span>{t('expression.new', undefined, '新建贴纸')}</span>
            </button>
            <button
              type="button"
              data-testid="camera-expression-import"
              className="m3e-btn m3e-btn-outlined"
              onClick={() => packInputRef.current?.click()}
            >
              <SymbolIcon name="file_open" size={18} />
              <span>{t('expression.import', undefined, '导入面部贴纸')}</span>
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxHeight: '52vh',
              overflowY: 'auto',
              paddingRight: 2,
            }}
          >
            {effects.map((fx) => {
              const isSelected = fx.id === selectedId;
              const isRemovable = !fx.id.startsWith('builtin.');
              return (
                <div
                  key={fx.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 14,
                    background: isSelected
                      ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 55%, var(--md-sys-color-surface-container-low))'
                      : 'var(--md-sys-color-surface-container-low)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDraft({
                        ...fx,
                        layers: fx.layers.map((l) => ({ ...l })),
                      });
                      setLayerIdx(0);
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left',
                      color: 'var(--md-sys-color-on-surface)',
                    }}
                  >
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 10,
                        overflow: 'hidden',
                        flexShrink: 0,
                        background: 'var(--md-sys-color-surface-container-high)',
                      }}
                    >
                      <ExpressionThumbnailImg effect={fx} alt={fx.name} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 'var(--kigtts-weight-semibold)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {fx.name}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                        {t('expression.layer_count', { count: fx.layers.length }, `${fx.layers.length} 个图层`)}
                        {isSelected ? ` · ${t('expression.in_use', undefined, '使用中')}` : ''}
                      </div>
                    </div>
                  </button>

                  {!isSelected && (
                    <button
                      type="button"
                      className="plain-icon-btn"
                      title={t('expression.apply', undefined, '使用贴纸')}
                      onClick={() => {
                        onApply(fx.id);
                        onClose();
                      }}
                    >
                      <SymbolIcon name="check" size={19} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="plain-icon-btn"
                    title={t('expression.share', undefined, '导出贴纸')}
                    onClick={() => handleExportEffect(fx)}
                  >
                    <SymbolIcon name="download" size={19} />
                  </button>
                  {isRemovable && (
                    <button
                      type="button"
                      className="plain-icon-btn"
                      title={t('expression.remove', undefined, '删除贴纸')}
                      onClick={() => onDeleteEffect(fx.id)}
                      style={{ color: 'var(--md-sys-color-error)' }}
                    >
                      <SymbolIcon name="delete" size={19} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          data-testid="camera-expression-editor"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            maxHeight: '62vh',
            overflowY: 'auto',
            paddingRight: 2,
          }}
        >
          <ExpressionArtPreviewCanvas
            effect={draft}
            selectedLayerIdx={Math.min(layerIdx, draft.layers.length - 1)}
            onChangeLayer={updateDraftLayer}
          />

          <input
            type="text"
            data-testid="expression-name"
            className="m3e-field"
            value={draft.name}
            maxLength={80}
            placeholder={t('expression.name', undefined, '贴纸名称')}
            onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
              {t('expression.blur_base', undefined, '模糊面部')}
            </span>
            <M3Switch
              checked={isBlurFaceEnabled(draft)}
              onChange={(v) => setDraft((prev) => (prev ? { ...prev, blurFace: v } : prev))}
            />
          </div>

          {/* Layer tabs + add/remove */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ flex: 1, display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none' }}>
              {draft.layers.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  className={`m3e-chip ${i === layerIdx ? 'is-selected' : ''}`}
                  onClick={() => setLayerIdx(i)}
                >
                  {t('expression.layer', { number: i + 1 }, `图层 ${i + 1}`)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="plain-icon-btn"
              disabled={draft.layers.length >= 8 || busy}
              title={t('expression.add_layer', undefined, '添加图层')}
              onClick={() => {
                replaceLayerTargetRef.current = null;
                layerFileInputRef.current?.click();
              }}
            >
              <SymbolIcon name="add" size={20} />
            </button>
            <button
              type="button"
              className="plain-icon-btn"
              disabled={draft.layers.length <= 1 || busy}
              title={t('expression.remove_layer', undefined, '移除图层')}
              onClick={() => {
                setDraft((prev) => {
                  if (!prev || prev.layers.length <= 1) return prev;
                  const next = prev.layers.filter((_, i) => i !== layerIdx);
                  setLayerIdx((cur) => Math.min(cur, next.length - 1));
                  return { ...prev, layers: next };
                });
              }}
            >
              <SymbolIcon name="delete_outline" size={20} />
            </button>
          </div>

          {activeLayer && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  data-testid="expression-replace-photo"
                  className="m3e-btn m3e-btn-tonal"
                  disabled={busy}
                  onClick={() => {
                    replaceLayerTargetRef.current = layerIdx;
                    layerFileInputRef.current?.click();
                  }}
                >
                  <SymbolIcon name="image" size={18} />
                  <span>{t('expression.replace_photo', undefined, '从相册/SVG更换')}</span>
                </button>
                <button
                  type="button"
                  className={`m3e-chip ${activeLayer.flipX ? 'is-selected' : ''}`}
                  onClick={() => updateDraftLayer(layerIdx, { ...activeLayer, flipX: !activeLayer.flipX })}
                >
                  <SymbolIcon name="flip" size={16} />
                  <span>{t('expression.flip_h', undefined, '水平翻转')}</span>
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 12.5, fontWeight: 'var(--kigtts-weight-semibold)' }}>
                  {t('expression.anchor', undefined, '跟踪位置')}
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {EXPRESSION_ANCHORS.map((anchor) => (
                    <button
                      key={anchor}
                      type="button"
                      className={`m3e-chip ${activeLayer.anchor === anchor ? 'is-selected' : ''}`}
                      onClick={() => updateDraftLayer(layerIdx, { ...activeLayer, anchor })}
                    >
                      {t(`expression.anchor.${anchor.toLowerCase()}`, undefined, ANCHOR_FALLBACKS[anchor])}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
                  {t('expression.fringe', undefined, '当前图层刘海裁剪')}
                </span>
                <M3Switch
                  checked={Boolean(activeLayer.hideUnderFringe)}
                  onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, hideUnderFringe: v })}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                    {t('expression.adjust.scale', undefined, '大小')} ({Math.round(activeLayer.scale * 100)}%)
                  </div>
                  <DetentSlider
                    min={0.15}
                    max={3}
                    step={0.05}
                    defaultValue={1}
                    value={activeLayer.scale}
                    onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, scale: v })}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                    {t('expression.adjust.x', undefined, '左右位置')} ({activeLayer.x.toFixed(2)})
                  </div>
                  <DetentSlider
                    min={-1}
                    max={1}
                    step={0.02}
                    defaultValue={0}
                    value={activeLayer.x}
                    onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, x: v })}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                    {t('expression.adjust.y', undefined, '上下位置')} ({activeLayer.y.toFixed(2)})
                  </div>
                  <DetentSlider
                    min={-1}
                    max={1}
                    step={0.02}
                    defaultValue={0}
                    value={activeLayer.y}
                    onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, y: v })}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                    {t('expression.adjust.rotation', undefined, '旋转')} ({Math.round(activeLayer.rotation)}°)
                  </div>
                  <DetentSlider
                    min={-180}
                    max={180}
                    step={1}
                    defaultValue={0}
                    value={activeLayer.rotation}
                    onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, rotation: v })}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 4 }}>
                    {t('expression.adjust.opacity', undefined, '透明度')} ({Math.round(activeLayer.opacity * 100)}%)
                  </div>
                  <DetentSlider
                    min={0.1}
                    max={1}
                    step={0.05}
                    defaultValue={1}
                    value={activeLayer.opacity}
                    onChange={(v) => updateDraftLayer(layerIdx, { ...activeLayer, opacity: v })}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </ModalDialog>
  );
};
