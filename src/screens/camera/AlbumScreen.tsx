import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { zipSync } from 'fflate';
import {
  useApp,
  deleteMediaRecord,
  getMediaObjectUrl,
  getMediaRecord,
  saveMediaBlob,
} from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type {
  AlbumPhoto,
  CustomLutRecord,
  PhotoEffectLevels,
  PhotoFilterId,
} from '../../types/app';
import {
  applyColorMatrixToCanvas,
  PHOTO_FILTERS,
  POLAROID_FORMATS,
  POLAROID_FRAMES,
} from '../../data/presets';
import { DetentSlider, ModalDialog, PageScaffold, SegmentedChoice, useAnimatedPresence } from '../../components/M3Controls';
import { drawLogoWordmarkOnCanvas, LogoWordmark, SymbolIcon } from '../../components/BrandMark';
import { WatermarkPickerContent } from '../../components/WatermarkPickerContent';
import {
  useCameraLookThumbnails,
  useCustomLutLibrary,
  type LoadedCustomLut,
} from '../../utils/cameraLookThumbnails';
import type { CubeLut } from '../../utils/cubeLut';
import { renderSourceWithWebGlLookToContext } from '../../utils/cameraWebglLook';
import {
  applyPhotoEffectsStackToCanvas,
  countActivePhotoEffects,
  DEFAULT_PHOTO_EFFECTS,
  getPhotoEffectAmount,
  hasActivePhotoEffects,
  normalizePhotoEffects,
  setPhotoEffectAmount,
  triggerLocalFileDownload,
  type ActivePhotoEffectId,
  type PhotoEffectId,
} from '../../utils/photoEffects';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';
import { isIosDevice } from '../../utils/iosViewportFix';

type EditorTab = 'FRAME' | 'FILTER' | 'EFFECTS' | 'CAPTION';

interface RenderedAlbumExport {
  photoId: string;
  blob: Blob;
  filename: string;
  mime: string;
}

interface BatchExportReadyState {
  items: RenderedAlbumExport[];
  files: File[];
  canShare: boolean;
  totalBytes: number;
  singleShareFallback?: boolean;
}

function formatExportStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
}

function buildExportFilename(photo: AlbumPhoto, ext: string, batchIndex?: number): string {
  const prefix = photo.kind === 'VIDEO' ? 'KIGTTS_VIDEO' : 'KIGTTS';
  const stamp = formatExportStamp(photo.createdAt);
  const suffix = batchIndex !== undefined ? `_${String(batchIndex + 1).padStart(2, '0')}` : '';
  return `${prefix}_${stamp}${suffix}.${ext}`;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function canNavigatorShareFiles(files: File[]): boolean {
  if (typeof navigator === 'undefined' || files.length === 0) return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

function isUneditedAlbumImage(photo: AlbumPhoto): boolean {
  return (
    photo.kind === 'IMAGE' &&
    !photo.polaroidFormat &&
    photo.watermark === 'NONE' &&
    (photo.filter === 'ORIGINAL' || (photo.filterStrength ?? 1) <= 0.001) &&
    !hasActivePhotoEffects(photo.effects)
  );
}

const ALBUM_EFFECTS: { id: PhotoEffectId; i18nKey: string; fallbackLabel: string }[] = [
  { id: 'NONE', i18nKey: 'camera.effect.none', fallbackLabel: '无特效' },
  { id: 'VIGNETTE', i18nKey: 'camera.effect.vignette', fallbackLabel: '暗角' },
  { id: 'GRAIN', i18nKey: 'camera.effect.grain', fallbackLabel: '噪点' },
  { id: 'ABERRATION', i18nKey: 'camera.effect.aberration', fallbackLabel: '边缘色散' },
  { id: 'BLOOM', i18nKey: 'camera.effect.bloom', fallbackLabel: '辉光' },
];
const ALBUM_ACTIVE_EFFECT_ORDER: readonly ActivePhotoEffectId[] = ['VIGNETTE', 'GRAIN', 'ABERRATION', 'BLOOM'];

function effectsEqual(a?: Partial<PhotoEffectLevels>, b?: Partial<PhotoEffectLevels>): boolean {
  const na = normalizePhotoEffects(a);
  const nb = normalizePhotoEffects(b);
  return (
    Math.abs(na.vignette - nb.vignette) < 0.005 &&
    Math.abs(na.grain - nb.grain) < 0.005 &&
    Math.abs(na.aberration - nb.aberration) < 0.005 &&
    Math.abs(na.bloom - nb.bloom) < 0.005
  );
}

/** GPU-accelerated photo renderer for Album Preview & Editor (supports all 13 filters, 3D LUTs, and stacked effects). */
const LookRenderedImage: React.FC<{
  src: string;
  filter: PhotoFilterId;
  filterStrength: number;
  customLut: CubeLut | null;
  effects?: Partial<PhotoEffectLevels>;
  objectFit: 'cover' | 'contain';
  maxHeight?: string;
}> = ({ src, filter, filterStrength, customLut, effects, objectFit, maxHeight }) => {
  const eff = normalizePhotoEffects(effects);
  const needsPipeline =
    (filter !== 'ORIGINAL' && filterStrength > 0.001) || hasActivePhotoEffects(eff);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoadedTick, setImgLoadedTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!alive) return;
      imgRef.current = img;
      setImgLoadedTick((n) => n + 1);
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    if (!needsPipeline) return;
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas || img.naturalWidth === 0 || img.naturalHeight === 0) return;

    const maxEdge = 960;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const outW = Math.max(1, Math.round(img.naturalWidth * scale));
    const outH = Math.max(1, Math.round(img.naturalHeight * scale));
    if (canvas.width !== outW || canvas.height !== outH) {
      canvas.width = outW;
      canvas.height = outH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rendered = renderSourceWithWebGlLookToContext(
      img,
      img.naturalWidth,
      img.naturalHeight,
      ctx,
      outW,
      outH,
      {
        filter,
        filterStrength,
        customLut,
        effects: eff,
      },
    );
    if (!rendered) {
      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      if (hasActivePhotoEffects(eff)) {
        applyPhotoEffectsStackToCanvas(ctx, outW, outH, eff);
      }
      if (filter !== 'ORIGINAL' && filterStrength > 0.001) {
        applyColorMatrixToCanvas(ctx, outW, outH, filter, filterStrength, customLut);
      }
    }
  }, [
    needsPipeline,
    imgLoadedTick,
    filter,
    filterStrength,
    customLut,
    eff.vignette,
    eff.grain,
    eff.aberration,
    eff.bloom,
  ]);

  if (!needsPipeline) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        style={{
          display: 'block',
          width: '100%',
          height: objectFit === 'cover' ? '100%' : undefined,
          maxHeight,
          objectFit,
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      data-testid="album-look-canvas"
      style={{
        display: 'block',
        width: '100%',
        height: objectFit === 'cover' ? '100%' : 'auto',
        maxHeight,
        objectFit,
      }}
    />
  );
};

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
  customLutMap: Record<string, LoadedCustomLut>;
  maxHeight: string;
  immersive?: boolean;
}> = ({ photo, src, customLutMap, maxHeight, immersive = false }) => {
  const frameDef = POLAROID_FRAMES.find((f) => f.id === photo.polaroidFrame) ?? POLAROID_FRAMES[0];
  const strength = Math.max(0, Math.min(1, photo.filterStrength ?? 1));
  const customLut =
    photo.filter === 'CUSTOM' && photo.customLutId
      ? customLutMap[photo.customLutId]?.lut ?? null
      : null;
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
            <LookRenderedImage
              src={src}
              filter={photo.filter}
              filterStrength={strength}
              customLut={customLut}
              effects={photo.effects}
              objectFit="cover"
            />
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
          <LookRenderedImage
            src={src}
            filter={photo.filter}
            filterStrength={strength}
            customLut={customLut}
            effects={photo.effects}
            objectFit="contain"
            maxHeight={maxHeight}
          />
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
  customLutMap: Record<string, LoadedCustomLut>;
  exportBusy?: boolean;
  canShareSheet?: boolean;
  onSelectId: (id: string) => void;
  onClose: () => void;
  onOpenEditor: (photo: AlbumPhoto) => void;
  onExport: (photo: AlbumPhoto) => void;
  onShare?: (photo: AlbumPhoto) => void;
  onAddQuickCard: (photo: AlbumPhoto) => void;
  onDelete: (photo: AlbumPhoto) => void;
}> = ({
  photos,
  currentId,
  urls,
  customLutMap,
  exportBusy = false,
  canShareSheet = false,
  onSelectId,
  onClose,
  onOpenEditor,
  onExport,
  onShare,
  onAddQuickCard,
  onDelete,
}) => {
  const { t } = useI18n();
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
          aria-label={t('album.back', undefined, '返回相册')}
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
          <RenderedPhotoCard
            photo={photo}
            src={urls[photo.id]}
            customLutMap={customLutMap}
            maxHeight="68dvh"
            immersive
          />
        </div>

        {/* Side Prev / Next navigation arrows when browsing multiple photos */}
        {index > 0 && zoom <= 1.05 && (
          <button
            type="button"
            className="plain-icon-btn"
            aria-label={t('camera.previous_photo', undefined, '上一张')}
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
            aria-label={t('camera.next_photo', undefined, '下一张')}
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

      {/* Bottom Action Bar (matching AlbumPreview.kt: Download / Share / Quick Card / Edit / Delete) */}
      <footer
        style={{
          padding: '10px 10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-evenly',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          className="plain-icon-btn"
          data-testid="album-preview-export-btn"
          disabled={exportBusy}
          style={{
            color: '#FFFFFF',
            flexDirection: 'column',
            width: 'auto',
            height: 'auto',
            padding: '6px 10px',
            gap: 3,
            opacity: exportBusy ? 0.55 : 1,
          }}
          onClick={() => onExport(photo)}
        >
          <SymbolIcon name="download" size={22} />
          <span style={{ fontSize: 11, opacity: 0.85 }}>
            {exportBusy ? t('album.processing', undefined, '处理中') : t('album.export', undefined, '导出')}
          </span>
        </button>

        {canShareSheet && onShare && (
          <button
            type="button"
            className="plain-icon-btn"
            data-testid="album-preview-share-btn"
            disabled={exportBusy}
            style={{
              color: '#FFFFFF',
              flexDirection: 'column',
              width: 'auto',
              height: 'auto',
              padding: '6px 10px',
              gap: 3,
              opacity: exportBusy ? 0.55 : 1,
            }}
            onClick={() => onShare(photo)}
          >
            <SymbolIcon name={isIosDevice() ? 'ios_share' : 'share'} size={22} />
            <span style={{ fontSize: 11, opacity: 0.85 }}>
              {isIosDevice() ? t('album.save_to_photos', undefined, '存相册') : t('action.share', undefined, '分享')}
            </span>
          </button>
        )}

        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFFFFF', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 10px', gap: 3 }}
          onClick={() => onAddQuickCard(photo)}
        >
          <SymbolIcon name="add_to_photos" size={22} />
          <span style={{ fontSize: 11, opacity: 0.85 }}>{t('album.quick_card', undefined, '快捷卡片')}</span>
        </button>

        {photo.kind === 'IMAGE' && (
          <button
            type="button"
            className="plain-icon-btn"
            data-testid="album-preview-edit-btn"
            style={{ color: '#FFFFFF', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 10px', gap: 3 }}
            onClick={() => onOpenEditor(photo)}
          >
            <SymbolIcon name="edit" size={22} />
            <span style={{ fontSize: 11, opacity: 0.85 }}>{t('action.edit', undefined, '编辑')}</span>
          </button>
        )}

        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: '#FFB4AB', flexDirection: 'column', width: 'auto', height: 'auto', padding: '6px 10px', gap: 3 }}
          onClick={() => setDeleteDialogOpen(true)}
        >
          <SymbolIcon name="delete_outline" size={22} />
          <span style={{ fontSize: 11, opacity: 0.9 }}>{t('action.delete', undefined, '删除')}</span>
        </button>
      </footer>

      <ModalDialog
        open={deleteDialogOpen}
        title={
          photo.kind === 'VIDEO'
            ? t('album.delete_video', undefined, '删除这段视频？')
            : t('album.delete_photo', undefined, '删除这张照片？')
        }
        onClose={() => setDeleteDialogOpen(false)}
        maxWidth={360}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setDeleteDialogOpen(false)}>
              {t('action.cancel', undefined, '取消')}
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
              {t('action.delete', undefined, '删除')}
            </button>
          </>
        }
      >
        <div style={{ fontSize: 13.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t('album.delete_confirm_body', undefined, '删除后将从网页本地相册移除，无法撤销。')}
        </div>
      </ModalDialog>
    </div>
  );
};

/** Separate dedicated Photo Editor (opened explicitly from Preview's "编辑" button). */
const AlbumPhotoEditor: React.FC<{
  photo: AlbumPhoto;
  src?: string;
  customLuts: CustomLutRecord[];
  customLutMap: Record<string, LoadedCustomLut>;
  onCancel: () => void;
  onSave: (patch: Partial<AlbumPhoto>) => void;
  onExportDraft: (draft: AlbumPhoto) => void;
}> = ({ photo, src, customLuts, customLutMap, onCancel, onSave, onExportDraft }) => {
  const { t } = useI18n();
  const [draft, setDraft] = useState<AlbumPhoto>(() => ({
    ...photo,
    effects: normalizePhotoEffects(photo.effects),
    stickers: [],
  }));
  const [tab, setTab] = useState<EditorTab>('FRAME');
  const [selectedEffect, setSelectedEffect] = useState<PhotoEffectId>(() => {
    const initial = normalizePhotoEffects(photo.effects);
    return ALBUM_ACTIVE_EFFECT_ORDER.find((id) => getPhotoEffectAmount(initial, id) > 0.001) ?? 'NONE';
  });
  const lookThumbs = useCameraLookThumbnails();

  useEffect(() => {
    const norm = normalizePhotoEffects(photo.effects);
    setDraft({ ...photo, effects: norm, stickers: [] });
    setSelectedEffect(
      ALBUM_ACTIVE_EFFECT_ORDER.find((id) => getPhotoEffectAmount(norm, id) > 0.001) ?? 'NONE',
    );
  }, [photo.id]);

  const draftEffects = useMemo(() => normalizePhotoEffects(draft.effects), [draft.effects]);
  const anyEffectActive = hasActivePhotoEffects(draftEffects);
  const activeEffectCount = countActivePhotoEffects(draftEffects);

  const isDirty = useMemo(
    () =>
      draft.caption !== photo.caption ||
      draft.polaroidFormat !== photo.polaroidFormat ||
      draft.polaroidFrame !== photo.polaroidFrame ||
      draft.watermark !== photo.watermark ||
      draft.filter !== photo.filter ||
      (draft.customLutId ?? null) !== (photo.customLutId ?? null) ||
      !effectsEqual(draft.effects, photo.effects) ||
      Math.abs((draft.filterStrength ?? 1) - (photo.filterStrength ?? 1)) > 0.01,
    [draft, photo],
  );

  const patchDraft = (patch: Partial<AlbumPhoto>) => setDraft((prev) => ({ ...prev, ...patch }));

  const handleSelectEffectTile = (id: PhotoEffectId) => {
    if (id === 'NONE') {
      patchDraft({ effects: { ...DEFAULT_PHOTO_EFFECTS } });
      setSelectedEffect('NONE');
      return;
    }
    const amt = getPhotoEffectAmount(draftEffects, id);
    if (amt <= 0.001) {
      patchDraft({ effects: setPhotoEffectAmount(draftEffects, id, 0.6) });
      setSelectedEffect(id);
    } else if (selectedEffect !== id) {
      setSelectedEffect(id);
    } else {
      const next = setPhotoEffectAmount(draftEffects, id, 0);
      patchDraft({ effects: next });
      setSelectedEffect(
        ALBUM_ACTIVE_EFFECT_ORDER.find((k) => getPhotoEffectAmount(next, k) > 0.001) ?? 'NONE',
      );
    }
  };

  const handleSave = () => {
    onSave({
      caption: draft.caption,
      polaroidFormat: draft.polaroidFormat,
      polaroidFrame: draft.polaroidFrame,
      watermark: draft.watermark,
      filter: draft.filter,
      filterStrength: draft.filterStrength,
      customLutId: draft.customLutId ?? null,
      effects: draftEffects,
      stickers: [],
    });
  };

  return (
    <PageScaffold
      title={t('album.edit_title', undefined, '照片编辑')}
      onBack={onCancel}
      large={false}
      actions={
        <>
          {isDirty && (
            <button
              type="button"
              className="plain-icon-btn"
              title={t('album.revert', undefined, '还原修改')}
              onClick={() =>
                setDraft({ ...photo, effects: normalizePhotoEffects(photo.effects), stickers: [] })
              }
            >
              <SymbolIcon name="restart_alt" size={21} />
            </button>
          )}
          <button
            type="button"
            className="plain-icon-btn"
            title={t('album.export_final', undefined, '导出成片')}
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
            {t('action.save', undefined, '保存')}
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
          <RenderedPhotoCard
            photo={draft}
            src={src}
            customLutMap={customLutMap}
            maxHeight="40dvh"
          />
        </div>

        {/* Editor Section Tabs */}
        <SegmentedChoice<EditorTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'FRAME', label: t('camera.frame_watermark', undefined, '边框水印') },
            { value: 'FILTER', label: t('camera.filters', undefined, '滤镜') },
            {
              value: 'EFFECTS',
              label:
                activeEffectCount > 0
                  ? `${t('camera.effects', undefined, '特效')} (${activeEffectCount})`
                  : t('camera.effects', undefined, '特效'),
            },
            { value: 'CAPTION', label: t('album.caption_tab', undefined, '备注') },
          ]}
        />

        {tab === 'FRAME' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', marginBottom: 8 }}>
                {t('camera.frame_watermark', undefined, '边框水印')}
              </div>
              <WatermarkPickerContent
                layout="row"
                value={draft.watermark}
                onChange={(w) => patchDraft({ watermark: w, polaroidFormat: null })}
              />
            </div>
          </div>
        )}

        {tab === 'FILTER' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, scrollbarWidth: 'none' }}>
              {PHOTO_FILTERS.map((f) => {
                const active = draft.filter === f.id;
                const label = t(f.i18nKey, undefined, f.fallbackName);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => patchDraft({ filter: f.id as PhotoFilterId, customLutId: null })}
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
                      alt={label}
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
                        {label}
                      </span>
                    </div>
                  </button>
                );
              })}

              {customLuts.map((lutRec) => {
                const active = draft.filter === 'CUSTOM' && draft.customLutId === lutRec.id;
                const loaded = customLutMap[lutRec.id];
                return (
                  <button
                    key={lutRec.id}
                    type="button"
                    onClick={() => patchDraft({ filter: 'CUSTOM', customLutId: lutRec.id })}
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
                      src={loaded?.thumbnailUrl ?? lookThumbs.referenceUrl}
                      alt={lutRec.title}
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
                          fontSize: 11,
                          fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                          lineHeight: 1.2,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {lutRec.title}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {draft.filter !== 'ORIGINAL' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)', minWidth: 56 }}>
                  {t('camera.filter_strength', undefined, '滤镜强度')}
                </span>
                <DetentSlider
                  min={0}
                  max={1}
                  step={0.05}
                  defaultValue={1}
                  value={draft.filterStrength ?? 1}
                  ariaLabel={t('camera.filter_strength', undefined, '滤镜强度')}
                  onChange={(v) => patchDraft({ filterStrength: v })}
                />
                <span style={{ fontSize: 12.5, fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 38, textAlign: 'right' }}>
                  {Math.round((draft.filterStrength ?? 1) * 100)}%
                </span>
              </div>
            )}
          </div>
        )}

        {tab === 'EFFECTS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, scrollbarWidth: 'none' }}>
              {ALBUM_EFFECTS.map((ef) => {
                const label = t(ef.i18nKey, undefined, ef.fallbackLabel);
                const amount = ef.id === 'NONE' ? 0 : getPhotoEffectAmount(draftEffects, ef.id);
                const isOn = ef.id === 'NONE' ? !anyEffectActive : amount > 0.001;
                const isFocused =
                  ef.id === 'NONE'
                    ? !anyEffectActive
                    : selectedEffect === ef.id && amount > 0.001;
                return (
                  <button
                    key={ef.id}
                    type="button"
                    onClick={() => handleSelectEffectTile(ef.id)}
                    style={{
                      position: 'relative',
                      width: 78,
                      height: 78,
                      flexShrink: 0,
                      borderRadius: 12,
                      overflow: 'hidden',
                      padding: 0,
                      border: isFocused
                        ? '3px solid var(--md-sys-color-primary)'
                        : isOn
                        ? '2px solid color-mix(in srgb, var(--md-sys-color-primary) 65%, white)'
                        : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
                    }}
                  >
                    <img
                      src={lookThumbs.effects[ef.id]}
                      alt={label}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    {ef.id !== 'NONE' && amount > 0.001 && (
                      <span
                        style={{
                          position: 'absolute',
                          top: 5,
                          right: 5,
                          padding: '1px 5px',
                          borderRadius: 999,
                          background: isFocused
                            ? 'var(--md-sys-color-primary)'
                            : 'rgba(0,0,0,0.68)',
                          color: isFocused ? 'var(--md-sys-color-on-primary)' : '#fff',
                          fontSize: 10,
                          fontWeight: 'var(--kigtts-weight-bold)',
                        }}
                      >
                        {Math.round(amount * 100)}%
                      </span>
                    )}
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        padding: '3px 6px 5px',
                        background: 'rgba(0,0,0,0.68)',
                        textAlign: 'left',
                      }}
                    >
                      <span
                        style={{
                          color: '#fff',
                          fontSize: 11.5,
                          fontWeight: isOn ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                        }}
                      >
                        {ef.id !== 'NONE' && isOn ? `• ${label}` : label}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedEffect !== 'NONE' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)', minWidth: 56 }}>
                  {(() => {
                    const m = ALBUM_EFFECTS.find((e) => e.id === selectedEffect);
                    return m ? t(m.i18nKey, undefined, m.fallbackLabel) : t('camera.effects', undefined, '特效');
                  })()}
                </span>
                <DetentSlider
                  min={0}
                  max={1}
                  step={0.05}
                  defaultValue={0.6}
                  value={getPhotoEffectAmount(draftEffects, selectedEffect)}
                  ariaLabel={t('album.effect_strength', undefined, '特效强度')}
                  onChange={(v) =>
                    patchDraft({ effects: setPhotoEffectAmount(draftEffects, selectedEffect, v) })
                  }
                />
                <span style={{ fontSize: 12.5, fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 38, textAlign: 'right' }}>
                  {Math.round(getPhotoEffectAmount(draftEffects, selectedEffect) * 100)}%
                </span>
              </div>
            )}
          </div>
        )}

        {tab === 'CAPTION' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="m3e-input"
              placeholder={t('album.caption_placeholder', undefined, '输入水印附言或照片备注…')}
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
                  {t('album.clear_caption', undefined, '清空备注')}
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
  const { persisted, updatePersisted, navigate, navigateBack, showToast, haptic } = useApp();
  const { t } = useI18n();
  const pageActive = usePageActive();
  const customLutMap = useCustomLutLibrary(persisted.customLuts);
  const isIos = isIosDevice();
  const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const [urls, setUrls] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState<string | null>(initialPhotoId || null);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Multi-select mode & batch export / management state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [exportBusy, setExportBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [readyExport, setReadyExport] = useState<BatchExportReadyState | null>(null);
  const lastReadyExportRef = useRef<BatchExportReadyState | null>(null);
  if (readyExport) lastReadyExportRef.current = readyExport;
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const selectionBarPresence = useAnimatedPresence(selectionMode, 185);
  const lastSelectedCountRef = useRef(0);
  if (selectionMode) lastSelectedCountRef.current = selectedIds.size;

  const lastSelectedIdRef = useRef<string | null>(null);
  const suppressClickUntilRef = useRef(0);
  const longPressRef = useRef<{
    timer: number | null;
    photoId: string;
    startX: number;
    startY: number;
  }>({ timer: null, photoId: '', startX: 0, startY: 0 });

  const clearLongPressTimer = useCallback(() => {
    if (longPressRef.current.timer !== null) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  }, []);

  useEffect(() => clearLongPressTimer, [clearLongPressTimer]);

  const exitSelectionMode = useCallback(() => {
    clearLongPressTimer();
    setSelectionMode(false);
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, [clearLongPressTimer]);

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

  // Keep selectedIds synced if albumPhotos shrinks
  useEffect(() => {
    if (!selectionMode) return;
    if (persisted.albumPhotos.length === 0) {
      exitSelectionMode();
      return;
    }
    const valid = new Set(persisted.albumPhotos.map((p) => p.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [persisted.albumPhotos, selectionMode, exitSelectionMode]);

  // Register edge-swipe back handler cleanly across Editor -> Preview -> Multi-Select -> Grid
  useEffect(() => {
    if (!pageActive || (!editingId && !previewId && !selectionMode)) return;
    return registerBackHandler(() => {
      if (editingId) {
        setEditingId(null);
        return true;
      }
      if (previewId) {
        setPreviewId(null);
        return true;
      }
      if (selectionMode) {
        exitSelectionMode();
        return true;
      }
      return false;
    });
  }, [pageActive, editingId, previewId, selectionMode, exitSelectionMode]);

  // Escape key exits multi-select mode cleanly on desktop/keyboard
  useEffect(() => {
    if (!pageActive || !selectionMode || editingId || previewId || readyExport || batchDeleteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exitSelectionMode();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageActive, selectionMode, editingId, previewId, readyExport, batchDeleteOpen, exitSelectionMode]);

  const updatePhoto = useCallback(
    (id: string, patch: Partial<AlbumPhoto>) => {
      updatePersisted((prev) => ({
        ...prev,
        albumPhotos: prev.albumPhotos.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }));
    },
    [updatePersisted],
  );

  const cleanupUnreferencedMedia = useCallback(
    (removedPhotos: AlbumPhoto[], remainingAlbumPhotos: AlbumPhoto[]) => {
      const stillReferenced = new Set<string>();
      for (const p of remainingAlbumPhotos) stillReferenced.add(p.mediaId);
      for (const ph of persisted.phrases) {
        if (ph.mediaId) stillReferenced.add(ph.mediaId);
      }
      if (persisted.profile) {
        if (persisted.profile.avatarId) stillReferenced.add(persisted.profile.avatarId);
        if (persisted.profile.backgroundId) stillReferenced.add(persisted.profile.backgroundId);
        for (const tile of persisted.profile.tiles) {
          if (tile.imageId) stillReferenced.add(tile.imageId);
        }
      }
      for (const fav of persisted.favorites) {
        if (fav.avatarId) stillReferenced.add(fav.avatarId);
        if (fav.backgroundId) stillReferenced.add(fav.backgroundId);
        for (const tile of fav.tiles) {
          if (tile.imageId) stillReferenced.add(tile.imageId);
        }
      }
      for (const lut of persisted.customLuts) {
        stillReferenced.add(lut.mediaId);
      }
      for (const p of removedPhotos) {
        if (!stillReferenced.has(p.mediaId)) {
          deleteMediaRecord(p.mediaId).catch(() => {});
        }
      }
    },
    [persisted.phrases, persisted.profile, persisted.favorites, persisted.customLuts],
  );

  const handleImportFiles = async (fileList: FileList) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const entries: AlbumPhoto[] = [];
    const baseTs = Date.now();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const isVideo = file.type.startsWith('video/');
      const rec = await saveMediaBlob(file, isVideo ? 'VIDEO' : 'IMAGE', file.name);
      entries.push({
        id: `alb_${baseTs + i}_${Math.random().toString(36).slice(2, 6)}`,
        kind: isVideo ? 'VIDEO' : 'IMAGE',
        mediaId: rec.id,
        createdAt: baseTs + i,
        caption: '',
        polaroidFormat: null,
        polaroidFrame: 'classic',
        filter: 'ORIGINAL',
        filterStrength: 1,
        watermark: 'NONE',
        stickers: [],
      });
    }
    updatePersisted((prev) => ({ ...prev, albumPhotos: [...entries.reverse(), ...prev.albumPhotos] }));
    if (entries.length === 1) {
      setPreviewId(entries[0].id);
      setEditingId(null);
    } else {
      showToast(t('album.imported_count', { count: entries.length }, `已导入 ${entries.length} 项到相册`));
    }
  };

  const handleAddQuickCard = useCallback(
    (photo: AlbumPhoto) => {
      const cat =
        persisted.selectedCategory ||
        persisted.categories[0]?.name ||
        t('quick_presets.general.name', undefined, '常用');
      updatePersisted((prev) => ({
        ...prev,
        phrases: [
          ...prev.phrases,
          {
            id: `phrase_${Date.now()}`,
            category: cat,
            title: photo.caption || t('album.default_photo_title', undefined, '相册照片'),
            text: '',
            type: 'MEDIA',
            mediaId: photo.mediaId,
            colorMode: 'DEFAULT',
            color: '#038387',
            autoPlay: true,
          },
        ],
      }));
      showToast(t('album.added_to_quick', { group: cat }, `已添加到「${cat}」快捷卡片`));
    },
    [persisted.selectedCategory, persisted.categories, updatePersisted, showToast, t],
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
      cleanupUnreferencedMedia([photo], remaining);
      if (editingId === photo.id) setEditingId(null);
      if (previewId === photo.id) {
        if (remaining.length === 0) {
          setPreviewId(null);
        } else {
          const nextIdx = Math.min(remaining.length - 1, Math.max(0, idx));
          setPreviewId(remaining[nextIdx].id);
        }
      }
      showToast(t('album.deleted_toast', undefined, '已删除'));
    },
    [persisted.albumPhotos, updatePersisted, cleanupUnreferencedMedia, editingId, previewId, showToast, t],
  );

  /** Renders an album photo (with filter/LUT/effects/watermark/polaroid) or video into a downloadable Blob (iOS-safe). */
  const renderAlbumItemToBlob = useCallback(
    async (photo: AlbumPhoto, batchIndex?: number): Promise<RenderedAlbumExport | null> => {
      if (photo.kind === 'VIDEO') {
        const rec = await getMediaRecord(photo.mediaId).catch(() => null);
        let blob: Blob | null = rec?.blob ?? null;
        if (!blob) {
          const src = urls[photo.id] || (await getMediaObjectUrl(photo.mediaId));
          if (!src) return null;
          blob = await fetch(src).then((r) => r.blob());
        }
        if (!blob) return null;
        const mime = blob.type || 'video/webm';
        const ext = mime.includes('mp4') ? 'mp4' : mime.includes('quicktime') ? 'mov' : 'webm';
        return {
          photoId: photo.id,
          blob,
          filename: buildExportFilename(photo, ext, batchIndex),
          mime,
        };
      }

      // Fast lossless passthrough when photo has no filter/effect/watermark/polaroid edits
      if (isUneditedAlbumImage(photo)) {
        const rec = await getMediaRecord(photo.mediaId).catch(() => null);
        if (rec?.blob && /^image\/(jpeg|jpg|png|webp)$/i.test(rec.blob.type)) {
          const ext = rec.blob.type.includes('png')
            ? 'png'
            : rec.blob.type.includes('webp')
            ? 'webp'
            : 'jpg';
          return {
            photoId: photo.id,
            blob: rec.blob,
            filename: buildExportFilename(photo, ext, batchIndex),
            mime: rec.blob.type,
          };
        }
      }

      const src = urls[photo.id] || (await getMediaObjectUrl(photo.mediaId));
      if (!src) return null;

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = src;
      });

      const natW = Math.max(1, img.naturalWidth || img.width);
      const natH = Math.max(1, img.naturalHeight || img.height);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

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

        // Center-crop image into photo area and apply GPU/CPU look (effects -> filter/LUT)
        const off = document.createElement('canvas');
        off.width = photoW;
        off.height = photoH;
        const octx = off.getContext('2d')!;
        const photoEffects = normalizePhotoEffects(photo.effects);
        const customLut =
          photo.filter === 'CUSTOM' && photo.customLutId
            ? customLutMap[photo.customLutId]?.lut ?? null
            : null;
        const renderedOff = renderSourceWithWebGlLookToContext(
          img,
          natW,
          natH,
          octx,
          photoW,
          photoH,
          {
            filter: photo.filter,
            filterStrength: photo.filterStrength ?? 1,
            customLut,
            effects: photoEffects,
          },
        );
        if (!renderedOff) {
          const scale = Math.max(photoW / natW, photoH / natH);
          const dw = natW * scale;
          const dh = natH * scale;
          octx.drawImage(img, (photoW - dw) / 2, (photoH - dh) / 2, dw, dh);
          if (hasActivePhotoEffects(photoEffects)) {
            applyPhotoEffectsStackToCanvas(octx, photoW, photoH, photoEffects);
          }
          if (photo.filter !== 'ORIGINAL') {
            applyColorMatrixToCanvas(octx, photoW, photoH, photo.filter, photo.filterStrength ?? 1, customLut);
          }
        }

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(padX, padTop, photoW, photoH, Math.round(outW * frameDef.photoRadius));
        ctx.clip();
        ctx.drawImage(off, padX, padTop);
        ctx.restore();
        off.width = 0;
        off.height = 0;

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
        // Keep max edge <= 2048 so iOS WebKit canvas allocation stays well inside GPU memory ceiling
        const scale = Math.min(1, 2048 / Math.max(natW, natH));
        const outW = Math.max(1, Math.round(natW * scale));
        const outH = Math.max(1, Math.round(natH * scale));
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

        const photoEffects = normalizePhotoEffects(photo.effects);
        const customLut =
          photo.filter === 'CUSTOM' && photo.customLutId
            ? customLutMap[photo.customLutId]?.lut ?? null
            : null;
        const off = document.createElement('canvas');
        off.width = outW;
        off.height = outH;
        const octx = off.getContext('2d')!;
        const renderedOff = renderSourceWithWebGlLookToContext(
          img,
          natW,
          natH,
          octx,
          outW,
          outH,
          {
            filter: photo.filter,
            filterStrength: photo.filterStrength ?? 1,
            customLut,
            effects: photoEffects,
          },
        );
        if (!renderedOff) {
          octx.drawImage(img, 0, 0, outW, outH);
          if (hasActivePhotoEffects(photoEffects)) {
            applyPhotoEffectsStackToCanvas(octx, outW, outH, photoEffects);
          }
          if (photo.filter !== 'ORIGINAL') {
            applyColorMatrixToCanvas(octx, outW, outH, photo.filter, photo.filterStrength ?? 1, customLut);
          }
        }
        ctx.drawImage(off, 0, 0, outW, outH);
        off.width = 0;
        off.height = 0;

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

      const blob =
        (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.93))) ||
        (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png')));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) return null;
      const ext = blob.type === 'image/png' ? 'png' : 'jpg';
      return {
        photoId: photo.id,
        blob,
        filename: buildExportFilename(photo, ext, batchIndex),
        mime: blob.type || 'image/jpeg',
      };
    },
    [urls, customLutMap],
  );

  /** Single-item export using the exact Blob + DOM-attached anchor path proven on iOS (same as Camera auto-save). */
  const exportRenderedImage = useCallback(
    async (photo: AlbumPhoto) => {
      if (exportBusy) return;
      setExportBusy(true);
      try {
        const rendered = await renderAlbumItemToBlob(photo);
        if (!rendered) {
          showToast(t('album.export_failed', undefined, '导出失败，请稍后重试'));
          return;
        }
        triggerLocalFileDownload(rendered.blob, rendered.filename);
        showToast(
          photo.kind === 'VIDEO'
            ? t('album.video_download_started', undefined, '视频已开始下载')
            : t('album.exported_local', undefined, '已导出到本地'),
        );
      } catch {
        showToast(t('album.export_failed', undefined, '导出失败，请稍后重试'));
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, renderAlbumItemToBlob, showToast, t],
  );

  /** Native Web Share Sheet export (on iOS opens Share Sheet with "存储图像" directly into Apple Photos). */
  const shareRenderedImage = useCallback(
    async (photo: AlbumPhoto) => {
      if (exportBusy) return;
      setExportBusy(true);
      try {
        const rendered = await renderAlbumItemToBlob(photo);
        if (!rendered) {
          showToast(t('album.share_prepare_failed', undefined, '准备分享失败，请重试'));
          return;
        }
        const file = new File([rendered.blob], rendered.filename, { type: rendered.mime });
        const canShare = canNavigatorShareFiles([file]);
        if (!canShare) {
          triggerLocalFileDownload(rendered.blob, rendered.filename);
          showToast(t('album.share_fallback_download', undefined, '当前环境不支持系统分享，已改为本地下载'));
          return;
        }
        try {
          await navigator.share({ files: [file] });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          // If async canvas rendering expired iOS transient user gesture, open a fresh-tap modal
          setReadyExport({
            items: [rendered],
            files: [file],
            canShare: true,
            totalBytes: rendered.blob.size,
            singleShareFallback: true,
          });
        }
      } catch {
        showToast(t('album.share_failed_retry', undefined, '分享失败，请重试'));
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, renderAlbumItemToBlob, showToast, t],
  );

  const toggleSelectPhoto = useCallback(
    (photoId: string, shiftKey = false) => {
      haptic(6);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedIdRef.current) {
          const ids = persisted.albumPhotos.map((p) => p.id);
          const a = ids.indexOf(lastSelectedIdRef.current);
          const b = ids.indexOf(photoId);
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            for (let i = lo; i <= hi; i++) next.add(ids[i]);
            return next;
          }
        }
        if (next.has(photoId)) next.delete(photoId);
        else next.add(photoId);
        return next;
      });
      lastSelectedIdRef.current = photoId;
    },
    [haptic, persisted.albumPhotos],
  );

  const handleSelectAllToggle = useCallback(() => {
    haptic(8);
    if (selectedIds.size >= persisted.albumPhotos.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(persisted.albumPhotos.map((p) => p.id)));
    }
  }, [haptic, selectedIds.size, persisted.albumPhotos]);

  const handleBatchExport = useCallback(async () => {
    if (exportBusy || batchProgress) return;
    const targets = persisted.albumPhotos.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) return;

    if (targets.length === 1) {
      await exportRenderedImage(targets[0]);
      return;
    }

    setExportBusy(true);
    setBatchProgress({ done: 0, total: targets.length });
    try {
      const items: RenderedAlbumExport[] = [];
      for (let i = 0; i < targets.length; i++) {
        const rendered = await renderAlbumItemToBlob(targets[i], i);
        if (rendered) items.push(rendered);
        setBatchProgress({ done: i + 1, total: targets.length });
        // Yield briefly so progress bar repaints smoothly on mobile
        await new Promise((res) => window.setTimeout(res, 0));
      }

      if (items.length === 0) {
        showToast(t('album.export_prepare_failed', undefined, '未能准备导出文件，请重试'));
        return;
      }
      if (items.length === 1) {
        triggerLocalFileDownload(items[0].blob, items[0].filename);
        showToast(t('album.exported_one', undefined, '已导出 1 项到本地'));
        return;
      }

      const files = items.map((it) => new File([it.blob], it.filename, { type: it.mime }));
      const totalBytes = items.reduce((acc, it) => acc + it.blob.size, 0);
      setReadyExport({
        items,
        files,
        canShare: canNavigatorShareFiles(files),
        totalBytes,
      });
    } catch {
      showToast(t('album.batch_export_failed', undefined, '批量导出处理失败，请重试'));
    } finally {
      setBatchProgress(null);
      setExportBusy(false);
    }
  }, [exportBusy, batchProgress, persisted.albumPhotos, selectedIds, exportRenderedImage, renderAlbumItemToBlob, showToast, t]);

  const executeReadyShare = useCallback(async () => {
    if (!readyExport) return;
    try {
      await navigator.share({ files: readyExport.files });
      setReadyExport(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      showToast(t('album.share_unavailable_zip', undefined, '系统分享暂不可用，可改用打包下载'));
    }
  }, [readyExport, showToast, t]);

  const executeReadyZipDownload = useCallback(async () => {
    if (!readyExport) return;
    const snap = readyExport;
    setReadyExport(null);
    try {
      if (snap.items.length === 1) {
        triggerLocalFileDownload(snap.items[0].blob, snap.items[0].filename);
        showToast(t('album.exported_local', undefined, '已导出到本地'));
        return;
      }
      const buffers = await Promise.all(snap.items.map((it) => it.blob.arrayBuffer()));
      const entries: Record<string, Uint8Array> = {};
      const usedNames = new Set<string>();
      for (let i = 0; i < snap.items.length; i++) {
        let name = snap.items[i].filename;
        let dup = 2;
        while (usedNames.has(name)) {
          const dot = name.lastIndexOf('.');
          name = dot > 0 ? `${name.slice(0, dot)}_${dup}${name.slice(dot)}` : `${name}_${dup}`;
          dup++;
        }
        usedNames.add(name);
        entries[name] = new Uint8Array(buffers[i]);
      }
      // Level 0 (STORE): JPEG/WebM are already compressed, so packing is instant & low-memory
      const zipBytes = zipSync(entries, { level: 0 });
      const zipBlob = new Blob([zipBytes.slice()], { type: 'application/zip' });
      const zipName = `KIGTTS_Album_${formatExportStamp(Date.now())}.zip`;
      triggerLocalFileDownload(zipBlob, zipName);
      showToast(t('album.zip_exported', { count: snap.items.length }, `已打包导出 ${snap.items.length} 项 (ZIP)`));
    } catch {
      showToast(t('album.zip_failed', undefined, '打包 ZIP 失败，请重试'));
    }
  }, [readyExport, showToast, t]);

  const executeReadySequentialDownload = useCallback(() => {
    if (!readyExport) return;
    const items = readyExport.items;
    setReadyExport(null);
    items.forEach((it, idx) => {
      window.setTimeout(() => {
        triggerLocalFileDownload(it.blob, it.filename);
      }, idx * 260);
    });
    showToast(t('album.saving_one_by_one', { count: items.length }, `正在逐张保存 ${items.length} 项到本地`));
  }, [readyExport, showToast, t]);

  const handleBatchAddQuickCards = useCallback(() => {
    const targets = persisted.albumPhotos.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) return;
    const cat =
      persisted.selectedCategory ||
      persisted.categories[0]?.name ||
      t('quick_presets.general.name', undefined, '常用');
    const baseTs = Date.now();
    updatePersisted((prev) => ({
      ...prev,
      phrases: [
        ...prev.phrases,
        ...targets.map((photo, idx) => ({
          id: `phrase_${baseTs + idx}_${Math.random().toString(36).slice(2, 5)}`,
          category: cat,
          title: photo.caption || t('album.default_photo_title', undefined, '相册照片'),
          text: '',
          type: 'MEDIA' as const,
          mediaId: photo.mediaId,
          colorMode: 'DEFAULT' as const,
          color: '#038387',
          autoPlay: true,
        })),
      ],
    }));
    showToast(t('album.added_batch_to_quick', { count: targets.length, group: cat }, `已将 ${targets.length} 项添加到「${cat}」快捷卡片`));
    exitSelectionMode();
  }, [persisted.albumPhotos, selectedIds, persisted.selectedCategory, persisted.categories, updatePersisted, showToast, exitSelectionMode, t]);

  const handleBatchDeleteConfirm = useCallback(() => {
    const targets = persisted.albumPhotos.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) {
      setBatchDeleteOpen(false);
      return;
    }
    const removedSet = new Set(targets.map((p) => p.id));
    const remaining = persisted.albumPhotos.filter((p) => !removedSet.has(p.id));
    updatePersisted((prev) => ({
      ...prev,
      albumPhotos: prev.albumPhotos.filter((p) => !removedSet.has(p.id)),
    }));
    cleanupUnreferencedMedia(targets, remaining);
    setBatchDeleteOpen(false);
    exitSelectionMode();
    showToast(t('album.deleted_batch', { count: targets.length }, `已删除 ${targets.length} 项`));
  }, [persisted.albumPhotos, selectedIds, updatePersisted, cleanupUnreferencedMedia, exitSelectionMode, showToast, t]);

  const modalReadyExport = readyExport ?? lastReadyExportRef.current;
  const renderExportModal = (
    <ModalDialog
      open={Boolean(readyExport)}
      title={
        modalReadyExport?.singleShareFallback
          ? t('album.ready_title', undefined, '准备就绪')
          : t('album.ready_count_title', { count: modalReadyExport?.items.length ?? 0 }, `已准备好 ${modalReadyExport?.items.length ?? 0} 项`)
      }
      onClose={() => setReadyExport(null)}
      maxWidth={380}
      actions={
        <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setReadyExport(null)}>
          {t('action.cancel', undefined, '取消')}
        </button>
      }
    >
      {modalReadyExport && (
        <div
          data-testid="album-batch-export-modal"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {modalReadyExport.singleShareFallback
              ? t(
                  'album.ready_single_desc',
                  { size: formatByteSize(modalReadyExport.totalBytes) },
                  `文件大小约 ${formatByteSize(modalReadyExport.totalBytes)}，轻点下方按钮即可保存。`,
                )
              : isIos && modalReadyExport.canShare
              ? t(
                  'album.ready_ios_batch_desc',
                  { count: modalReadyExport.items.length, size: formatByteSize(modalReadyExport.totalBytes) },
                  `共 ${modalReadyExport.items.length} 项（约 ${formatByteSize(modalReadyExport.totalBytes)}）。选择「存至系统相册」可在系统分享菜单中点击「存储 ${modalReadyExport.items.length} 张图像」直接写入相册。`,
                )
              : t(
                  'album.ready_batch_desc',
                  { count: modalReadyExport.items.length, size: formatByteSize(modalReadyExport.totalBytes) },
                  `共 ${modalReadyExport.items.length} 项（约 ${formatByteSize(modalReadyExport.totalBytes)}），请选择导出方式：`,
                )}
          </div>

          {isIos && modalReadyExport.canShare && (
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              data-testid="album-batch-share-btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={executeReadyShare}
            >
              <SymbolIcon name="ios_share" size={18} />
              <span>
                {modalReadyExport.items.length === 1
                  ? t('album.save_share_single', undefined, '存至系统相册 / 分享')
                  : t('album.save_share_batch', { count: modalReadyExport.items.length }, `存至系统相册 / 分享 (${modalReadyExport.items.length} 项)`)}
              </span>
            </button>
          )}

          <button
            type="button"
            className={`m3e-btn ${isIos && modalReadyExport.canShare ? 'm3e-btn-tonal' : 'm3e-btn-filled'}`}
            data-testid="album-batch-zip-btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={executeReadyZipDownload}
          >
            <SymbolIcon name={modalReadyExport.items.length === 1 ? 'download' : 'folder_zip'} size={18} />
            <span>
              {modalReadyExport.items.length === 1
                ? t('album.download_single', undefined, '下载文件到本地')
                : t('album.download_zip', { count: modalReadyExport.items.length }, `打包为 ZIP 下载 (${modalReadyExport.items.length} 项)`)}
            </span>
          </button>

          {!isIos && modalReadyExport.canShare && (
            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              data-testid="album-batch-share-btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={executeReadyShare}
            >
              <SymbolIcon name="share" size={18} />
              <span>
                {t('album.system_share_batch', { count: modalReadyExport.items.length }, `系统分享 (${modalReadyExport.items.length} 项)`)}
              </span>
            </button>
          )}

          {!isIos && modalReadyExport.items.length > 1 && (
            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              data-testid="album-batch-seq-btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={executeReadySequentialDownload}
            >
              <SymbolIcon name="download" size={18} />
              <span>
                {t('album.save_each_batch', { count: modalReadyExport.items.length }, `逐张保存到本地 (${modalReadyExport.items.length} 项)`)}
              </span>
            </button>
          )}
        </div>
      )}
    </ModalDialog>
  );

  // Layer 3: Dedicated Photo Editor (separate from Preview)
  const editingPhoto = editingId
    ? persisted.albumPhotos.find((p) => p.id === editingId) || null
    : null;
  if (editingPhoto) {
    return (
      <>
        <AlbumPhotoEditor
          photo={editingPhoto}
          src={urls[editingPhoto.id]}
          customLuts={persisted.customLuts}
          customLutMap={customLutMap}
          onCancel={() => setEditingId(null)}
          onSave={(patch) => {
            updatePhoto(editingPhoto.id, patch);
            setEditingId(null);
            showToast(t('album.edits_saved', undefined, '已保存编辑'));
          }}
          onExportDraft={exportRenderedImage}
        />
        {renderExportModal}
      </>
    );
  }

  // Layer 2: Immersive Full-Screen Preview (separate from Editor)
  if (previewId && persisted.albumPhotos.some((p) => p.id === previewId)) {
    return (
      <>
        <AlbumPreviewOverlay
          photos={persisted.albumPhotos}
          currentId={previewId}
          urls={urls}
          customLutMap={customLutMap}
          exportBusy={exportBusy}
          canShareSheet={hasNativeShare}
          onSelectId={setPreviewId}
          onClose={() => setPreviewId(null)}
          onOpenEditor={(photo) => setEditingId(photo.id)}
          onExport={exportRenderedImage}
          onShare={shareRenderedImage}
          onAddQuickCard={handleAddQuickCard}
          onDelete={handleDeletePhoto}
        />
        {renderExportModal}
      </>
    );
  }

  const allSelected =
    persisted.albumPhotos.length > 0 && selectedIds.size >= persisted.albumPhotos.length;
  const selectedCount = selectedIds.size;

  // Layer 1: Album Grid Overview (supports long-press multi-select & batch export/delete)
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <PageScaffold
        title={
          selectionMode
            ? selectedCount > 0
              ? t('file.selected_count', { count: selectedCount }, `已选 ${selectedCount} 项`)
              : t('camera.choose_photos', undefined, '选择照片')
            : t('nav.album', undefined, '相册')
        }
        large={!selectionMode}
        onBack={selectionMode ? exitSelectionMode : navigateBack}
        actions={
          selectionMode ? (
            <>
              <button
                type="button"
                className="m3e-btn m3e-btn-tonal"
                data-testid="album-select-all"
                style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                onClick={handleSelectAllToggle}
              >
                {allSelected ? t('album.deselect_all', undefined, '取消全选') : t('album.select_all', undefined, '全选')}
              </button>
              <button
                type="button"
                className="m3e-btn m3e-btn-text"
                data-testid="album-select-done"
                style={{ minHeight: 36, padding: '0 10px', fontSize: 13 }}
                onClick={exitSelectionMode}
              >
                {t('action.done', undefined, '完成')}
              </button>
            </>
          ) : (
            <>
              {persisted.albumPhotos.length > 0 && (
                <button
                  type="button"
                  className="plain-icon-btn"
                  data-testid="album-select-toggle"
                  title={t('album.multi_select', undefined, '多选管理')}
                  aria-label={t('album.multi_select', undefined, '多选管理')}
                  onClick={() => {
                    haptic(8);
                    setSelectionMode(true);
                    setSelectedIds(new Set());
                    lastSelectedIdRef.current = null;
                  }}
                >
                  <SymbolIcon name="checklist" size={22} />
                </button>
              )}
              <label
                className="plain-icon-btn"
                title={t('camera.import_photo', undefined, '导入照片')}
                style={{ cursor: 'pointer' }}
              >
                <SymbolIcon name="add_photo_alternate" size={22} />
                <input
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  data-testid="album-import-input"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      handleImportFiles(e.target.files);
                    }
                    e.target.value = '';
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
                <span>{t('album.go_shoot', undefined, '去拍照')}</span>
              </button>
            </>
          )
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
            <div>{t('album.empty_web', undefined, '内置相册还是空的，拍一张照片或导入本地照片试试吧！')}</div>
          </div>
        ) : (
          <div
            data-testid="album-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
              gap: 10,
              paddingBottom: selectionMode ? 104 : 16,
            }}
          >
            {persisted.albumPhotos.map((p) => {
              const filterDef = PHOTO_FILTERS.find((f) => f.id === p.filter);
              const isSelected = selectionMode && selectedIds.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`album-item-${p.id}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  className={`album-grid-tile ${isSelected ? 'is-selected' : ''}`}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'mouse' && e.button !== 0) return;
                    if (selectionMode) return;
                    clearLongPressTimer();
                    const startX = e.clientX;
                    const startY = e.clientY;
                    longPressRef.current = {
                      photoId: p.id,
                      startX,
                      startY,
                      timer: window.setTimeout(() => {
                        longPressRef.current.timer = null;
                        suppressClickUntilRef.current = performance.now() + 450;
                        haptic(16);
                        setSelectionMode(true);
                        setSelectedIds(new Set([p.id]));
                        lastSelectedIdRef.current = p.id;
                      }, 420),
                    };
                  }}
                  onPointerMove={(e) => {
                    if (longPressRef.current.timer === null) return;
                    const dist = Math.hypot(
                      e.clientX - longPressRef.current.startX,
                      e.clientY - longPressRef.current.startY,
                    );
                    if (dist > 10) clearLongPressTimer();
                  }}
                  onPointerUp={clearLongPressTimer}
                  onPointerCancel={clearLongPressTimer}
                  onPointerLeave={clearLongPressTimer}
                  onClick={(e) => {
                    if (performance.now() < suppressClickUntilRef.current) {
                      e.preventDefault();
                      return;
                    }
                    if (selectionMode) {
                      toggleSelectPhoto(p.id, e.shiftKey);
                      return;
                    }
                    setPreviewId(p.id);
                    setEditingId(null);
                  }}
                >
                  <div className="album-grid-tile-media">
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
                        alt={p.caption || t('album.photos', undefined, '照片')}
                        draggable={false}
                        style={{
                          filter:
                            p.filter !== 'ORIGINAL' && filterDef && filterDef.cssPreview !== 'none'
                              ? filterDef.cssPreview
                              : undefined,
                        }}
                      />
                    ) : null}
                  </div>
                  {selectionMode && (
                    <span className="album-grid-check" aria-hidden="true">
                      {isSelected && <SymbolIcon name="check" size={16} />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </PageScaffold>

      {/* Sticky Floating M3E Multi-Select Bottom Action Bar (enter + exit slide/fade motion) */}
      {selectionBarPresence.mounted && (() => {
        const displayCount = selectionMode ? selectedCount : lastSelectedCountRef.current;
        return (
          <div
            className={`album-selection-bar ${selectionBarPresence.visible ? 'is-open' : selectionBarPresence.closing ? 'is-closing' : ''}`}
            data-testid="album-selection-bar"
            role="toolbar"
            aria-label={t('album.batch_bar_label', undefined, '相册多选操作栏')}
            style={{ pointerEvents: selectionMode ? 'auto' : 'none' }}
          >
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              data-testid="album-batch-export"
              disabled={displayCount === 0 || exportBusy || Boolean(batchProgress)}
              style={{ flex: 1, minWidth: 0, justifyContent: 'center', padding: '0 14px' }}
              onClick={handleBatchExport}
            >
              <SymbolIcon name="download" size={18} />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {batchProgress
                  ? t('album.batch_progress', { done: batchProgress.done, total: batchProgress.total }, `处理 ${batchProgress.done}/${batchProgress.total}…`)
                  : displayCount > 0
                  ? t('album.export_count', { count: displayCount }, `导出 (${displayCount})`)
                  : t('album.batch_export', undefined, '批量导出')}
              </span>
            </button>

            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              data-testid="album-batch-quickcard"
              disabled={displayCount === 0 || exportBusy || Boolean(batchProgress)}
              title={t('album.add_to_quick_card', undefined, '添加到快捷卡片')}
              style={{ padding: '0 12px', flexShrink: 0 }}
              onClick={handleBatchAddQuickCards}
            >
              <SymbolIcon name="add_to_photos" size={18} />
              <span>{t('album.quick_card_short', undefined, '卡片')}</span>
            </button>

            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              data-testid="album-batch-delete"
              disabled={displayCount === 0 || exportBusy || Boolean(batchProgress)}
              style={{
                padding: '0 12px',
                flexShrink: 0,
                background:
                  displayCount > 0
                    ? 'var(--md-sys-color-error-container)'
                    : undefined,
                color:
                  displayCount > 0
                    ? 'var(--md-sys-color-on-error-container)'
                    : undefined,
              }}
              onClick={() => setBatchDeleteOpen(true)}
            >
              <SymbolIcon name="delete_outline" size={18} />
              <span>{t('action.delete', undefined, '删除')}</span>
            </button>
          </div>
        );
      })()}

      {/* Batch Delete Confirmation Dialog */}
      <ModalDialog
        open={batchDeleteOpen}
        title={t('album.delete_selected_title', { count: selectedCount }, `删除选中的 ${selectedCount} 项？`)}
        onClose={() => setBatchDeleteOpen(false)}
        maxWidth={360}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setBatchDeleteOpen(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              data-testid="album-batch-delete-confirm"
              style={{ background: 'var(--md-sys-color-error)', color: 'var(--md-sys-color-on-error)' }}
              onClick={handleBatchDeleteConfirm}
            >
              {t('album.delete_selected_confirm', undefined, '确认删除')}
            </button>
          </>
        }
      >
        <div style={{ fontSize: 13.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t(
            'album.delete_selected_body',
            { count: selectedCount },
            `删除后将从网页本地相册移除这 ${selectedCount} 项内容，无法撤销。`,
          )}
        </div>
      </ModalDialog>

      {renderExportModal}
    </div>
  );
};
