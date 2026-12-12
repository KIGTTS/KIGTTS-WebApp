import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, getMediaObjectUrl, saveMediaBlob } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type {
  AlbumPhoto,
  PhotoFilterId,
  PolaroidFormat,
  PolaroidFrameKey,
  WatermarkStyle,
} from '../../types/app';
import {
  applyColorMatrixToCanvas,
  PHOTO_FILTERS,
  POLAROID_FORMATS,
  POLAROID_FRAMES,
} from '../../data/presets';
import { DetentSlider, ModalDialog, PageScaffold, SegmentedChoice } from '../../components/M3Controls';
import { drawLogoWordmarkOnCanvas, LogoWordmark, SymbolIcon } from '../../components/BrandMark';
import { WatermarkPickerContent } from '../../components/WatermarkPickerContent';
import { useCameraLookThumbnails } from '../../utils/cameraLookThumbnails';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';

type EditorTab = 'FRAME' | 'FILTER' | 'CAPTION';

function formatPhotoTimestamp(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

function formatCheckInTime(ts: number): { time: string; date: string } {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return { time: `${hh}:${min}`, date: `${yyyy}.${mm}.${dd}` };
}

/** Shared high-fidelity live photo preview (Polaroid paper or Watermark card with clean KIGTTS LogoWordmark). */
const RenderedPhotoCard: React.FC<{
  photo: AlbumPhoto;
  src?: string;
  maxHeight: string;
  immersive?: boolean;
}> = ({ photo, src, maxHeight, immersive = false }) => {
  const filterDef = PHOTO_FILTERS.find((f) => f.id === photo.filter) ?? PHOTO_FILTERS[0];
  const frameDef = POLAROID_FRAMES.find((f) => f.id === photo.polaroidFrame) ?? POLAROID_FRAMES[0];
  const strength = Math.max(0, Math.min(1, photo.filterStrength ?? 1));
  const showFilter = photo.filter !== 'ORIGINAL' && strength > 0.01 && filterDef.cssPreview !== 'none';
  const { time, date } = formatCheckInTime(photo.createdAt);

  if (photo.kind === 'VIDEO') {
    return (
      <video
        src={src}
        controls
        playsInline
        style={{
          maxWidth: '100%',
          maxHeight,
          borderRadius: immersive ? 12 : 18,
          background: '#000',
        }}
      />
    );
  }

  if (photo.polaroidFormat) {
    return (
      <div
        style={{
          width: '100%',
          maxWidth: immersive ? 360 : 300,
          background: frameDef.bg,
          color: frameDef.textColor,
          padding: '16px 16px 20px',
          borderRadius: 10,
          boxShadow: immersive ? '0 18px 48px rgba(0,0,0,0.5)' : '0 12px 32px rgba(0,0,0,0.18)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: `${POLAROID_FORMATS[photo.polaroidFormat].photoAspect}`,
            overflow: 'hidden',
            borderRadius: photo.polaroidFrame === 'soft' ? 12 : 3,
            border: frameDef.borderColor ? `1.5px solid ${frameDef.borderColor}` : undefined,
            background: '#111',
          }}
        >
          {src && (
            <>
              <img
                src={src}
                alt=""
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              {showFilter && (
                <img
                  src={src}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    filter: filterDef.cssPreview,
                    opacity: strength,
                    pointerEvents: 'none',
                  }}
                />
              )}
            </>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          {photo.caption ? (
            <div style={{ textAlign: 'center', fontSize: 16, fontWeight: 'var(--kigtts-weight-semibold)' }}>{photo.caption}</div>
          ) : (
            <LogoWordmark height={17} style={{ color: frameDef.textColor, opacity: 0.85 }} />
          )}
          <div style={{ fontSize: 11.5, opacity: 0.56 }}>{date}</div>
        </div>
      </div>
    );
  }

  const isLightBand = photo.watermark === 'CLASSIC';
  const hasBottomBand = photo.watermark === 'CLASSIC' || photo.watermark === 'STANDARD';

  return (
    <div
      style={{
        position: 'relative',
        maxWidth: immersive ? 'min(94vw, 520px)' : 420,
        borderRadius: immersive ? 10 : 18,
        overflow: 'hidden',
        boxShadow: immersive ? '0 14px 44px rgba(0,0,0,0.45)' : '0 8px 26px rgba(0,0,0,0.16)',
        background: isLightBand ? '#FFFFFF' : '#141A1B',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <div style={{ position: 'relative' }}>
        {src && (
          <>
            <img
              src={src}
              alt=""
              draggable={false}
              style={{
                display: 'block',
                width: '100%',
                maxHeight,
                objectFit: 'contain',
              }}
            />
            {showFilter && (
              <img
                src={src}
                alt=""
                aria-hidden="true"
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  filter: filterDef.cssPreview,
                  opacity: strength,
                  pointerEvents: 'none',
                }}
              />
            )}
          </>
        )}

        {/* Check-in Overlay Watermark: bottom-left time/date/caption + bottom-right clean KIGTTS LogoWordmark */}
        {photo.watermark === 'CHECK_IN' && (
          <div
            data-testid="watermark-checkin-overlay"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              padding: '22px 14px 12px',
              background: 'linear-gradient(to top, rgba(0,0,0,0.52), transparent)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: 12,
              color: '#FFFFFF',
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                minWidth: 0,
                textShadow: '0 1px 6px rgba(0,0,0,0.72)',
              }}
            >
              <span style={{ fontSize: 18, fontWeight: 'var(--kigtts-weight-bold)', lineHeight: 1.1, letterSpacing: 0.4 }}>
                {time}
              </span>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 'var(--kigtts-weight-medium)',
                  opacity: 0.92,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {photo.caption ? `${date} · ${photo.caption}` : date}
              </span>
            </div>
            <LogoWordmark
              height={18}
              style={{
                color: '#FFFFFF',
                filter: 'drop-shadow(0 1px 4px rgba(0,0,0,0.72))',
              }}
            />
          </div>
        )}
      </div>

      {/* Classic / Standard Bottom Watermark Band with clean KIGTTS LogoWordmark */}
      {hasBottomBand && (
        <div
          data-testid="watermark-band"
          style={{
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            color: isLightBand ? '#182124' : '#FFFFFF',
          }}
        >
          <LogoWordmark height={18} style={{ color: isLightBand ? '#182124' : '#FFFFFF' }} />
          <span
            style={{
              fontWeight: 'var(--kigtts-weight-medium)',
              opacity: 0.76,
              fontSize: 12,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {photo.caption || `${date} ${time}`}
          </span>
        </div>
      )}
    </div>
  );
};

/** Full-screen dark photo preview matching native `AlbumPreview.kt` (zoom, swipe, actions, separate Edit entry). */
const AlbumPreviewOverlay: React.FC<{
  photos: AlbumPhoto[];
  currentId: string;
  urls: Record<string, string>;
  onSelectId: (id: string) => void;
  onClose: () => void;
  onOpenEditor: (photo: AlbumPhoto) => void;
  onExport: (photo: AlbumPhoto) => void;
  onAddQuickCard: (photo: AlbumPhoto) => void;
  onDelete: (photo: AlbumPhoto) => void;
}> = ({
  photos,
  currentId,
  urls,
  onSelectId,
  onClose,
  onOpenEditor,
  onExport,
  onAddQuickCard,
  onDelete,
}) => {
  const index = Math.max(
    0,
    photos.findIndex((p) => p.id === currentId),
  );
  const photo = photos[index] || null;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastTapRef = useRef(0);

  // Reset zoom & pan whenever switching photo
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [currentId]);

  const goPrev = useCallback(() => {
    if (index > 0) onSelectId(photos[index - 1].id);
  }, [index, photos, onSelectId]);

  const goNext = useCallback(() => {
    if (index < photos.length - 1) onSelectId(photos[index + 1].id);
  }, [index, photos, onSelectId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (deleteDialogOpen) return;
      if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteDialogOpen, goPrev, goNext, onClose]);

  if (!photo) return null;

  const clampPan = (nx: number, ny: number, z: number) => {
    const maxX = Math.max(0, (window.innerWidth * (z - 1)) / 2);
    const maxY = Math.max(0, (window.innerHeight * 0.7 * (z - 1)) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  };

  return (
    <div
      data-testid="album-preview"
      data-allow-multitouch="true"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#000000',
        color: '#FFFFFF',
        display: 'flex',
        flexDirection: 'column',
        paddingTop: 'var(--kigtts-safe-top)',
        paddingBottom: 'var(--kigtts-safe-bottom)',
        paddingLeft: 'var(--kigtts-safe-left)',
        paddingRight: 'var(--kigtts-safe-right)',
        overflow: 'hidden',
      }}
    >
      {/* Top Preview Bar */}
      <header
        style={{
          height: 56,
          padding: '0 8px 0 6px',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFFFFF' }}
          aria-label="返回相册"
          onClick={onClose}
        >
          <SymbolIcon name="arrow_back" size={24} />
        </button>
        <div style={{ fontSize: 15, fontWeight: 'var(--kigtts-weight-semibold)' }}>
          {index + 1} / {photos.length}
        </div>
        <div style={{ marginLeft: 'auto', fontSize: 12.5, color: 'rgba(255,255,255,0.72)', paddingRight: 8 }}>
          {formatPhotoTimestamp(photo.createdAt)}
        </div>
      </header>

      {/* Center Interactive Viewport (Pinch Zoom + Double-Tap Zoom + Swipe Prev/Next) */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '8px 14px',
          overflow: 'hidden',
          touchAction: 'none',
        }}
        onTouchStart={(e) => {
          if (photo.kind === 'VIDEO') return;
          if (e.touches.length === 2) {
            const d = Math.hypot(
              e.touches[1].clientX - e.touches[0].clientX,
              e.touches[1].clientY - e.touches[0].clientY,
            );
            pinchRef.current = { dist: Math.max(12, d), zoom };
            swipeStartRef.current = null;
            panStartRef.current = null;
            return;
          }
          if (e.touches.length === 1) {
            const t0 = e.touches[0];
            if (zoom > 1.02) {
              panStartRef.current = { x: t0.clientX, y: t0.clientY, panX: pan.x, panY: pan.y };
            } else {
              swipeStartRef.current = { x: t0.clientX, y: t0.clientY, time: performance.now() };
            }
          }
        }}
        onTouchMove={(e) => {
          if (photo.kind === 'VIDEO') return;
          if (e.touches.length === 2 && pinchRef.current) {
            const d = Math.hypot(
              e.touches[1].clientX - e.touches[0].clientX,
              e.touches[1].clientY - e.touches[0].clientY,
            );
            const nextZoom = Math.max(1, Math.min(4, pinchRef.current.zoom * (d / pinchRef.current.dist)));
            setZoom(nextZoom);
            if (nextZoom <= 1.01) setPan({ x: 0, y: 0 });
            else setPan((p) => clampPan(p.x, p.y, nextZoom));
            return;
          }
          if (e.touches.length === 1 && panStartRef.current && zoom > 1.02) {
            const t0 = e.touches[0];
            const nx = panStartRef.current.panX + (t0.clientX - panStartRef.current.x);
            const ny = panStartRef.current.panY + (t0.clientY - panStartRef.current.y);
            setPan(clampPan(nx, ny, zoom));
          }
        }}
        onTouchEnd={(e) => {
          if (e.touches.length < 2) pinchRef.current = null;
          if (e.touches.length === 0) {
            panStartRef.current = null;
            const sw = swipeStartRef.current;
            swipeStartRef.current = null;
            if (sw && zoom <= 1.02 && e.changedTouches.length > 0) {
              const t0 = e.changedTouches[0];
              const dx = t0.clientX - sw.x;
              const dy = t0.clientY - sw.y;
              if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                if (dx < 0) goNext();
                else goPrev();
              }
            }
          }
        }}
        onClick={() => {
          if (photo.kind === 'VIDEO') return;
          const now = performance.now();
          if (now - lastTapRef.current < 280) {
            if (zoom > 1.05) {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            } else {
              setZoom(2.25);
            }
            lastTapRef.current = 0;
          } else {
            lastTapRef.current = now;
          }
        }}
      >
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transition: pinchRef.current || panStartRef.current ? 'none' : 'transform 180ms ease-out',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            maxWidth: '100%',
            maxHeight: '100%',
          }}
        >
          <RenderedPhotoCard photo={photo} src={urls[photo.id]} maxHeight="68dvh" immersive />
        </div>

        {/* Side Prev / Next navigation arrows when browsing multiple photos */}
        {index > 0 && zoom <= 1.05 && (
          <button
            type="button"
            className="plain-icon-btn"
            aria-label="上一张"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            style={{
              position: 'absolute',
              left: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              background: 'rgba(255,255,255,0.14)',
              color: '#FFFFFF',
            }}
          >
            <SymbolIcon name="chevron_left" size={26} />
          </button>
        )}
        {index < photos.length - 1 && zoom <= 1.05 && (
          <button
            type="button"
            className="plain-icon-btn"
            aria-label="下一张"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            style={{
              position: 'absolute',
              right: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              background: 'rgba(255,255,255,0.14)',
              color: '#FFFFFF',
            }}
          >
            <SymbolIcon name="chevron_right" size={26} />
          </button>
        )}
      </div>

      {/* Bottom Action Bar (matching AlbumPreview.kt: Download / Quick Card / Edit / Delete) */}
      <footer
        style={{
          padding: '10px 16px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-evenly',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFFFFF', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 14px', gap: 3 }}
          onClick={() => onExport(photo)}
        >
          <SymbolIcon name="download" size={22} />
          <span style={{ fontSize: 11, opacity: 0.85 }}>导出</span>
        </button>

        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFFFFF', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 14px', gap: 3 }}
          onClick={() => onAddQuickCard(photo)}
        >
          <SymbolIcon name="add_to_photos" size={22} />
          <span style={{ fontSize: 11, opacity: 0.85 }}>快捷卡片</span>
        </button>

        {photo.kind === 'IMAGE' && (
          <button
            type="button"
            className="plain-icon-btn"
            data-testid="album-preview-edit-btn"
            style={{ color: '#FFFFFF', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 14px', gap: 3 }}
            onClick={() => onOpenEditor(photo)}
          >
            <SymbolIcon name="edit" size={22} />
            <span style={{ fontSize: 11, opacity: 0.85 }}>编辑</span>
          </button>
        )}

        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFB4AB', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 14px', gap: 3 }}
          onClick={() => setDeleteDialogOpen(true)}
        >
          <SymbolIcon name="delete_outline" size={22} />
          <span style={{ fontSize: 11, opacity: 0.9 }}>删除</span>
        </button>
      </footer>

      <ModalDialog
        open={deleteDialogOpen}
        title={photo.kind === 'VIDEO' ? '删除这段视频？' : '删除这张照片？'}
        onClose={() => setDeleteDialogOpen(false)}
        maxWidth={360}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setDeleteDialogOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              style={{ background: 'var(--md-sys-color-error)', color: 'var(--md-sys-color-on-error)' }}
              onClick={() => {
                setDeleteDialogOpen(false);
                onDelete(photo);
              }}
            >
              删除
            </button>
          </>
        }
      >
        <div style={{ fontSize: 13.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          删除后将从网页本地相册移除，无法撤销。
        </div>
      </ModalDialog>
    </div>
  );
};

/** Separate dedicated Photo & Polaroid Editor (opened explicitly from Preview's "编辑" button). */
const AlbumPhotoEditor: React.FC<{
  photo: AlbumPhoto;
  src?: string;
  onCancel: () => void;
  onSave: (patch: Partial<AlbumPhoto>) => void;
  onExportDraft: (draft: AlbumPhoto) => void;
}> = ({ photo, src, onCancel, onSave, onExportDraft }) => {
  const [draft, setDraft] = useState<AlbumPhoto>(() => ({ ...photo, stickers: [] }));
  const [tab, setTab] = useState<EditorTab>('FRAME');
  const lookThumbs = useCameraLookThumbnails();

  useEffect(() => {
    setDraft({ ...photo, stickers: [] });
  }, [photo.id]);

  const isDirty = useMemo(
    () =>
      draft.caption !== photo.caption ||
      draft.polaroidFormat !== photo.polaroidFormat ||
      draft.polaroidFrame !== photo.polaroidFrame ||
      draft.watermark !== photo.watermark ||
      draft.filter !== photo.filter ||
      Math.abs((draft.filterStrength ?? 1) - (photo.filterStrength ?? 1)) > 0.01,
    [draft, photo],
  );

  const patchDraft = (patch: Partial<AlbumPhoto>) => setDraft((prev) => ({ ...prev, ...patch }));

  const handleSave = () => {
    onSave({
      caption: draft.caption,
      polaroidFormat: draft.polaroidFormat,
      polaroidFrame: draft.polaroidFrame,
      watermark: draft.watermark,
      filter: draft.filter,
      filterStrength: draft.filterStrength,
      stickers: [],
    });
  };

  return (
    <PageScaffold
      title="照片编辑"
      onBack={onCancel}
      large={false}
      actions={
        <>
          {isDirty && (
            <button
              type="button"
              className="plain-icon-btn"
              title="还原修改"
              onClick={() => setDraft({ ...photo, stickers: [] })}
            >
              <SymbolIcon name="restart_alt" size={21} />
            </button>
          )}
          <button
            type="button"
            className="plain-icon-btn"
            title="导出成片"
            onClick={() => onExportDraft(draft)}
          >
            <SymbolIcon name="download" size={21} />
          </button>
          <button
            type="button"
            className="m3e-btn m3e-btn-filled"
            data-testid="album-editor-save-btn"
            style={{ minHeight: 36, padding: '0 16px', fontSize: 13.5 }}
            onClick={handleSave}
          >
            保存
          </button>
        </>
      }
    >
      <div data-testid="album-editor" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Live Preview Stage */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '10px 4px',
            minHeight: 220,
            borderRadius: 'var(--kigtts-corner)',
            background: 'var(--md-sys-color-surface-container-low)',
          }}
        >
          <RenderedPhotoCard photo={draft} src={src} maxHeight="40dvh" />
        </div>

        {/* Editor Section Tabs */}
        <SegmentedChoice<EditorTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'FRAME', label: '相框与水印' },
            { value: 'FILTER', label: '滤镜' },
            { value: 'CAPTION', label: '文字备注' },
          ]}
        />

        {tab === 'FRAME' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', marginBottom: 6 }}>拍立得相纸尺寸</div>
              <SegmentedChoice<string>
                value={draft.polaroidFormat || 'NONE'}
                onChange={(v) =>
                  patchDraft({
                    polaroidFormat: v === 'NONE' ? null : (v as PolaroidFormat),
                  })
                }
                options={[
                  { value: 'NONE', label: '无相框' },
                  { value: 'MINI', label: 'Mini' },
                  { value: 'SQUARE', label: 'Square' },
                  { value: 'WIDE', label: 'Wide' },
                ]}
              />
            </div>

            {draft.polaroidFormat ? (
              <div>
                <div style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', marginBottom: 6 }}>相纸配色</div>
                <SegmentedChoice<PolaroidFrameKey>
                  value={draft.polaroidFrame}
                  onChange={(f) => patchDraft({ polaroidFrame: f })}
                  options={POLAROID_FRAMES.map((fr) => ({ value: fr.id, label: fr.label }))}
                />
              </div>
            ) : (
              <div>
                <div style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', marginBottom: 8 }}>边框水印</div>
                <WatermarkPickerContent
                  layout="row"
                  value={draft.watermark}
                  onChange={(w) => patchDraft({ watermark: w })}
                />
              </div>
            )}
          </div>
        )}

        {tab === 'FILTER' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, scrollbarWidth: 'none' }}>
              {PHOTO_FILTERS.map((f) => {
                const active = draft.filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => patchDraft({ filter: f.id as PhotoFilterId })}
                    style={{
                      position: 'relative',
                      width: 78,
                      height: 78,
                      flexShrink: 0,
                      borderRadius: 12,
                      overflow: 'hidden',
                      padding: 0,
                      border: active
                        ? '3px solid var(--md-sys-color-primary)'
                        : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
                    }}
                  >
                    <img
                      src={lookThumbs.filters[f.id]}
                      alt={f.fallbackName}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 32,
                        background: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.78))',
                        display: 'flex',
                        alignItems: 'flex-end',
                        padding: '0 6px 5px',
                      }}
                    >
                      <span
                        style={{
                          color: '#fff',
                          fontSize: 11.5,
                          fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                          lineHeight: 1.2,
                        }}
                      >
                        {f.fallbackName}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {draft.filter !== 'ORIGINAL' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)', minWidth: 56 }}>
                  滤镜强度
                </span>
                <DetentSlider
                  min={0}
                  max={1}
                  step={0.05}
                  defaultValue={1}
                  value={draft.filterStrength ?? 1}
                  ariaLabel="滤镜强度"
                  onChange={(v) => patchDraft({ filterStrength: v })}
                />
                <span style={{ fontSize: 12.5, fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 38, textAlign: 'right' }}>
                  {Math.round((draft.filterStrength ?? 1) * 100)}%
                </span>
              </div>
            )}
          </div>
        )}

        {tab === 'CAPTION' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="m3e-input"
              placeholder="输入拍立得手写备注或水印附言…"
              value={draft.caption}
              onChange={(e) => patchDraft({ caption: e.target.value })}
            />
            {draft.caption && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="m3e-btn m3e-btn-text"
                  onClick={() => patchDraft({ caption: '' })}
                >
                  清空备注
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </PageScaffold>
  );
};

export const AlbumScreen: React.FC<{ initialPhotoId?: string }> = ({ initialPhotoId }) => {
  const { persisted, updatePersisted, navigate, navigateBack, showToast } = useApp();
  const { t } = useI18n();
  const pageActive = usePageActive();

  const [urls, setUrls] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState<string | null>(initialPhotoId || null);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    let ok = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const p of persisted.albumPhotos) {
        const u = await getMediaObjectUrl(p.mediaId);
        if (u) next[p.id] = u;
      }
      if (ok) setUrls(next);
    })();
    return () => {
      ok = false;
    };
  }, [persisted.albumPhotos]);

  // Register edge-swipe back handler cleanly across Editor -> Preview -> Grid
  useEffect(() => {
    if (!pageActive || (!editingId && !previewId)) return;
    return registerBackHandler(() => {
      if (editingId) {
        setEditingId(null);
        return true;
      }
      if (previewId) {
        setPreviewId(null);
        return true;
      }
      return false;
    });
  }, [pageActive, editingId, previewId]);

  const updatePhoto = useCallback(
    (id: string, patch: Partial<AlbumPhoto>) => {
      updatePersisted((prev) => ({
        ...prev,
        albumPhotos: prev.albumPhotos.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }));
    },
    [updatePersisted],
  );

  const handleImport = async (file: File) => {
    const isVideo = file.type.startsWith('video/');
    const rec = await saveMediaBlob(file, isVideo ? 'VIDEO' : 'IMAGE', file.name);
    const entry: AlbumPhoto = {
      id: `alb_${Date.now()}`,
      kind: isVideo ? 'VIDEO' : 'IMAGE',
      mediaId: rec.id,
      createdAt: Date.now(),
      caption: '',
      polaroidFormat: isVideo ? null : 'MINI',
      polaroidFrame: 'classic',
      filter: 'ORIGINAL',
      filterStrength: 1,
      watermark: 'NONE',
      stickers: [],
    };
    updatePersisted((prev) => ({ ...prev, albumPhotos: [entry, ...prev.albumPhotos] }));
    setPreviewId(entry.id);
    setEditingId(null);
  };

  const handleAddQuickCard = useCallback(
    (photo: AlbumPhoto) => {
      const cat = persisted.selectedCategory || persisted.categories[0]?.name || '常用';
      updatePersisted((prev) => ({
        ...prev,
        phrases: [
          ...prev.phrases,
          {
            id: `phrase_${Date.now()}`,
            category: cat,
            title: photo.caption || '相册照片',
            text: '',
            type: 'MEDIA',
            mediaId: photo.mediaId,
            colorMode: 'DEFAULT',
            color: '#038387',
            autoPlay: true,
          },
        ],
      }));
      showToast(`已添加到「${cat}」快捷卡片`);
    },
    [persisted.selectedCategory, persisted.categories, updatePersisted, showToast],
  );

  const handleDeletePhoto = useCallback(
    (photo: AlbumPhoto) => {
      const list = persisted.albumPhotos;
      const idx = list.findIndex((p) => p.id === photo.id);
      const remaining = list.filter((p) => p.id !== photo.id);
      updatePersisted((prev) => ({
        ...prev,
        albumPhotos: prev.albumPhotos.filter((p) => p.id !== photo.id),
      }));
      if (editingId === photo.id) setEditingId(null);
      if (previewId === photo.id) {
        if (remaining.length === 0) {
          setPreviewId(null);
        } else {
          const nextIdx = Math.min(remaining.length - 1, Math.max(0, idx));
          setPreviewId(remaining[nextIdx].id);
        }
      }
      showToast('已删除');
    },
    [persisted.albumPhotos, updatePersisted, editingId, previewId, showToast],
  );

  const exportRenderedImage = useCallback(
    async (photo: AlbumPhoto) => {
      const src = urls[photo.id];
      if (!src) return;
      if (photo.kind === 'VIDEO') {
        const a = document.createElement('a');
        a.href = src;
        a.download = `kigtts-video-${photo.createdAt}.webm`;
        a.click();
        showToast('视频已开始下载');
        return;
      }

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = src;
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const frameDef = POLAROID_FRAMES.find((f) => f.id === photo.polaroidFrame) ?? POLAROID_FRAMES[0];
      const { time, date } = formatCheckInTime(photo.createdAt);

      if (photo.polaroidFormat) {
        const fmt = POLAROID_FORMATS[photo.polaroidFormat];
        const outW = 1080;
        const outH = Math.round(outW / fmt.paperAspect);
        canvas.width = outW;
        canvas.height = outH;

        ctx.fillStyle = frameDef.bg;
        ctx.fillRect(0, 0, outW, outH);

        const padX = Math.round(outW * fmt.padX);
        const padTop = Math.round(outH * fmt.padTop);
        const photoW = outW - padX * 2;
        const photoH = Math.round(photoW / fmt.photoAspect);

        // Center-crop image into photo area
        const off = document.createElement('canvas');
        off.width = photoW;
        off.height = photoH;
        const octx = off.getContext('2d')!;
        const scale = Math.max(photoW / img.width, photoH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        octx.drawImage(img, (photoW - dw) / 2, (photoH - dh) / 2, dw, dh);
        if (photo.filter !== 'ORIGINAL') {
          applyColorMatrixToCanvas(octx, photoW, photoH, photo.filter, photo.filterStrength ?? 1);
        }

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(padX, padTop, photoW, photoH, Math.round(outW * frameDef.photoRadius));
        ctx.clip();
        ctx.drawImage(off, padX, padTop);
        ctx.restore();

        if (frameDef.borderColor) {
          ctx.strokeStyle = frameDef.borderColor;
          ctx.lineWidth = 3;
          ctx.strokeRect(padX, padTop, photoW, photoH);
        }

        // Caption or clean KIGTTS wordmark logo + date
        const bandTop = padTop + photoH;
        const bandH = outH - bandTop;
        if (photo.caption) {
          ctx.fillStyle = frameDef.textColor;
          ctx.font = '600 34px "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(photo.caption, outW / 2, bandTop + bandH * 0.54);
        } else {
          const logoH = Math.round(outW * 0.042);
          drawLogoWordmarkOnCanvas(
            ctx,
            (outW - logoH * 4) / 2,
            bandTop + bandH * 0.32,
            logoH,
            frameDef.textColor,
          );
        }
        ctx.fillStyle = frameDef.textColor;
        ctx.globalAlpha = 0.55;
        ctx.font = '500 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(date, outW / 2, outH - 28);
        ctx.globalAlpha = 1;
      } else {
        const outW = Math.min(1600, img.width);
        const outH = Math.round((outW / img.width) * img.height);
        const wmExtra =
          photo.watermark === 'CLASSIC' || photo.watermark === 'STANDARD' ? Math.round(outW * 0.12) : 0;
        canvas.width = outW;
        canvas.height = outH + wmExtra;

        if (photo.watermark === 'CLASSIC') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        } else if (photo.watermark === 'STANDARD') {
          ctx.fillStyle = '#141A1B';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        ctx.drawImage(img, 0, 0, outW, outH);
        if (photo.filter !== 'ORIGINAL') {
          applyColorMatrixToCanvas(ctx, outW, outH, photo.filter, photo.filterStrength ?? 1);
        }

        if (photo.watermark === 'CHECK_IN') {
          // Subtle bottom gradient scrim for readability (matches CameraWatermarkRenderer.kt)
          const scrimH = Math.round(outH * 0.18);
          const grad = ctx.createLinearGradient(0, outH - scrimH, 0, outH);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,0.48)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, outH - scrimH, outW, scrimH);

          const margin = Math.round(outW * 0.042);
          const logoH = Math.round(Math.max(22, Math.min(outW * 0.048, outH * 0.06)));
          drawLogoWordmarkOnCanvas(
            ctx,
            outW - margin,
            outH - margin * 0.85 - logoH,
            logoH,
            '#FFFFFF',
            {
              alignRight: true,
              shadowColor: 'rgba(0,0,0,0.72)',
              shadowBlur: Math.max(4, logoH * 0.18),
              shadowOffsetY: Math.max(1, logoH * 0.08),
            },
          );

          ctx.save();
          ctx.fillStyle = 'rgba(255,255,255,0.96)';
          ctx.shadowColor = 'rgba(0,0,0,0.72)';
          ctx.shadowBlur = Math.max(4, outW * 0.008);
          ctx.shadowOffsetY = 2;
          ctx.textAlign = 'left';
          const timePx = Math.round(outW * 0.042);
          const subPx = Math.round(outW * 0.022);
          const subText = photo.caption ? `${date} · ${photo.caption}` : date;
          ctx.font = `700 ${timePx}px "Noto Sans SC", system-ui, sans-serif`;
          ctx.fillText(time, margin, outH - margin * 0.85 - subPx * 1.45);
          ctx.font = `500 ${subPx}px "Noto Sans SC", system-ui, sans-serif`;
          ctx.fillText(subText, margin, outH - margin * 0.85);
          ctx.restore();
        } else if (wmExtra > 0) {
          const ink = photo.watermark === 'CLASSIC' ? '#182124' : '#FFFFFF';
          const margin = Math.round(outW * 0.042);
          const logoH = Math.round(wmExtra * 0.38);
          drawLogoWordmarkOnCanvas(ctx, margin, outH + (wmExtra - logoH) / 2, logoH, ink);

          ctx.save();
          ctx.fillStyle = ink;
          ctx.globalAlpha = 0.74;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.font = `500 ${Math.round(outW * 0.022)}px "Noto Sans SC", system-ui, sans-serif`;
          ctx.fillText(photo.caption || `${date} ${time}`, outW - margin, outH + wmExtra / 2);
          ctx.restore();
        }
      }

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `kigtts-photo-${photo.createdAt}.png`;
      a.click();
      showToast('已导出成片 PNG');
    },
    [urls, showToast],
  );

  // Layer 3: Dedicated Photo Editor (separate from Preview)
  const editingPhoto = editingId
    ? persisted.albumPhotos.find((p) => p.id === editingId) || null
    : null;
  if (editingPhoto) {
    return (
      <AlbumPhotoEditor
        photo={editingPhoto}
        src={urls[editingPhoto.id]}
        onCancel={() => setEditingId(null)}
        onSave={(patch) => {
          updatePhoto(editingPhoto.id, patch);
          setEditingId(null);
          showToast('已保存编辑');
        }}
        onExportDraft={exportRenderedImage}
      />
    );
  }

  // Layer 2: Immersive Full-Screen Preview (separate from Editor)
  if (previewId && persisted.albumPhotos.some((p) => p.id === previewId)) {
    return (
      <AlbumPreviewOverlay
        photos={persisted.albumPhotos}
        currentId={previewId}
        urls={urls}
        onSelectId={setPreviewId}
        onClose={() => setPreviewId(null)}
        onOpenEditor={(photo) => setEditingId(photo.id)}
        onExport={exportRenderedImage}
        onAddQuickCard={handleAddQuickCard}
        onDelete={handleDeletePhoto}
      />
    );
  }

  // Layer 1: Album Grid Overview
  return (
    <PageScaffold
      title={t('nav.album', undefined, '相册与拍立得')}
      onBack={navigateBack}
      actions={
        <>
          <label className="plain-icon-btn" title="导入照片" style={{ cursor: 'pointer' }}>
            <SymbolIcon name="add_photo_alternate" size={22} />
            <input
              type="file"
              accept="image/*,video/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport(f);
              }}
            />
          </label>
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            style={{ minHeight: 38, padding: '0 14px' }}
            onClick={() => navigate({ name: 'camera' })}
          >
            <SymbolIcon name="photo_camera" size={18} />
            <span>去拍照</span>
          </button>
        </>
      }
    >
      {persisted.albumPhotos.length === 0 ? (
        <div
          style={{
            padding: 40,
            borderRadius: 'var(--kigtts-corner)',
            background: 'var(--md-sys-color-surface-container)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            color: 'var(--md-sys-color-on-surface-variant)',
          }}
        >
          <SymbolIcon name="photo_library" size={44} />
          <div>内置相册还是空的，拍一张拍立得或导入本地照片试试吧！</div>
        </div>
      ) : (
        <div
          data-testid="album-grid"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}
        >
          {persisted.albumPhotos.map((p) => {
            const filterDef = PHOTO_FILTERS.find((f) => f.id === p.filter);
            return (
              <button
                key={p.id}
                type="button"
                data-testid={`album-item-${p.id}`}
                onClick={() => {
                  setPreviewId(p.id);
                  setEditingId(null);
                }}
                style={{
                  position: 'relative',
                  aspectRatio: '1 / 1',
                  borderRadius: 'var(--kigtts-corner-home)',
                  overflow: 'hidden',
                  background: 'var(--md-sys-color-surface-container-low)',
                }}
              >
                {p.kind === 'VIDEO' ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: '#181c1d',
                      color: '#fff',
                    }}
                  >
                    <SymbolIcon name="videocam" size={34} />
                  </div>
                ) : urls[p.id] ? (
                  <img
                    src={urls[p.id]}
                    alt={p.caption || '照片'}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      filter:
                        p.filter !== 'ORIGINAL' && filterDef && filterDef.cssPreview !== 'none'
                          ? filterDef.cssPreview
                          : undefined,
                    }}
                  />
                ) : null}
                {p.polaroidFormat && (
                  <span
                    style={{
                      position: 'absolute',
                      right: 8,
                      bottom: 8,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(0,0,0,0.58)',
                      color: '#fff',
                      fontSize: 11,
                      fontWeight: 'var(--kigtts-weight-semibold)',
                    }}
                  >
                    拍立得
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </PageScaffold>
  );
};
