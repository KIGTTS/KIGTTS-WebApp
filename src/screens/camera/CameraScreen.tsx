import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, getMediaObjectUrl, saveMediaBlob } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import { deleteMediaRecord } from '../../storage/db';
import type {
  AlbumPhoto,
  CameraAspect,
  CameraMode,
  CustomLutRecord,
  ExpressionEffect,
  PhotoEffectLevels,
  PhotoFilterId,
  WatermarkStyle,
} from '../../types/app';
import {
  applyColorMatrixToCanvas,
  PHOTO_FILTERS,
} from '../../data/presets';
import { importAnyProfileFile } from '../../storage/profileCodec';
import { DetentSlider, ModalDialog } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { WatermarkPickerContent, watermarkStyleLabel } from '../../components/WatermarkPickerContent';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';
import {
  CAMERA_ZOOM_DIAL_BACKDROP,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  CameraZoomDial,
  cameraZoomFromPosition,
  cameraZoomPosition,
  cameraZoomStops,
  formatCameraZoom,
} from './CameraZoomDial';
import {
  CameraExpressionManagerModal,
  CameraExpressionPickerDrawer,
} from './CameraExpressionModals';
import {
  buildExpressionCatalog,
  compileExpressionEffect,
  drawCompiledExpression,
  preloadBuiltinExpressionIllustrations,
  type CompiledWebExpression,
} from '../../utils/cameraExpressions';
import type { TrackedFace } from '../../utils/kigarfaceTracker';
import { KigFaceWorkerClient, StickerTrackingFilter } from '../../utils/kigarfaceClient';
import {
  evictCustomLutCache,
  primeCustomLutCache,
  renderCustomLutThumbnail,
  useCameraLookThumbnails,
  useCustomLutLibrary,
} from '../../utils/cameraLookThumbnails';
import { parseCubeLut } from '../../utils/cubeLut';
import {
  CameraWebGlLookRenderer,
  renderSourceWithWebGlLookToContext,
  type CameraLookRenderParams,
} from '../../utils/cameraWebglLook';
import {
  applyPhotoEffectsStackToCanvas,
  countActivePhotoEffects,
  DEFAULT_PHOTO_EFFECTS,
  getLiveFilmGrainTextures,
  getPhotoEffectAmount,
  hasActivePhotoEffects,
  normalizePhotoEffects,
  renderFinalCaptureBlob,
  setPhotoEffectAmount,
  triggerLocalFileDownload,
  type ActivePhotoEffectId,
  type PhotoEffectId,
} from '../../utils/photoEffects';

type NativeAspect = '4:3' | '16:9' | '1:1' | 'FULL';
type GridMode = 'OFF' | 'THIRDS' | 'SQUARE';
type ProKey = 'EV' | 'SHUTTER' | 'ISO' | 'WB' | 'FOCUS';

const NATIVE_ASPECTS: { id: NativeAspect; label: string; labelKey?: string; longSide: number }[] = [
  { id: '4:3', label: '4:3', longSide: 4 / 3 },
  { id: '16:9', label: '16:9', longSide: 16 / 9 },
  { id: '1:1', label: '1:1', longSide: 1 },
  { id: 'FULL', label: '全屏', labelKey: 'camera.aspect.full', longSide: 0 },
];

const CAMERA_MODES: { id: CameraMode; labelKey: string; fallbackLabel: string }[] = [
  { id: 'SCAN', labelKey: 'camera.mode.scan', fallbackLabel: '扫码' },
  { id: 'PRO', labelKey: 'camera.mode.pro', fallbackLabel: '专业' },
  { id: 'VIDEO', labelKey: 'camera.mode.video', fallbackLabel: '录像' },
  { id: 'PHOTO', labelKey: 'camera.mode.photo', fallbackLabel: '拍照' },
];

const TIMER_OPTIONS: (0 | 3 | 10)[] = [0, 3, 10];
const GRID_OPTIONS: { id: GridMode; labelKey: string; fallbackLabel: string }[] = [
  { id: 'OFF', labelKey: 'option.off', fallbackLabel: '关闭' },
  { id: 'THIRDS', labelKey: 'camera.grid.thirds', fallbackLabel: '三分线' },
  { id: 'SQUARE', labelKey: 'camera.grid.square', fallbackLabel: '方格' },
];
const PHOTO_EFFECTS: { id: PhotoEffectId; i18nKey: string; fallbackLabel: string }[] = [
  { id: 'NONE', i18nKey: 'camera.effect.none', fallbackLabel: '无特效' },
  { id: 'VIGNETTE', i18nKey: 'camera.effect.vignette', fallbackLabel: '暗角' },
  { id: 'GRAIN', i18nKey: 'camera.effect.grain', fallbackLabel: '噪点' },
  { id: 'ABERRATION', i18nKey: 'camera.effect.aberration', fallbackLabel: '边缘色散' },
  { id: 'BLOOM', i18nKey: 'camera.effect.bloom', fallbackLabel: '辉光' },
];
const ACTIVE_EFFECT_ORDER: readonly ActivePhotoEffectId[] = ['VIGNETTE', 'GRAIN', 'ABERRATION', 'BLOOM'];

const ZOOM_STOPS = cameraZoomStops(CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);

function normalizeAspect(a: CameraAspect): NativeAspect {
  if (a === '16:9' || a === '1:1' || a === 'FULL') return a;
  return '4:3';
}

function aspectRatioForViewport(aspect: NativeAspect, w: number, h: number): number {
  const def = NATIVE_ASPECTS.find((x) => x.id === aspect) ?? NATIVE_ASPECTS[0];
  const base = def.longSide === 0 ? Math.max(w, h) / Math.max(1, Math.min(w, h)) : def.longSide;
  return w > h ? base : 1 / base;
}

function formatZoom(z: number): string {
  return formatCameraZoom(z);
}

function formatEv(ev: number): string {
  if (Math.abs(ev) < 0.05) return '0';
  return `${ev > 0 ? '+' : ''}${ev.toFixed(1)}`;
}

// ---------------------------------------------------------------------------
// Exact Native Geometry (`CameraUiPolicy.kt` + `CameraCaptureBaseline.kt`)
// ---------------------------------------------------------------------------

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function cameraPhotoWindow(width: number, height: number, ratio: number): { width: number; height: number } {
  if (width <= 0 || height <= 0 || ratio <= 0) return { width: 0, height: 0 };
  const fittedW = Math.min(width, height * ratio);
  return { width: fittedW, height: Math.min(height, fittedW / ratio) };
}

function cameraDockTrailingGap(longSide: number, shortSide: number): number {
  const REFERENCE_DEVICE_RATIO = 21 / 9;
  const LONG_DEVICE_RATIO = 24 / 9;
  const COMPACT_DEVICE_RATIO = 16 / 9;
  const CAMERA_HEADER_CLEARANCE = 52;
  const CAMERA_PREVIEW_SIDE_INSET = 12;
  const CAMERA_DOCK_RAIL_SPACE = 54 + 4 + 12;
  const REFERENCE_PORTRAIT_DOCK = 140;
  const STAGE_VERTICAL_PADDING = 4;
  const MIN_DOCK_TRAILING_GAP = 12;
  const MAX_DOCK_TRAILING_GAP = 164;

  const refLen = shortSide * REFERENCE_DEVICE_RATIO;
  const refFrameEnd =
    CAMERA_HEADER_CLEARANCE +
    CAMERA_PREVIEW_SIDE_INSET +
    Math.max(0, shortSide - 2 * CAMERA_PREVIEW_SIDE_INSET) / 0.75;
  const refGap = Math.max(
    MIN_DOCK_TRAILING_GAP,
    Math.min(
      MAX_DOCK_TRAILING_GAP,
      refLen - STAGE_VERTICAL_PADDING - refFrameEnd - CAMERA_DOCK_RAIL_SPACE - REFERENCE_PORTRAIT_DOCK,
    ),
  );
  const usualGap = Math.max(MIN_DOCK_TRAILING_GAP, refGap - Math.max(0, refLen - longSide));
  const compactGap = Math.max(
    MIN_DOCK_TRAILING_GAP,
    refGap - shortSide * (REFERENCE_DEVICE_RATIO - COMPACT_DEVICE_RATIO),
  );
  const longProgress = Math.max(
    0,
    Math.min(1, (longSide - refLen) / Math.max(1, shortSide * (LONG_DEVICE_RATIO - REFERENCE_DEVICE_RATIO))),
  );
  return usualGap + (compactGap - usualGap) * longProgress;
}

function cameraLongScreenPreviewShift(width: number, height: number, dockStart: number): number {
  const REFERENCE_DEVICE_RATIO = 21 / 9;
  const extra = Math.max(0, height + 8 - width * REFERENCE_DEVICE_RATIO);
  const frameDepth = Math.max(0, width - 24) / 0.75;
  const free = dockStart - 70 - 52 - 12 - frameDepth;
  return Math.min(extra * 0.42, Math.max(0, free), 48);
}

function cameraCenteredCaptureWindow(
  width: number,
  height: number,
  ratio: number,
  vertical: boolean,
  fullFrame: boolean,
  endLimit: number | null,
  portraitShift: number,
): RectBox {
  const fs = fullFrame ? 1 : 0;
  const header = Math.min(vertical ? 60 : 52, (vertical ? width : height) / 2) * (1 - fs);
  const side = Math.min(12, Math.min(width, height) * 0.25);
  const mainGap = side * (1 - fs);

  const left = vertical ? header + side : side;
  const top = vertical ? mainGap : header + mainGap;
  const rightEdge = width - side;
  const bottomEdge = height - mainGap;

  const right =
    endLimit !== null && vertical && endLimit - left >= 48 ? Math.min(endLimit, rightEdge) : rightEdge;
  const bottom =
    endLimit !== null && !vertical && endLimit - top >= 48 ? Math.min(endLimit, bottomEdge) : bottomEdge;

  const size = cameraPhotoWindow(right - left, bottom - top, ratio);
  const centerX = left + Math.max(0, right - left - size.width) * 0.5;
  const standard = 4 / 3;
  const squareProgress = vertical ? Math.max(0, Math.min(1, (standard - ratio) / (standard - 1))) : 0;
  const standardWidth = cameraPhotoWindow(right - left, bottom - top, standard).width;
  const squareOffset = Math.max(0, (standardWidth - size.width) * 0.5) * squareProgress;

  const x = vertical
    ? left + squareOffset * (1 - fs) + (centerX - left) * fs
    : centerX;
  const y = vertical
    ? top + Math.max(0, bottom - top - size.height) * 0.5
    : top + Math.min(portraitShift * (1 - fs), Math.max(0, bottom - top - size.height));

  return { left: x, top: y, width: size.width, height: size.height };
}

// Inline Tick Ruler supporting both Portrait (horizontal) and Landscape (vertical) (`CameraTickRuler.kt`)
const CameraTickRuler: React.FC<{
  min: number;
  max: number;
  step: number;
  value: number;
  label: string;
  vertical?: boolean;
  onChange: (v: number) => void;
}> = ({ min, max, step, value, label, vertical = false, onChange }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const ratio = max > min ? (value - min) / (max - min) : 0.5;
  const ticks = Math.min(25, Math.max(9, Math.round((max - min) / step) + 1));

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const frac = vertical
      ? Math.max(0, Math.min(1, (r.bottom - clientY) / Math.max(1, r.height)))
      : Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const raw = min + frac * (max - min);
    const snapped = Math.round(raw / step) * step;
    onChange(Number(Math.max(min, Math.min(max, snapped)).toFixed(2)));
  };

  if (vertical) {
    return (
      <div
        ref={trackRef}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 0) return;
          updateFromPointer(e.clientX, e.clientY);
        }}
        style={{
          flex: 1,
          width: 44,
          position: 'relative',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'ns-resize',
          touchAction: 'none',
          padding: '8px 0',
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: 2,
            top: '50%',
            transform: 'translateY(-50%) rotate(-90deg)',
            fontSize: 10.5,
            fontWeight: 'var(--kigtts-weight-bold)',
            color: 'var(--md-sys-color-primary)',
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
          }}
        >
          {label}
        </span>
        <div
          style={{
            position: 'relative',
            width: 16,
            height: '100%',
            marginLeft: 12,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {Array.from({ length: ticks }).map((_, idx) => {
            const isMid = idx === Math.floor(ticks / 2);
            return (
              <span
                key={idx}
                style={{
                  width: isMid ? 12 : 7,
                  height: isMid ? 2 : 1.2,
                  borderRadius: 1,
                  background: isMid
                    ? 'var(--md-sys-color-primary)'
                    : 'color-mix(in srgb, var(--md-sys-color-on-surface-variant) 55%, transparent)',
                }}
              />
            );
          })}
          <span
            style={{
              position: 'absolute',
              bottom: `${ratio * 100}%`,
              left: '50%',
              transform: 'translate(-50%, 50%)',
              width: 18,
              height: 4,
              borderRadius: 2,
              background: 'var(--md-sys-color-primary)',
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={trackRef}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.buttons === 0) return;
        updateFromPointer(e.clientX, e.clientY);
      }}
      style={{
        flex: 1,
        height: 44,
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'ew-resize',
        touchAction: 'none',
        padding: '0 8px',
      }}
    >
      <div
        style={{
          fontSize: 11.5,
          fontWeight: 'var(--kigtts-weight-bold)',
          color: 'var(--md-sys-color-primary)',
          lineHeight: 1,
          marginBottom: 4,
        }}
      >
        {label}
      </div>
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        {Array.from({ length: ticks }).map((_, idx) => {
          const isMid = idx === Math.floor(ticks / 2);
          return (
            <span
              key={idx}
              style={{
                width: isMid ? 2 : 1.2,
                height: isMid ? 12 : 7,
                borderRadius: 1,
                background: isMid
                  ? 'var(--md-sys-color-primary)'
                  : 'color-mix(in srgb, var(--md-sys-color-on-surface-variant) 55%, transparent)',
              }}
            />
          );
        })}
        <span
          style={{
            position: 'absolute',
            left: `${ratio * 100}%`,
            top: '50%',
            transform: 'translate(-50%, -50%)',
            width: 4,
            height: 18,
            borderRadius: 2,
            background: 'var(--md-sys-color-primary)',
          }}
        />
      </div>
    </div>
  );
};

// Vertical strength slider for Landscape Filter/Effect drawer (M3E bar handle)
const VerticalStrengthSlider: React.FC<{
  min: number;
  max: number;
  step: number;
  value: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}> = ({ min, max, step, value, disabled = false, onChange }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const ratio = max > min ? (value - min) / (max - min) : 0;

  const updateFromY = (clientY: number) => {
    if (disabled) return;
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (r.bottom - clientY) / Math.max(1, r.height)));
    const snapped = Math.round((min + frac * (max - min)) / step) * step;
    onChange(Number(Math.max(min, Math.min(max, snapped)).toFixed(2)));
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={(e) => {
        if (disabled) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        updateFromY(e.clientY);
      }}
      onPointerMove={(e) => {
        if (disabled || e.buttons === 0) return;
        updateFromY(e.clientY);
      }}
      style={{
        flex: 1,
        width: 36,
        margin: '8px 0',
        position: 'relative',
        display: 'flex',
        justifyContent: 'center',
        cursor: disabled ? 'default' : 'ns-resize',
        opacity: disabled ? 0.36 : 1,
        touchAction: 'none',
      }}
    >
      <div
        style={{
          width: 10,
          height: '100%',
          borderRadius: 999,
          background: 'var(--md-sys-color-surface-container-highest)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: `${ratio * 100}%`,
            background: 'var(--md-sys-color-primary)',
            borderRadius: 999,
          }}
        />
      </div>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: `${ratio * 100}%`,
          transform: 'translate(-50%, 50%)',
          width: 24,
          height: 4,
          borderRadius: 2,
          background: 'var(--md-sys-color-primary)',
          boxShadow: '0 0 0 2.5px var(--md-sys-color-surface-container)',
        }}
      />
    </div>
  );
};

export const CameraScreen: React.FC<{ initialMode?: CameraMode }> = ({ initialMode }) => {
  const { persisted, updatePersisted, navigate, navigateBack, showToast, haptic } = useApp();
  const { t } = useI18n();
  const pageActive = usePageActive();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  useEffect(() => {
    const measure = () => {
      const el = stageRef.current;
      const w = el && el.clientWidth > 0 ? el.clientWidth : window.innerWidth;
      const h = el && el.clientHeight > 0 ? el.clientHeight : window.innerHeight;
      setViewport((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = stageRef.current ? new ResizeObserver(measure) : null;
    if (ro && stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Exact `CameraUiPolicy.kt`: width > height * 1.25f
  const vertical = viewport.w > viewport.h * 1.25;

  // Core camera states matching `CardCameraScreen.kt` + `CameraOptions.kt`
  const [mode, setMode] = useState<CameraMode>(initialMode || 'PHOTO');
  const [facing, setFacing] = useState<'environment' | 'user'>('user');
  const [aspect, setAspect] = useState<NativeAspect>(() => normalizeAspect(persisted.camera.aspect));
  const [filter, setFilter] = useState<PhotoFilterId>(() => {
    const def = persisted.camera.defaultFilter;
    if (def === 'CUSTOM' && !persisted.camera.customLutId) return 'ORIGINAL';
    return def;
  });
  const [filterStrength, setFilterStrength] = useState<number>(() =>
    typeof persisted.camera.filterStrength === 'number'
      ? Math.max(0, Math.min(1, persisted.camera.filterStrength))
      : 1,
  );
  const [customLutId, setCustomLutId] = useState<string | null>(() => persisted.camera.customLutId ?? null);
  const [effects, setEffects] = useState<PhotoEffectLevels>(() =>
    normalizePhotoEffects(persisted.camera.effects),
  );
  const [selectedEffect, setSelectedEffect] = useState<PhotoEffectId>(() => {
    const initial = normalizePhotoEffects(persisted.camera.effects);
    for (const id of ACTIVE_EFFECT_ORDER) {
      if (getPhotoEffectAmount(initial, id) > 0.001) return id;
    }
    return 'NONE';
  });
  const [watermark, setWatermark] = useState<WatermarkStyle>(persisted.camera.watermark);
  const [gridMode, setGridMode] = useState<GridMode>(persisted.camera.showGrid ? 'THIRDS' : 'OFF');
  const [showLevel, setShowLevel] = useState(true);
  const [rollDeg, setRollDeg] = useState(0);
  const [timerSec, setTimerSec] = useState<0 | 3 | 10>(
    persisted.camera.timerSeconds === 10 ? 10 : persisted.camera.timerSeconds === 3 ? 3 : 0,
  );
  const [countdown, setCountdown] = useState<number | null>(null);
  const [countdownTimerId, setCountdownTimerId] = useState<number | null>(null);

  // Overlays & pickers
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [filterTab, setFilterTab] = useState<'FILTERS' | 'EFFECTS'>('FILTERS');
  const [stickersOpen, setStickersOpen] = useState(false);
  const [stickersMounted, setStickersMounted] = useState(false);
  const [stickersVisible, setStickersVisible] = useState(false);
  const [expressionManagerOpen, setExpressionManagerOpen] = useState(false);
  const [illustrationsReady, setIllustrationsReady] = useState(false);
  const [expressionId, setExpressionId] = useState<string | null>(() => persisted.camera.expressionId ?? null);
  const [faceFocus, setFaceFocus] = useState<boolean>(() => Boolean(persisted.camera.faceFocus));
  const [compiledExpression, setCompiledExpression] = useState<CompiledWebExpression | null>(null);
  const [trackerState, setTrackerState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const expressionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackerClientRef = useRef<KigFaceWorkerClient | null>(null);
  const trackerFilterRef = useRef<StickerTrackingFilter>(new StickerTrackingFilter());
  const trackerSampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestFacesRef = useRef<{
    faces: TrackedFace[];
    width: number;
    height: number;
    arrivedAt: number;
  }>({ faces: [], width: 0, height: 0, arrivedAt: 0 });
  const instantMotion = persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<'grid' | 'watermark'>('grid');
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [settingsDragY, setSettingsDragY] = useState(0);
  const settingsDragRef = useRef<{ startY: number; dragging: boolean } | null>(null);

  // Zoom, rotary zoom dial (`CameraZoomControls.kt` + `CameraZoomDial.kt`), EV & Pro parameters
  const [zoom, setZoom] = useState(1.0);
  const zoomRef = useRef(1.0);
  zoomRef.current = zoom;
  const [zoomDialOpen, setZoomDialOpen] = useState(false);
  const [zoomDialDragging, setZoomDialDragging] = useState(false);
  const [zoomDialMounted, setZoomDialMounted] = useState(false);
  const [zoomDialVisible, setZoomDialVisible] = useState(false);
  const zoomSuppressClickRef = useRef(0);
  const zoomLastTickRef = useRef(0);
  const zoomLastStopRef = useRef<number | null>(1);
  const pinchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const pinchSuppressTapRef = useRef(0);
  const [ev, setEv] = useState(0);
  const [proShutter, setProShutter] = useState(0);
  const [proIso, setProIso] = useState(0);
  const [proWb, setProWb] = useState(5500);
  const [proManualFocus, setProManualFocus] = useState(false);
  const [activeParam, setActiveParam] = useState<ProKey | null>(null);

  // Tap-to-focus + spot auto-metering + temporary side exposure slider (`CameraFocusOverlay.kt`)
  const [focusTarget, setFocusTarget] = useState<{
    x: number;
    y: number;
    key: number;
    w: number;
    h: number;
  } | null>(null);
  const [focusMeterEv, setFocusMeterEv] = useState(0);
  const [focusSliderDragging, setFocusSliderDragging] = useState(false);
  const focusFadeTimerRef = useRef<number | null>(null);
  const focusLastTickRef = useRef(0);
  const meterCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Mode strip auto-collapse & swipe-to-switch state (`CameraModeStrip.kt`)
  const [modeStripExpanded, setModeStripExpanded] = useState(true);
  const [modeStripWake, setModeStripWake] = useState(0);
  const [modeDragOffset, setModeDragOffset] = useState(0);
  const [modeStripDragging, setModeStripDragging] = useState(false);
  const [modePreviewIdx, setModePreviewIdx] = useState<number | null>(null);
  const modeDragRef = useRef<{
    pointerId: number;
    startPos: number;
    lastPos: number;
    lastTime: number;
    velocity: number;
    baseIdx: number;
    pitch: number;
    vertical: boolean;
    locked: boolean;
    lastTickIdx: number;
  } | null>(null);
  const modeSuppressClickRef = useRef(0);
  const modeWheelCoolRef = useRef(0);

  // Scan result dialog (for SCAN mode)
  const [scanResult, setScanResult] = useState<string | null>(null);

  // Stream & recording state
  const [streamReady, setStreamReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [lastThumbUrl, setLastThumbUrl] = useState<string | null>(null);

  // Floating temporary shutter (`CameraFloatingShutter.kt`)
  const [floatShutter, setFloatShutter] = useState<{ x: number; y: number } | null>(null);
  const [floatDimmed, setFloatDimmed] = useState(false);
  const [floatHoverDock, setFloatHoverDock] = useState(false);
  const [floatWake, setFloatWake] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglRendererRef = useRef<CameraWebGlLookRenderer | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const shutterAudioRef = useRef<HTMLAudioElement | null>(null);
  const mainShutterRef = useRef<HTMLButtonElement | null>(null);
  const importPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const importLutInputRef = useRef<HTMLInputElement | null>(null);
  const scanImageInputRef = useRef<HTMLInputElement | null>(null);

  const lookThumbs = useCameraLookThumbnails();
  const customLutMap = useCustomLutLibrary(persisted.customLuts);
  const activeCustomLutEntry = filter === 'CUSTOM' && customLutId ? customLutMap[customLutId] ?? null : null;
  const activeCustomLut = activeCustomLutEntry?.lut ?? null;
  const anyEffectActive = hasActivePhotoEffects(effects);
  const activeEffectCount = countActivePhotoEffects(effects);
  const liveGrain = useMemo(
    () => (effects.grain > 0.001 ? getLiveFilmGrainTextures() : null),
    [effects.grain],
  );

  // Persist camera filter + strength + stackable effects so choices survive screen transitions
  const persistCameraLook = useCallback(
    (next: {
      filter?: PhotoFilterId;
      filterStrength?: number;
      customLutId?: string | null;
      effects?: PhotoEffectLevels;
    }) => {
      updatePersisted((p) => ({
        ...p,
        camera: {
          ...p.camera,
          ...(next.filter !== undefined ? { defaultFilter: next.filter } : {}),
          ...(next.filterStrength !== undefined ? { filterStrength: next.filterStrength } : {}),
          ...(next.customLutId !== undefined ? { customLutId: next.customLutId } : {}),
          ...(next.effects !== undefined ? { effects: next.effects } : {}),
        },
      }));
    },
    [updatePersisted],
  );

  const handleSelectFilter = useCallback(
    (nextFilter: PhotoFilterId, nextCustomLutId: string | null = null) => {
      const nextStrength =
        nextFilter !== 'ORIGINAL' && filterStrength <= 0.01 ? 1 : filterStrength;
      setFilter(nextFilter);
      setCustomLutId(nextCustomLutId);
      if (nextStrength !== filterStrength) setFilterStrength(nextStrength);
      persistCameraLook({
        filter: nextFilter,
        customLutId: nextCustomLutId,
        filterStrength: nextStrength,
      });
      haptic(8);
    },
    [filterStrength, persistCameraLook, haptic],
  );

  const handleFilterStrengthChange = useCallback(
    (v: number) => {
      setFilterStrength(v);
      persistCameraLook({ filterStrength: v });
    },
    [persistCameraLook],
  );

  // Exact native `CameraEffectPicker.kt` stackable multi-effect toggle/focus behavior
  const handleSelectEffectTile = useCallback(
    (id: PhotoEffectId) => {
      haptic(8);
      if (id === 'NONE') {
        const cleared = { ...DEFAULT_PHOTO_EFFECTS };
        setEffects(cleared);
        setSelectedEffect('NONE');
        persistCameraLook({ effects: cleared });
        return;
      }
      const currentAmt = getPhotoEffectAmount(effects, id);
      if (currentAmt <= 0.001) {
        const next = setPhotoEffectAmount(effects, id, 0.6);
        setEffects(next);
        setSelectedEffect(id);
        persistCameraLook({ effects: next });
      } else if (selectedEffect !== id) {
        setSelectedEffect(id);
      } else {
        const next = setPhotoEffectAmount(effects, id, 0);
        setEffects(next);
        const fallbackActive =
          ACTIVE_EFFECT_ORDER.find((k) => getPhotoEffectAmount(next, k) > 0.001) ?? 'NONE';
        setSelectedEffect(fallbackActive);
        persistCameraLook({ effects: next });
      }
    },
    [effects, selectedEffect, persistCameraLook, haptic],
  );

  const handleEffectStrengthChange = useCallback(
    (v: number) => {
      if (selectedEffect === 'NONE') return;
      const next = setPhotoEffectAmount(effects, selectedEffect, v);
      setEffects(next);
      persistCameraLook({ effects: next });
    },
    [effects, selectedEffect, persistCameraLook],
  );

  const handleImportCubeLut = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const fallbackTitle =
          file.name.replace(/\.cube$/i, '').trim() || t('camera.filter.custom', undefined, '自定义 LUT');
        const lut = parseCubeLut(text, fallbackTitle);
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        const media = await saveMediaBlob(blob, 'LUT', file.name);
        const record: CustomLutRecord = {
          id: `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: lut.title,
          mediaId: media.id,
          createdAt: Date.now(),
        };
        const thumbUrl = await renderCustomLutThumbnail(lut);
        primeCustomLutCache(record, lut, thumbUrl);
        updatePersisted((prev) => ({
          ...prev,
          customLuts: [record, ...prev.customLuts],
          camera: {
            ...prev.camera,
            defaultFilter: 'CUSTOM',
            customLutId: record.id,
            filterStrength: 1,
          },
        }));
        setFilter('CUSTOM');
        setCustomLutId(record.id);
        setFilterStrength(1);
        haptic(12);
        showToast(t('camera.lut_imported', { title: lut.title }, `已导入 LUT：${lut.title}`));
      } catch (err) {
        showToast(
          err instanceof Error
            ? t('camera.lut_import_error', { message: err.message }, `LUT 导入失败：${err.message}`)
            : t('camera.lut_parse_failed', undefined, '无法解析 .cube LUT 文件'),
        );
      }
    },
    [updatePersisted, haptic, showToast, t],
  );

  const handleDeleteCustomLut = useCallback(
    async (record: CustomLutRecord) => {
      evictCustomLutCache(record.id);
      deleteMediaRecord(record.mediaId).catch(() => {});
      const wasActive = filter === 'CUSTOM' && customLutId === record.id;
      updatePersisted((prev) => ({
        ...prev,
        customLuts: prev.customLuts.filter((x) => x.id !== record.id),
        ...(wasActive
          ? {
              camera: {
                ...prev.camera,
                defaultFilter: 'ORIGINAL',
                customLutId: null,
              },
            }
          : {}),
      }));
      if (wasActive) {
        setFilter('ORIGINAL');
        setCustomLutId(null);
      }
      showToast(t('camera.lut_removed', { title: record.title }, `已移除 LUT：${record.title}`));
    },
    [filter, customLutId, updatePersisted, showToast, t],
  );

  useEffect(() => {
    setWatermark(persisted.camera.watermark);
  }, [persisted.camera.watermark]);

  useEffect(() => {
    shutterAudioRef.current = new Audio('./assets/audio/shutter.ogg');
  }, []);

  // Smooth mount -> enter & exit -> unmount lifecycle for Viewfinder Filter/Effect Drawer (`CameraViewfinderPicker.kt`)
  const filtersActive = filtersOpen && mode !== 'SCAN';
  useEffect(() => {
    if (filtersActive) {
      setFiltersMounted(true);
      if (instantMotion) {
        setFiltersVisible(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setFiltersVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setFiltersVisible(false);
    if (instantMotion || mode === 'SCAN') {
      setFiltersMounted(false);
      return;
    }
    const tid = window.setTimeout(() => setFiltersMounted(false), 230);
    return () => window.clearTimeout(tid);
  }, [filtersActive, instantMotion, mode]);

  // Preload built-in SVG expression illustrations once when camera opens
  useEffect(() => {
    let alive = true;
    preloadBuiltinExpressionIllustrations().then(() => {
      if (alive) setIllustrationsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const expressionCatalog = useMemo(
    () =>
      buildExpressionCatalog(
        t,
        persisted.customExpressions ?? [],
        persisted.expressionOrder ?? [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, persisted.customExpressions, persisted.expressionOrder, illustrationsReady],
  );

  const activeExpressionEffect = useMemo(
    () => (expressionId ? expressionCatalog.find((e) => e.id === expressionId) ?? null : null),
    [expressionId, expressionCatalog],
  );

  const compiledExpressionRef = useRef<CompiledWebExpression | null>(null);
  compiledExpressionRef.current = compiledExpression;

  useEffect(() => {
    let cancelled = false;
    if (!activeExpressionEffect || mode === 'SCAN') {
      setCompiledExpression(null);
      return;
    }
    compileExpressionEffect(activeExpressionEffect)
      .then((comp) => {
        if (!cancelled) setCompiledExpression(comp);
      })
      .catch(() => {
        if (!cancelled) setCompiledExpression(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeExpressionEffect, mode]);

  const handleSelectExpression = useCallback(
    (nextId: string | null) => {
      setExpressionId(nextId);
      updatePersisted((p) => ({ ...p, camera: { ...p.camera, expressionId: nextId } }));
      haptic(8);
    },
    [updatePersisted, haptic],
  );

  const handleSaveCustomExpression = useCallback(
    (saved: ExpressionEffect) => {
      updatePersisted((p) => {
        const list = (p.customExpressions ?? []).filter((e) => e.id !== saved.id);
        return { ...p, customExpressions: [...list, saved] };
      });
    },
    [updatePersisted],
  );

  const handleDeleteCustomExpression = useCallback(
    (id: string) => {
      updatePersisted((p) => ({
        ...p,
        customExpressions: (p.customExpressions ?? []).filter((e) => e.id !== id),
        camera: p.camera.expressionId === id ? { ...p.camera, expressionId: null } : p.camera,
      }));
      if (expressionId === id) setExpressionId(null);
    },
    [updatePersisted, expressionId],
  );

  const handleImportExpressionPack = useCallback(
    (imported: ExpressionEffect[]) => {
      if (imported.length === 0) return;
      const firstId = imported[0].id;
      updatePersisted((p) => {
        const map = new Map((p.customExpressions ?? []).map((e) => [e.id, e]));
        for (const fx of imported) map.set(fx.id, fx);
        return {
          ...p,
          customExpressions: Array.from(map.values()),
          camera: { ...p.camera, expressionId: firstId },
        };
      });
      setExpressionId(firstId);
    },
    [updatePersisted],
  );

  // Smooth mount -> enter & exit -> unmount lifecycle for Viewfinder Face Sticker Drawer (`CameraViewfinderPicker.kt`)
  const stickersActive = stickersOpen && mode !== 'SCAN';
  useEffect(() => {
    if (stickersActive) {
      setStickersMounted(true);
      if (instantMotion) {
        setStickersVisible(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setStickersVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setStickersVisible(false);
    if (instantMotion || mode === 'SCAN') {
      setStickersMounted(false);
      return;
    }
    const tid = window.setTimeout(() => setStickersMounted(false), 230);
    return () => window.clearTimeout(tid);
  }, [stickersActive, instantMotion, mode]);

  // Rotary zoom dial 750ms auto-hide + smooth fade mount/unmount lifecycle (`CameraZoomControls.kt:55,114`)
  const zoomDialEnabled =
    mode !== 'SCAN' && !filtersOpen && !stickersOpen && !settingsOpen && activeParam === null;
  const zoomDialActive = zoomDialOpen && zoomDialEnabled;

  useEffect(() => {
    if (!zoomDialEnabled) {
      setZoomDialDragging(false);
      setZoomDialOpen(false);
    }
  }, [zoomDialEnabled]);

  useEffect(() => {
    if (!zoomDialActive || zoomDialDragging) return;
    const tid = window.setTimeout(() => setZoomDialOpen(false), 750);
    return () => window.clearTimeout(tid);
  }, [zoomDialActive, zoomDialDragging, zoom]);

  useEffect(() => {
    if (zoomDialActive) {
      setZoomDialMounted(true);
      if (instantMotion) {
        setZoomDialVisible(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setZoomDialVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setZoomDialVisible(false);
    if (instantMotion || mode === 'SCAN') {
      setZoomDialMounted(false);
      return;
    }
    const tid = window.setTimeout(() => setZoomDialMounted(false), 200);
    return () => window.clearTimeout(tid);
  }, [zoomDialActive, instantMotion, mode]);

  // Smooth mount -> enter & exit -> unmount lifecycle for Camera Settings Bottom Sheet
  useEffect(() => {
    if (settingsOpen) {
      setSettingsPage('grid');
      setSettingsDragY(0);
      setSettingsMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setSettingsVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      setSettingsVisible(false);
      const t = window.setTimeout(() => {
        setSettingsMounted(false);
        setSettingsPage('grid');
        setSettingsDragY(0);
      }, 220);
      return () => window.clearTimeout(t);
    }
  }, [settingsOpen]);

  // Mode strip 2.6s auto-collapse (`CameraModeStrip.kt:70`)
  useEffect(() => {
    setModeStripExpanded(true);
    if (modeStripDragging) return;
    const id = window.setTimeout(() => setModeStripExpanded(false), 2600);
    return () => window.clearTimeout(id);
  }, [mode, modeStripWake, modeStripDragging, vertical]);

  // Floating shutter 3s auto-dim (`CameraFloatingShutter.kt:92`)
  useEffect(() => {
    if (!floatShutter) {
      setFloatDimmed(false);
      return;
    }
    setFloatDimmed(false);
    const id = window.setTimeout(() => setFloatDimmed(true), 3000);
    return () => window.clearTimeout(id);
  }, [floatShutter, floatWake]);

  useEffect(() => {
    if (!showLevel) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (typeof e.gamma === 'number' && Number.isFinite(e.gamma)) {
        setRollDeg(Math.max(-45, Math.min(45, e.gamma)));
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [showLevel]);

  useEffect(() => {
    let ok = true;
    const latest = persisted.albumPhotos.find((p) => p.kind === 'IMAGE');
    if (!latest) {
      setLastThumbUrl(null);
      return;
    }
    getMediaObjectUrl(latest.mediaId).then((u) => ok && setLastThumbUrl(u));
    return () => {
      ok = false;
    };
  }, [persisted.albumPhotos]);

  const startStream = useCallback(async () => {
    setCameraError(null);
    setStreamReady(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('camera.browser_unsupported');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: mode === 'VIDEO',
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setStreamReady(true);
      }
    } catch {
      setCameraError('camera.no_device_or_permission');
    }
  }, [facing, mode]);

  useEffect(() => {
    startStream();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
      }
    };
  }, [startStream]);

  useEffect(() => {
    if (mode !== 'SCAN' || !streamReady || scanResult) return;
    const BD = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
        };
      }
    ).BarcodeDetector;
    if (!BD) return;
    const detector = new BD({ formats: ['qr_code'] });
    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (cancelled || !videoRef.current || videoRef.current.videoWidth === 0) return;
      try {
        const codes = await detector.detect(videoRef.current);
        const val = codes[0]?.rawValue?.trim();
        if (val && !cancelled) {
          haptic(16);
          setScanResult(val);
        }
      } catch {
        // ignore transient frame error
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mode, streamReady, scanResult, haptic]);

  useEffect(() => {
    if (!recording) {
      setRecordSeconds(0);
      return;
    }
    const id = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  useEffect(() => {
    if (mode === 'SCAN') {
      setFiltersOpen(false);
      setStickersOpen(false);
      setActiveParam(null);
    }
    if (mode !== 'PRO' && activeParam && activeParam !== 'EV') {
      setActiveParam(null);
    }
  }, [mode, activeParam]);

  // Reset temporary spot-metered exposure and dismiss rotary zoom dial when switching lens or mode
  useEffect(() => {
    setFocusTarget(null);
    setFocusMeterEv(0);
    setFocusSliderDragging(false);
    setZoomDialDragging(false);
    setZoomDialOpen(false);
    trackerClientRef.current?.reset();
    trackerFilterRef.current.reset();
    latestFacesRef.current = { faces: [], width: 0, height: 0, arrivedAt: 0 };
    if (focusFadeTimerRef.current !== null) {
      window.clearTimeout(focusFadeTimerRef.current);
      focusFadeTimerRef.current = null;
    }
  }, [facing, mode]);

  useEffect(() => {
    return () => {
      if (focusFadeTimerRef.current !== null) {
        window.clearTimeout(focusFadeTimerRef.current);
      }
    };
  }, []);

  const scheduleFocusHide = useCallback((delayMs = 3200) => {
    if (focusFadeTimerRef.current !== null) {
      window.clearTimeout(focusFadeTimerRef.current);
    }
    focusFadeTimerRef.current = window.setTimeout(() => {
      focusFadeTimerRef.current = null;
      setFocusTarget(null);
    }, delayMs);
  }, []);

  // Combined effective EV = global EV + temporary tap-focus metered/adjusted EV
  const effectiveEv = Math.max(-2.5, Math.min(2.5, ev + focusMeterEv));

  // Sync hardware exposureCompensation constraint when the camera track exposes it
  useEffect(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        exposureCompensation?: { min?: number; max?: number; step?: number };
      };
      const range = caps.exposureCompensation;
      if (range && typeof range.min === 'number' && typeof range.max === 'number' && range.min < range.max) {
        const clamped = Math.max(range.min, Math.min(range.max, effectiveEv));
        track
          .applyConstraints({
            advanced: [{ exposureCompensation: clamped } as unknown as MediaTrackConstraintSet],
          })
          .catch(() => {});
      }
    } catch {
      // ignore unsupported hardware capability
    }
  }, [effectiveEv, streamReady]);

  // Tap-to-focus + automatic spot luminance metering (hardware pointsOfInterest + local video frame luminance)
  const handleViewfinderFocusTap = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (performance.now() < pinchSuppressTapRef.current) return;
      if (zoomDialOpen) {
        setZoomDialDragging(false);
        setZoomDialOpen(false);
      }
      if (cameraError || filtersOpen || stickersOpen || mode === 'SCAN') return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const nx = x / rect.width;
      const ny = y / rect.height;

      setFocusTarget({ x, y, key: Date.now(), w: rect.width, h: rect.height });
      haptic(8);
      scheduleFocusHide(3200);

      // 1. Hardware AF / AE point-of-interest when supported by browser & camera driver
      const track = streamRef.current?.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps = track.getCapabilities() as Record<string, unknown>;
          const adv: Record<string, unknown> = {};
          if ('pointsOfInterest' in caps) {
            const rawX = facing === 'user' && persisted.camera.mirrorFront ? 1 - nx : nx;
            adv.pointsOfInterest = [
              { x: Math.max(0, Math.min(1, rawX)), y: Math.max(0, Math.min(1, ny)) },
            ];
          }
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('single-shot')) {
            adv.focusMode = 'single-shot';
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
            adv.exposureMode = 'continuous';
          }
          if (Object.keys(adv).length > 0) {
            track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] }).catch(() => {});
          }
        } catch {
          // ignore unsupported hardware focus constraints
        }
      }

      // 2. Local spot luminance metering directly from the live video frame
      const video = videoRef.current;
      if (video && streamReady && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const viewRatio = rect.width / rect.height;
          const videoRatio = vw / vh;

          // Match CSS objectFit: cover + scale(zoom) crop window
          let visW = vw;
          let visH = vh;
          if (videoRatio > viewRatio) {
            visW = vh * viewRatio;
          } else {
            visH = vw / viewRatio;
          }
          const zoomedW = visW / Math.max(1, zoom);
          const zoomedH = visH / Math.max(1, zoom);
          const cropX = (vw - zoomedW) / 2;
          const cropY = (vh - zoomedH) / 2;

          const sampleNx = facing === 'user' && persisted.camera.mirrorFront ? 1 - nx : nx;
          const cx = cropX + sampleNx * zoomedW;
          const cy = cropY + ny * zoomedH;
          const patchSize = Math.max(24, Math.round(Math.min(zoomedW, zoomedH) * 0.14));
          const sx = Math.max(0, Math.min(vw - patchSize, Math.round(cx - patchSize / 2)));
          const sy = Math.max(0, Math.min(vh - patchSize, Math.round(cy - patchSize / 2)));

          if (!meterCanvasRef.current) {
            const c = document.createElement('canvas');
            c.width = 24;
            c.height = 24;
            meterCanvasRef.current = c;
          }
          const mc = meterCanvasRef.current;
          const mctx = mc.getContext('2d', { willReadFrequently: true });
          if (mctx) {
            mctx.drawImage(video, sx, sy, patchSize, patchSize, 0, 0, 24, 24);
            const data = mctx.getImageData(0, 0, 24, 24).data;
            let lumSum = 0;
            let weightSum = 0;
            for (let py = 0; py < 24; py++) {
              for (let px = 0; px < 24; px++) {
                const dx = (px - 11.5) / 12;
                const dy = (py - 11.5) / 12;
                const w = Math.max(0.2, 1 - (dx * dx + dy * dy) * 0.65);
                const idx = (py * 24 + px) * 4;
                const lum = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) / 255;
                lumSum += lum * w;
                weightSum += w;
              }
            }
            const avgLum = Math.max(0.05, Math.min(0.98, lumSum / Math.max(1, weightSum)));
            // Compute automatic spot-metering EV delta toward balanced mid-tone (0.48)
            const rawDelta = Math.log2(0.48 / avgLum) * 0.72;
            const autoEv =
              Math.abs(rawDelta) < 0.14
                ? 0
                : Math.round(Math.max(-1.6, Math.min(1.6, rawDelta)) * 10) / 10;
            setFocusMeterEv(autoEv);
            focusLastTickRef.current = Math.round(autoEv * 5);
          }
        } catch {
          // ignore transient canvas read error
        }
      }
    },
    [
      cameraError,
      filtersOpen,
      stickersOpen,
      mode,
      haptic,
      scheduleFocusHide,
      facing,
      persisted.camera.mirrorFront,
      streamReady,
      zoom,
      zoomDialOpen,
    ],
  );

  useEffect(() => {
    if (!pageActive || (!settingsOpen && !filtersOpen && !stickersOpen && !expressionManagerOpen && !activeParam)) {
      return;
    }
    return registerBackHandler(() => {
      if (expressionManagerOpen) {
        setExpressionManagerOpen(false);
        return true;
      }
      if (settingsOpen) {
        if (settingsPage === 'watermark') {
          setSettingsPage('grid');
          return true;
        }
        setSettingsOpen(false);
        return true;
      }
      if (filtersOpen) {
        setFiltersOpen(false);
        return true;
      }
      if (stickersOpen) {
        setStickersOpen(false);
        return true;
      }
      if (activeParam) {
        setActiveParam(null);
        return true;
      }
      return false;
    });
  }, [pageActive, settingsOpen, settingsPage, filtersOpen, stickersOpen, expressionManagerOpen, activeParam]);

  const playShutterFeedback = useCallback(() => {
    haptic(18);
    setFlashing(true);
    window.setTimeout(() => setFlashing(false), 140);
    if (persisted.camera.shutterSound && shutterAudioRef.current) {
      shutterAudioRef.current.currentTime = 0;
      shutterAudioRef.current.play().catch(() => {});
    }
  }, [haptic, persisted.camera.shutterSound]);

  const effectiveAspectRatio = useMemo(() => {
    if (mode === 'SCAN') return aspectRatioForViewport('4:3', viewport.w, viewport.h);
    return aspectRatioForViewport(aspect, viewport.w, viewport.h);
  }, [mode, aspect, viewport.w, viewport.h]);

  const fullFrame = mode !== 'SCAN' && aspect === 'FULL';

  // Exact `CameraCaptureBaseline.kt` + `CameraPageLayout.kt` geometry (both Portrait and Landscape!)
  const layout = useMemo(() => {
    const W = viewport.w;
    const H = viewport.h;
    const stageH = Math.max(0, H - 8);
    const dockDepth = vertical ? 164 : 140;
    const available = vertical ? W : stageH;
    const lastDockStart = Math.max(0, available - dockDepth);
    const trailing = cameraDockTrailingGap(vertical ? W : H, vertical ? H : W);
    const rawDockStart = lastDockStart - trailing + (vertical ? 8 : 4);
    const dockStart = Math.max(Math.min(72, lastDockStart), Math.min(lastDockStart, rawDockStart));
    const railEnd = Math.max(0, dockStart - 4);
    const portraitShift = vertical ? 0 : cameraLongScreenPreviewShift(W, stageH, dockStart);

    // Reference 4:3 frame bounds (anchors the Pro & Zoom bands)
    const refFrame = cameraCenteredCaptureWindow(
      W,
      stageH,
      vertical ? 4 / 3 : 3 / 4,
      vertical,
      false,
      null,
      portraitShift,
    );

    const isPro = mode === 'PRO';
    const portraitProLimit = Math.max(0, railEnd - 54 - 12);
    const endLimit = !vertical && isPro && !fullFrame ? portraitProLimit : null;

    const rawPhoto = fullFrame
      ? { left: 0, top: 0, width: W, height: H }
      : cameraCenteredCaptureWindow(W, stageH, effectiveAspectRatio, vertical, false, endLimit, portraitShift);
    const photo: RectBox = fullFrame
      ? rawPhoto
      : { ...rawPhoto, top: rawPhoto.top + 4 };

    // Pro band (`54px`) & Zoom band (`48px`) anchored cleanly to `railEnd`.
    // Cap Pro band major length on tablets/desktops so items stay compact & centered instead of stretching full height.
    const proMaxLen = vertical ? 380 : 440;
    const proH = Math.min(refFrame.height, proMaxLen);
    const proW = Math.min(refFrame.width, proMaxLen);
    const proBand: RectBox = vertical
      ? {
          left: Math.max(0, railEnd - 54),
          top: refFrame.top + 4 + (refFrame.height - proH) / 2,
          width: 54,
          height: proH,
        }
      : {
          left: refFrame.left + (refFrame.width - proW) / 2,
          top: Math.max(0, railEnd - 54) + 4,
          width: proW,
          height: 54,
        };

    const zoomEnd = isPro ? Math.max(0, (vertical ? proBand.left : proBand.top - 4) - 8) : Math.max(0, railEnd - 3);
    const zoomBand: RectBox = vertical
      ? { left: Math.max(0, zoomEnd - 48), top: refFrame.top + 4, width: 48, height: refFrame.height }
      : { left: refFrame.left, top: Math.max(0, zoomEnd - 48) + 4, width: refFrame.width, height: 48 };

    const dockPosInStage = dockStart + (vertical ? 0 : 4);
    const overlay =
      fullFrame ||
      (vertical
        ? photo.left + photo.width > dockStart + 0.5
        : photo.top + photo.height > dockPosInStage + 0.5);

    // Viewfinder picker clearance so filter/effect drawer clears the bottom/side shutter dock cleanly
    // across foldable, tablet, square, 16:9, and FULL-frame ratios (`CameraViewfinderPicker.kt`).
    // Zoom & Pro rails fade out while the picker is open, so clearing `dockPosInStage` avoids both
    // dock overlap and unnecessary dead space.
    const pickerMinPad = vertical ? 8 : 10;
    const dockOverlap = vertical
      ? photo.left + photo.width - dockPosInStage
      : photo.top + photo.height - dockPosInStage;
    const rawPickerClearance = dockOverlap > 0.5 ? dockOverlap + 12 : pickerMinPad;
    const headerReserve = fullFrame ? 56 : 0;
    const maxPickerClearance = Math.max(
      pickerMinPad,
      (vertical ? photo.width - 144 : photo.height - 148) - headerReserve,
    );
    const pickerClearance = Math.round(
      Math.max(pickerMinPad, Math.min(maxPickerClearance, rawPickerClearance)),
    );

    return {
      photo,
      proBand,
      zoomBand,
      dockDepth,
      dockPos: dockPosInStage,
      overlay,
      pickerClearance,
    };
  }, [viewport.w, viewport.h, vertical, fullFrame, effectiveAspectRatio, mode]);

  // Active filter label & Pro color adjustments
  const activeFilterDef = PHOTO_FILTERS.find((f) => f.id === filter) ?? PHOTO_FILTERS[0];
  const activeFilterLabel =
    filter === 'CUSTOM'
      ? activeCustomLutEntry?.record.title ||
        persisted.customLuts.find((l) => l.id === customLutId)?.title ||
        t('camera.filter.custom', undefined, '自定义 LUT')
      : t(activeFilterDef.i18nKey, undefined, activeFilterDef.fallbackName);

  const proBrightness = Math.max(
    0.4,
    Math.min(1.85, Math.pow(2, effectiveEv * 0.32) + (proIso > 0 ? ((proIso - 400) / 1600) * 0.18 : 0)),
  );
  const proContrast = Math.max(0.7, Math.min(1.35, 1 + proShutter * 0.18));
  const proColorAdjusted =
    Math.abs(proBrightness - 1) > 0.01 ||
    Math.abs(proContrast - 1) > 0.01 ||
    Math.abs(proWb - 5500) > 50;

  // Run real-time WebGL1 GPU shader pipeline whenever a filter, stacked effect, or Pro color adjustment is active
  const webglNeeded =
    streamReady &&
    !cameraError &&
    mode !== 'SCAN' &&
    ((filter !== 'ORIGINAL' && filterStrength > 0.001) || anyEffectActive || proColorAdjusted);
  const webglActive = webglNeeded && !webglFailed;

  const liveLookParamsRef = useRef<{
    params: CameraLookRenderParams;
    outW: number;
    outH: number;
  }>({
    params: {
      filter: 'ORIGINAL',
      filterStrength: 1,
      customLut: null,
      effects: DEFAULT_PHOTO_EFFECTS,
      mirrorX: false,
      zoom: 1,
      brightness: 1,
      contrast: 1,
      wbKelvin: 5500,
    },
    outW: 720,
    outH: 960,
  });

  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const targetGlW = Math.max(2, Math.min(1280, Math.round(layout.photo.width * dpr)));
  const targetGlH = Math.max(2, Math.min(1280, Math.round(layout.photo.height * dpr)));
  liveLookParamsRef.current = {
    params: {
      filter,
      filterStrength,
      customLut: activeCustomLut,
      effects,
      mirrorX: facing === 'user' && persisted.camera.mirrorFront,
      zoom,
      brightness: proBrightness,
      contrast: proContrast,
      wbKelvin: proWb,
    },
    outW: targetGlW,
    outH: targetGlH,
  };

  useEffect(() => {
    if (!webglActive) return;
    const canvas = webglCanvasRef.current;
    if (!canvas) return;

    let renderer = webglRendererRef.current;
    if (!renderer || renderer.isContextLost()) {
      renderer?.dispose();
      try {
        renderer = new CameraWebGlLookRenderer(canvas, false);
        webglRendererRef.current = renderer;
      } catch {
        webglRendererRef.current = null;
        setWebglFailed(true);
        return;
      }
    }

    let alive = true;
    let rafId = 0;
    let frameTick = 0;

    const tick = () => {
      if (!alive) return;
      const video = videoRef.current;
      const activeRenderer = webglRendererRef.current;
      if (!activeRenderer || activeRenderer.isContextLost()) {
        setWebglFailed(true);
        return;
      }
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        frameTick = (frameTick + 1) % 60;
        const { params, outW, outH } = liveLookParamsRef.current;
        activeRenderer.render(video, video.videoWidth, video.videoHeight, outW, outH, {
          ...params,
          // Gentle ~15fps cinema grain shimmer when grain is active
          grainSeed: Math.floor(frameTick / 4),
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [webglActive]);

  // Live KIGARFACE Web Worker tracking + 60fps overlay canvas rendering (`CameraFaceAnalysis.kt` + `CameraTrackingBoxes.kt`)
  const faceTrackingNeeded =
    pageActive &&
    streamReady &&
    !cameraError &&
    mode !== 'SCAN' &&
    (Boolean(activeExpressionEffect) || faceFocus);

  // Prewarm KIGARFACE Web Worker as soon as the user opens the sticker picker or activates tracking
  const trackerPrewarmNeeded = pageActive && mode !== 'SCAN' && (stickersOpen || faceTrackingNeeded);
  useEffect(() => {
    if (!trackerPrewarmNeeded) return;
    let alive = true;
    if (!trackerClientRef.current) {
      trackerClientRef.current = new KigFaceWorkerClient();
    }
    const client = trackerClientRef.current;
    if (!client.isReady && !client.hasFailed) {
      setTrackerState('loading');
      client
        .ensureReady()
        .then(() => {
          if (alive) setTrackerState('ready');
        })
        .catch(() => {
          if (alive) setTrackerState('error');
        });
    } else if (client.isReady) {
      setTrackerState('ready');
    } else if (client.hasFailed) {
      setTrackerState('error');
    }
    return () => {
      alive = false;
    };
  }, [trackerPrewarmNeeded]);

  useEffect(() => {
    const clearOverlay = () => {
      const c = expressionCanvasRef.current;
      const ctx = c?.getContext('2d');
      if (c && ctx) ctx.clearRect(0, 0, c.width, c.height);
    };

    if (!faceTrackingNeeded) {
      latestFacesRef.current = { faces: [], width: 0, height: 0, arrivedAt: 0 };
      trackerFilterRef.current.reset();
      clearOverlay();
      return;
    }

    let alive = true;
    let rafId = 0;

    if (!trackerClientRef.current) {
      trackerClientRef.current = new KigFaceWorkerClient();
    }
    const client = trackerClientRef.current;

    const drawOverlayFrame = () => {
      const overlay = expressionCanvasRef.current;
      if (!overlay) return;
      const boxW = Math.max(1, Math.round(overlay.clientWidth));
      const boxH = Math.max(1, Math.round(overlay.clientHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(boxW * dpr);
      const targetH = Math.round(boxH * dpr);
      if (overlay.width !== targetW || overlay.height !== targetH) {
        overlay.width = targetW;
        overlay.height = targetH;
      }
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, boxW, boxH);

      const latest = latestFacesRef.current;
      const now = performance.now();
      if (latest.faces.length === 0 || latest.width <= 0 || latest.height <= 0 || now - latest.arrivedAt > 420) {
        return;
      }

      const coverScale = Math.max(boxW / latest.width, boxH / latest.height);
      const ox = (boxW - latest.width * coverScale) * 0.5;
      const oy = (boxH - latest.height * coverScale) * 0.5;

      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(coverScale, coverScale);

      const comp = compiledExpressionRef.current;
      if (comp) {
        drawCompiledExpression(ctx, comp, latest.faces, Math.max(latest.width, latest.height));
      }

      // Sleek M3E face-focus tracking corners when faceFocus is active (`CameraTrackingBoxes.kt`)
      if (faceFocus) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = Math.max(1.5, 2 / coverScale);
        ctx.lineCap = 'round';
        for (const f of latest.faces) {
          const fw = f.right - f.left;
          const fh = f.bottom - f.top;
          if (fw <= 4 || fh <= 4 || f.opacity <= 0.05) continue;
          const arm = Math.max(8, Math.min(fw, fh) * 0.18);
          ctx.save();
          ctx.globalAlpha = f.opacity * 0.9;
          ctx.beginPath();
          ctx.moveTo(f.left, f.top + arm);
          ctx.lineTo(f.left, f.top);
          ctx.lineTo(f.left + arm, f.top);
          ctx.moveTo(f.right - arm, f.top);
          ctx.lineTo(f.right, f.top);
          ctx.lineTo(f.right, f.top + arm);
          ctx.moveTo(f.right, f.bottom - arm);
          ctx.lineTo(f.right, f.bottom);
          ctx.lineTo(f.right - arm, f.bottom);
          ctx.moveTo(f.left + arm, f.bottom);
          ctx.lineTo(f.left, f.bottom);
          ctx.lineTo(f.left, f.bottom - arm);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    };

    const tick = () => {
      if (!alive) return;
      const video = videoRef.current;
      if (
        client.isReady &&
        !client.isBusy &&
        video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(vw, vh));
        const sw = Math.max(32, Math.round(vw * scale));
        const sh = Math.max(32, Math.round(vh * scale));
        if (!trackerSampleCanvasRef.current) {
          trackerSampleCanvasRef.current = document.createElement('canvas');
        }
        const sc = trackerSampleCanvasRef.current;
        if (sc.width !== sw || sc.height !== sh) {
          sc.width = sw;
          sc.height = sh;
        }
        const sctx = sc.getContext('2d', { willReadFrequently: true });
        if (sctx) {
          sctx.drawImage(video, 0, 0, sw, sh);
          const imgData = sctx.getImageData(0, 0, sw, sh);
          const comp = compiledExpressionRef.current;
          const sampleSurface = Boolean(comp?.samplesSurface);
          const reqNow = performance.now();
          const pending = client.analyze(imgData.data, sw, sh, reqNow, sampleSurface, false);
          if (pending) {
            pending.then((res) => {
              if (!alive) return;
              const arrived = performance.now();
              const smoothed = trackerFilterRef.current.update(res.faces, arrived);
              latestFacesRef.current = {
                faces: smoothed,
                width: res.width || sw,
                height: res.height || sh,
                arrivedAt: arrived,
              };
            });
          }
        }
      }
      drawOverlayFrame();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      clearOverlay();
    };
  }, [faceTrackingNeeded, faceFocus]);

  useEffect(() => {
    return () => {
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      trackerClientRef.current?.dispose();
      trackerClientRef.current = null;
    };
  }, []);

  // Combined CSS fallback filter (only used when WebGL is unavailable; always disabled in SCAN mode)
  const combinedCssFilter = useMemo(() => {
    if (mode === 'SCAN' || webglActive) return 'none';
    const parts: string[] = [];
    if (filter !== 'ORIGINAL' && filterStrength > 0 && activeFilterDef.cssPreview !== 'none') {
      parts.push(activeFilterDef.cssPreview);
    }
    if (Math.abs(proBrightness - 1) > 0.01) parts.push(`brightness(${proBrightness.toFixed(2)})`);
    const contrast = proContrast + (effects.bloom > 0 ? -0.06 * effects.bloom : 0);
    if (Math.abs(contrast - 1) > 0.01) parts.push(`contrast(${Math.max(0.7, Math.min(1.35, contrast)).toFixed(2)})`);
    if (proWb > 5600) {
      const warm = ((proWb - 5500) / 2000) * 0.35;
      parts.push(`sepia(${warm.toFixed(2)})`);
    } else if (proWb < 5400) {
      const cool = ((5500 - proWb) / 2700) * 18;
      parts.push(`hue-rotate(${(-cool).toFixed(1)}deg)`);
    }
    if (effects.bloom > 0) {
      parts.push(`saturate(${(1 + effects.bloom * 0.18).toFixed(2)})`);
    }
    return parts.length > 0 ? parts.join(' ') : 'none';
  }, [mode, webglActive, filter, filterStrength, activeFilterDef.cssPreview, proBrightness, proContrast, proWb, effects.bloom]);

  const capturePhotoNow = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !streamReady || video.videoWidth === 0) return;
    playShutterFeedback();

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const targetRatio = effectiveAspectRatio;

    const zoomedW = vw / zoom;
    const zoomedH = vh / zoom;
    let sw = zoomedW;
    let sh = zoomedH;
    if (zoomedW / zoomedH > targetRatio) {
      sw = zoomedH * targetRatio;
    } else {
      sh = zoomedW / targetRatio;
    }
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;

    const outW = Math.max(1, Math.round(sw));
    const outH = Math.max(1, Math.round(sh));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const mirrorX = facing === 'user' && persisted.camera.mirrorFront;
    const renderedByWebGl = renderSourceWithWebGlLookToContext(video, vw, vh, ctx, outW, outH, {
      filter,
      filterStrength,
      customLut: activeCustomLut,
      effects,
      mirrorX,
      zoom,
      brightness: proBrightness,
      contrast: proContrast,
      wbKelvin: proWb,
      grainSeed: 0,
    });

    if (!renderedByWebGl) {
      ctx.save();
      if (mirrorX) {
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
      }
      if (Math.abs(proBrightness - 1) > 0.01) {
        ctx.filter = `brightness(${proBrightness.toFixed(2)})`;
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
      ctx.restore();

      // Exact native pipeline order: stackable effects FIRST -> ColorMatrix / 3D LUT SECOND
      if (hasActivePhotoEffects(effects)) {
        applyPhotoEffectsStackToCanvas(ctx, outW, outH, effects);
      }
      if (filter !== 'ORIGINAL' && filterStrength > 0) {
        applyColorMatrixToCanvas(ctx, outW, outH, filter, filterStrength, activeCustomLut);
      }
    }

    // Bake active tracked face expression sticker onto the captured photo (`CameraExpressionDraw.kt`)
    const comp = compiledExpressionRef.current;
    const latest = latestFacesRef.current;
    if (
      comp &&
      latest.faces.length > 0 &&
      latest.width > 0 &&
      latest.height > 0 &&
      performance.now() - latest.arrivedAt <= 520
    ) {
      ctx.save();
      if (mirrorX) {
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
      }
      ctx.scale(outW / sw, outH / sh);
      ctx.translate(-sx, -sy);
      ctx.scale(vw / latest.width, vh / latest.height);
      drawCompiledExpression(ctx, comp, latest.faces, Math.max(latest.width, latest.height));
      ctx.restore();
    }

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.93));
    if (!blob) return;

    const createdAt = Date.now();
    const media = await saveMediaBlob(blob, 'IMAGE', `photo-${createdAt}.jpg`);
    const photo: AlbumPhoto = {
      id: `alb_${createdAt}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'IMAGE',
      mediaId: media.id,
      createdAt,
      caption: '',
      polaroidFormat: null,
      polaroidFrame: 'classic',
      filter: 'ORIGINAL',
      filterStrength: 1,
      customLutId: null,
      effects: { ...DEFAULT_PHOTO_EFFECTS },
      watermark,
      stickers: [],
    };
    updatePersisted((prev) => ({ ...prev, albumPhotos: [photo, ...prev.albumPhotos] }));

    if (persisted.camera.autoSaveToDevice) {
      const exportBlob = await renderFinalCaptureBlob(canvas, {
        watermark,
        polaroidFormat: null,
        createdAt,
      });
      if (exportBlob) {
        const d = new Date(createdAt);
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
        triggerLocalFileDownload(exportBlob, `KIGTTS_${stamp}.jpg`);
      }
      showToast(t('camera.photo_saved_exported', undefined, '照片已保存并导出到本地'));
    } else {
      showToast(t('camera.photo_saved_to_album', undefined, '照片已存入相册'));
    }
  }, [
    streamReady,
    playShutterFeedback,
    effectiveAspectRatio,
    zoom,
    facing,
    persisted.camera.mirrorFront,
    persisted.camera.autoSaveToDevice,
    proBrightness,
    proContrast,
    proWb,
    filter,
    filterStrength,
    activeCustomLut,
    effects,
    watermark,
    updatePersisted,
    showToast,
    t,
  ]);

  const toggleVideoRecord = useCallback(() => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (!streamRef.current || typeof MediaRecorder === 'undefined') {
      showToast(t('camera.video_browser_unsupported', undefined, '当前浏览器不支持录像'));
      return;
    }
    chunksRef.current = [];
    try {
      let recordStream: MediaStream = streamRef.current;
      const glCanvas = webglCanvasRef.current;
      if (webglActive && glCanvas && typeof glCanvas.captureStream === 'function') {
        const videoTracks = glCanvas.captureStream(30).getVideoTracks();
        const audioTracks = streamRef.current.getAudioTracks();
        if (videoTracks.length > 0) {
          recordStream = new MediaStream([...videoTracks, ...audioTracks]);
        }
      }
      const rec = new MediaRecorder(recordStream);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'video/webm' });
        const media = await saveMediaBlob(blob, 'VIDEO', `video-${Date.now()}.webm`);
        const entry: AlbumPhoto = {
          id: `alb_${Date.now()}`,
          kind: 'VIDEO',
          mediaId: media.id,
          createdAt: Date.now(),
          caption: '',
          polaroidFormat: null,
          polaroidFrame: 'classic',
          filter: 'ORIGINAL',
          filterStrength: 1,
          watermark: 'NONE',
          stickers: [],
        };
        updatePersisted((prev) => ({ ...prev, albumPhotos: [entry, ...prev.albumPhotos] }));
        showToast(t('camera.video_saved', undefined, '录像已保存'));
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      haptic(20);
    } catch {
      showToast(t('camera.video_start_failed', undefined, '录像暂时无法开始'));
    }
  }, [recording, webglActive, showToast, updatePersisted, haptic, t]);

  const cancelCountdown = useCallback(() => {
    if (countdownTimerId !== null) {
      clearInterval(countdownTimerId);
      setCountdownTimerId(null);
    }
    setCountdown(null);
  }, [countdownTimerId]);

  const triggerShutter = useCallback(() => {
    if (mode === 'SCAN') return;
    if (mode === 'VIDEO') {
      toggleVideoRecord();
      return;
    }
    if (countdown !== null) {
      cancelCountdown();
      return;
    }
    if (timerSec > 0) {
      let left: number = timerSec;
      setFiltersOpen(false);
      setStickersOpen(false);
      setCountdown(left);
      const iv = window.setInterval(() => {
        left -= 1;
        if (left <= 0) {
          clearInterval(iv);
          setCountdownTimerId(null);
          setCountdown(null);
          capturePhotoNow();
        } else {
          setCountdown(left);
        }
      }, 1000);
      setCountdownTimerId(iv);
      return;
    }
    capturePhotoNow();
  }, [mode, toggleVideoRecord, countdown, cancelCountdown, timerSec, capturePhotoNow]);

  useEffect(() => {
    if (!pageActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !settingsOpen) {
        e.preventDefault();
        triggerShutter();
      } else if (e.key === 'Escape') {
        if (expressionManagerOpen) setExpressionManagerOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (filtersOpen) setFiltersOpen(false);
        else if (stickersOpen) setStickersOpen(false);
        else if (activeParam) setActiveParam(null);
        else navigateBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageActive, triggerShutter, expressionManagerOpen, settingsOpen, filtersOpen, stickersOpen, activeParam, navigateBack]);

  const handleImportPhoto = async (file: File) => {
    const rec = await saveMediaBlob(file, 'IMAGE', file.name);
    const photo: AlbumPhoto = {
      id: `alb_${Date.now()}`,
      kind: 'IMAGE',
      mediaId: rec.id,
      createdAt: Date.now(),
      caption: '',
      polaroidFormat: null,
      polaroidFrame: 'classic',
      filter,
      filterStrength,
      customLutId,
      effects: { ...effects },
      watermark,
      stickers: [],
    };
    updatePersisted((prev) => ({ ...prev, albumPhotos: [photo, ...prev.albumPhotos] }));
    navigate({ name: 'album', initialPhotoId: photo.id });
  };

  const handleScanImage = async (file: File) => {
    try {
      const { profile } = await importAnyProfileFile(file);
      updatePersisted((p) => ({
        ...p,
        favorites: [profile, ...p.favorites.filter((x) => x.id !== profile.id)],
      }));
      const importedName = profile.nickname || t('camera.untitled', undefined, '未命名');
      showToast(t('camera.card_imported', { name: importedName }, `已导入名片「${importedName}」到收藏夹`));
      return;
    } catch {
      // fallback to QR detection
    }
    try {
      const BD = (
        window as unknown as {
          BarcodeDetector?: new (opts?: { formats?: string[] }) => {
            detect: (src: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
          };
        }
      ).BarcodeDetector;
      if (BD) {
        const bmp = await createImageBitmap(file);
        const codes = await new BD({ formats: ['qr_code'] }).detect(bmp);
        bmp.close();
        if (codes[0]?.rawValue) {
          setScanResult(codes[0].rawValue);
          return;
        }
      }
      showToast(t('camera.scan_empty', undefined, '未识别到二维码或名片'));
    } catch {
      showToast(t('camera.image_unreadable', undefined, '无法读取这张图片'));
    }
  };

  const cycleAspectOrFormat = () => {
    const idx = NATIVE_ASPECTS.findIndex((a) => a.id === aspect);
    const next = NATIVE_ASPECTS[(idx + 1) % NATIVE_ASPECTS.length];
    setAspect(next.id);
    updatePersisted((p) => ({ ...p, camera: { ...p.camera, aspect: next.id } }));
    const nextLabel = next.labelKey ? t(next.labelKey, undefined, next.label) : next.label;
    showToast(t('camera.aspect_toast', { label: nextLabel }, `画幅 ${nextLabel}`));
  };

  // Dragging off the main shutter spawns temporary floating shutter (`CameraFloatingShutter.kt`)
  const beginShutterPointer = (e: React.PointerEvent) => {
    if (mode === 'VIDEO' || mode === 'SCAN' || countdown !== null) return;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragged = false;

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!dragged && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 16) {
        dragged = true;
        haptic(12);
      }
      if (dragged) {
        const x = Math.max(30, Math.min(viewport.w - 30, ev.clientX));
        const y = Math.max(30, Math.min(viewport.h - 30, ev.clientY));
        setFloatShutter({ x, y });
        setFloatWake((w) => w + 1);
      }
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const beginFloatShutterPointer = (e: React.PointerEvent) => {
    e.stopPropagation();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = floatShutter ?? { x: startX, y: startY };
    let moved = false;
    setFloatWake((w) => w + 1);

    const isOverDock = (x: number, y: number) => {
      const dockEl = mainShutterRef.current;
      if (!dockEl) return false;
      const r = dockEl.getBoundingClientRect();
      return x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12;
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 8) moved = true;
      if (moved) {
        const nx = Math.max(30, Math.min(viewport.w - 30, orig.x + dx));
        const ny = Math.max(30, Math.min(viewport.h - 30, orig.y + dy));
        setFloatShutter({ x: nx, y: ny });
        setFloatHoverDock(isOverDock(nx, ny));
        setFloatWake((w) => w + 1);
      }
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (moved) {
        if (isOverDock(ev.clientX, ev.clientY)) {
          setFloatShutter(null);
        }
        setFloatHoverDock(false);
      } else {
        triggerShutter();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const applyZoomWithHaptics = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(CAMERA_ZOOM_MIN, Math.min(CAMERA_ZOOM_MAX, nextZoom));
      const pos = cameraZoomPosition(clamped, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);
      const tickBucket = Math.round(pos * 30);
      const nearStop = ZOOM_STOPS.find((s) => Math.abs(clamped - s) <= 0.04) ?? null;
      if (nearStop !== null && nearStop !== zoomLastStopRef.current) {
        zoomLastStopRef.current = nearStop;
        zoomLastTickRef.current = tickBucket;
        haptic(10);
      } else {
        if (nearStop === null) zoomLastStopRef.current = null;
        if (tickBucket !== zoomLastTickRef.current) {
          zoomLastTickRef.current = tickBucket;
          haptic(5);
        }
      }
      setZoom(clamped);
    },
    [haptic],
  );

  // Rotary Zoom Dial drag (`CameraZoomControls.kt:63-76`):
  // Dragging horizontally (portrait, -deltaX) or vertically (landscape, +deltaY) over 260px travel,
  // or holding the zoom pill for 240ms, opens the live rotary zoom dial and spins smoothly 1:1.
  const beginZoomDrag = (e: React.PointerEvent, fromDial = false) => {
    if (!zoomDialEnabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const startPos = cameraZoomPosition(zoomRef.current, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);
    zoomLastTickRef.current = Math.round(startPos * 30);
    zoomLastStopRef.current = ZOOM_STOPS.find((s) => Math.abs(zoomRef.current - s) <= 0.04) ?? null;
    const travel = 260;
    let dragged = fromDial;
    let holdTimer: number | null = null;

    if (fromDial) {
      setZoomDialDragging(true);
      setZoomDialOpen(true);
    } else {
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        if (!dragged) {
          dragged = true;
          zoomSuppressClickRef.current = performance.now() + 260;
          setZoomDialDragging(true);
          setZoomDialOpen(true);
          haptic(10);
        }
      }, 240);
    }

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const distance = vertical ? ev.clientY - startY : -(ev.clientX - startX);
      if (!dragged && Math.abs(distance) > 6) {
        dragged = true;
        if (holdTimer !== null) {
          window.clearTimeout(holdTimer);
          holdTimer = null;
        }
        zoomSuppressClickRef.current = performance.now() + 260;
        setZoomDialDragging(true);
        setZoomDialOpen(true);
        haptic(8);
      }
      if (dragged) {
        const nextPos = Math.max(0, Math.min(1, startPos + distance / travel));
        applyZoomWithHaptics(cameraZoomFromPosition(nextPos, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX));
      }
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (dragged) {
        zoomSuppressClickRef.current = performance.now() + 260;
        setZoomDialDragging(false);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const handleZoomWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!zoomDialEnabled) return;
      e.preventDefault();
      e.stopPropagation();
      const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? -e.deltaY : -e.deltaX;
      if (rawDelta === 0) return;
      const curPos = cameraZoomPosition(zoomRef.current, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);
      const nextPos = Math.max(0, Math.min(1, curPos + (rawDelta / 600)));
      setZoomDialOpen(true);
      setZoomDialDragging(false);
      applyZoomWithHaptics(cameraZoomFromPosition(nextPos, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX));
    },
    [zoomDialEnabled, applyZoomWithHaptics],
  );

  // Two-finger pinch-to-zoom on viewfinder (`CameraPaperPreview.kt:54-62`) synced with the rotary zoom dial
  const handleViewfinderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'touch') return;
      const map = pinchPointersRef.current;
      map.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (map.size === 2 && zoomDialEnabled && !cameraError) {
        const pts = Array.from(map.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (dist > 8) {
          pinchStartRef.current = { dist, zoom: zoomRef.current };
          pinchSuppressTapRef.current = performance.now() + 450;
          setFocusTarget(null);
          setZoomDialDragging(true);
          setZoomDialOpen(true);
          haptic(8);
        }
      }
    },
    [zoomDialEnabled, cameraError, haptic],
  );

  const handleViewfinderPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'touch') return;
      const map = pinchPointersRef.current;
      if (!map.has(e.pointerId)) return;
      map.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const start = pinchStartRef.current;
      if (start && map.size >= 2) {
        const pts = Array.from(map.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (dist > 4) {
          pinchSuppressTapRef.current = performance.now() + 450;
          applyZoomWithHaptics(start.zoom * (dist / start.dist));
        }
      }
    },
    [applyZoomWithHaptics],
  );

  const handleViewfinderPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    const map = pinchPointersRef.current;
    map.delete(e.pointerId);
    if (pinchStartRef.current && map.size < 2) {
      pinchStartRef.current = null;
      pinchSuppressTapRef.current = performance.now() + 340;
      setZoomDialDragging(false);
    }
  }, []);

  const activeModeIdx = Math.max(0, CAMERA_MODES.findIndex((m) => m.id === mode));
  const reversedModes = useMemo(() => [...CAMERA_MODES].reverse(), []);
  const reversedActiveIdx = CAMERA_MODES.length - 1 - activeModeIdx;

  // Unified touch & mouse drag-to-switch handlers for CameraModeStrip (portrait horizontal + landscape vertical)
  const handleModeStripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (recording) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setModeStripExpanded(true);
    setModeStripWake((w) => w + 1);
    const pitch = vertical ? 92 : 84;
    const baseIdx = vertical ? reversedActiveIdx : activeModeIdx;
    const pos = vertical ? e.clientY : e.clientX;
    modeDragRef.current = {
      pointerId: e.pointerId,
      startPos: pos,
      lastPos: pos,
      lastTime: performance.now(),
      velocity: 0,
      baseIdx,
      pitch,
      vertical,
      locked: false,
      lastTickIdx: baseIdx,
    };
  };

  const handleModeStripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = modeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const pos = drag.vertical ? e.clientY : e.clientX;
    const rawDelta = pos - drag.startPos;

    if (!drag.locked) {
      if (Math.abs(rawDelta) < 6) return;
      drag.locked = true;
      setModeStripDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer already released
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocity = drag.velocity * 0.45 + ((pos - drag.lastPos) / dt) * 0.55;
    drag.lastPos = pos;
    drag.lastTime = now;

    const maxIdx = CAMERA_MODES.length - 1;
    const maxPositiveDelta = drag.baseIdx * drag.pitch;
    const minNegativeDelta = -(maxIdx - drag.baseIdx) * drag.pitch;
    // Elastic rubber-band overscroll past SCAN / PHOTO ends
    let clampedDelta = rawDelta;
    if (rawDelta > maxPositiveDelta) {
      clampedDelta = maxPositiveDelta + (rawDelta - maxPositiveDelta) * 0.28;
    } else if (rawDelta < minNegativeDelta) {
      clampedDelta = minNegativeDelta + (rawDelta - minNegativeDelta) * 0.28;
    }

    const floatIdx = drag.baseIdx - clampedDelta / drag.pitch;
    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(floatIdx)));
    if (nearestIdx !== drag.lastTickIdx) {
      drag.lastTickIdx = nearestIdx;
      haptic(6);
    }
    setModeDragOffset(clampedDelta);
    setModePreviewIdx(nearestIdx);
  };

  const finishModeStripDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = modeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    modeDragRef.current = null;
    if (!drag.locked) {
      setModeStripWake((w) => w + 1);
      return;
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const pos = drag.vertical ? e.clientY : e.clientX;
    const rawDelta = pos - drag.startPos;
    const maxIdx = CAMERA_MODES.length - 1;
    let targetIdx = drag.baseIdx;
    if (!cancelled) {
      const draggedFloat = drag.baseIdx - rawDelta / drag.pitch;
      const flingBoost = Math.max(-0.9, Math.min(0.9, (-drag.velocity * 150) / drag.pitch));
      targetIdx = Math.max(0, Math.min(maxIdx, Math.round(draggedFloat + flingBoost)));
    }
    const modeList = drag.vertical ? reversedModes : CAMERA_MODES;
    const targetMode = modeList[targetIdx]?.id;
    if (targetMode && targetMode !== mode) {
      setMode(targetMode);
      haptic(8);
    }

    modeSuppressClickRef.current = performance.now() + 260;
    setModeDragOffset(0);
    setModePreviewIdx(null);
    setModeStripDragging(false);
    setModeStripWake((w) => w + 1);
  };

  const handleModeStripWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (recording) return;
    const primaryDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(primaryDelta) < 8) return;
    const now = performance.now();
    if (now < modeWheelCoolRef.current) return;
    modeWheelCoolRef.current = now + 180;
    const step = primaryDelta > 0 ? 1 : -1;
    const nextIdx = Math.max(0, Math.min(CAMERA_MODES.length - 1, activeModeIdx + step));
    if (nextIdx !== activeModeIdx) {
      setMode(CAMERA_MODES[nextIdx].id);
      haptic(6);
    }
    setModeStripExpanded(true);
    setModeStripWake((w) => w + 1);
  };

  const closestZoomStop = ZOOM_STOPS.reduce((best, s) =>
    Math.abs(Math.log(zoom / s)) < Math.abs(Math.log(zoom / best)) ? s : best,
  );
  const aspectIconName = 'aspect_ratio';

  const toolsOpen = settingsOpen || filtersOpen || stickersOpen || expressionManagerOpen || activeParam !== null;

  const pickerClearanceStyle = useMemo<React.CSSProperties>(
    () =>
      vertical
        ? {
            width: fullFrame
              ? `calc(${136 + layout.pickerClearance}px + var(--kigtts-safe-right))`
              : 136 + layout.pickerClearance,
            paddingRight: fullFrame
              ? `calc(${layout.pickerClearance}px + var(--kigtts-safe-right))`
              : layout.pickerClearance,
          }
        : {
            paddingBottom: fullFrame
              ? `calc(${layout.pickerClearance}px + var(--kigtts-safe-bottom))`
              : layout.pickerClearance,
          },
    [vertical, fullFrame, layout.pickerClearance],
  );

  // Camera Settings Panel 3-column tiles (`CameraSettingsPanel.kt`)
  const activeAspectDef = NATIVE_ASPECTS.find((a) => a.id === aspect);
  const activeAspectLabel = activeAspectDef
    ? activeAspectDef.labelKey
      ? t(activeAspectDef.labelKey, undefined, activeAspectDef.label)
      : activeAspectDef.label
    : '4:3';
  const activeGridDef = GRID_OPTIONS.find((g) => g.id === gridMode);
  const activeGridLabel = activeGridDef
    ? t(activeGridDef.labelKey, undefined, activeGridDef.fallbackLabel)
    : t('option.off', undefined, '关闭');
  const onLabel = t('option.on', undefined, '开启');
  const offLabel = t('option.off', undefined, '关闭');
  const autoLabel = t('option.auto', undefined, '自动');

  const settingTiles: {
    id: string;
    title: string;
    value: string;
    icon: string;
    onClick: () => void;
  }[] = [
    {
      id: 'aspect',
      title: t('camera.aspect', undefined, '画幅'),
      value: activeAspectLabel,
      icon: 'aspect_ratio',
      onClick: cycleAspectOrFormat,
    },
    {
      id: 'timer',
      title: t('camera.timer', undefined, '倒计时'),
      value:
        timerSec === 0
          ? offLabel
          : t('camera.timer_seconds', { seconds: timerSec }, `${timerSec} 秒`),
      icon: 'timer',
      onClick: () => {
        const next = TIMER_OPTIONS[(TIMER_OPTIONS.indexOf(timerSec) + 1) % TIMER_OPTIONS.length];
        setTimerSec(next);
        updatePersisted((p) => ({ ...p, camera: { ...p.camera, timerSeconds: next } }));
      },
    },
    {
      id: 'grid',
      title: t('camera.grid', undefined, '辅助线'),
      value: activeGridLabel,
      icon: 'grid_3x3',
      onClick: () => {
        const idx = GRID_OPTIONS.findIndex((g) => g.id === gridMode);
        const next = GRID_OPTIONS[(idx + 1) % GRID_OPTIONS.length].id;
        setGridMode(next);
        updatePersisted((p) => ({ ...p, camera: { ...p.camera, showGrid: next !== 'OFF' } }));
      },
    },
    {
      id: 'level',
      title: t('camera.level', undefined, '水平仪'),
      value: showLevel ? onLabel : offLabel,
      icon: 'straighten',
      onClick: () => setShowLevel((v) => !v),
    },
    ...(mode !== 'SCAN'
      ? [
          {
            id: 'filters',
            title: t('camera.filters', undefined, '滤镜'),
            value:
              activeEffectCount > 0
                ? t(
                    'camera.filter_and_effects',
                    { filter: activeFilterLabel, count: activeEffectCount },
                    `${activeFilterLabel} · ${activeEffectCount}特效`,
                  )
                : activeFilterLabel,
            icon: 'photo_filter',
            onClick: () => {
              setSettingsOpen(false);
              setActiveParam(null);
              setStickersOpen(false);
              setFiltersOpen(true);
            },
          },
          {
            id: 'stickers',
            title: t('expression.title', undefined, '面部贴纸'),
            value: activeExpressionEffect?.name || offLabel,
            icon: 'face',
            onClick: () => {
              setSettingsOpen(false);
              setActiveParam(null);
              setFiltersOpen(false);
              setStickersOpen(true);
            },
          },
          {
            id: 'face-focus',
            title: t('expression.focus', undefined, '面部追踪'),
            value: faceFocus ? onLabel : offLabel,
            icon: 'center_focus_strong',
            onClick: () => {
              const next = !faceFocus;
              setFaceFocus(next);
              updatePersisted((p) => ({ ...p, camera: { ...p.camera, faceFocus: next } }));
              haptic(8);
            },
          },
        ]
      : []),
    {
      id: 'shutter-sound',
      title: t('camera.shutter_sound', undefined, '快门声音'),
      value: persisted.camera.shutterSound ? onLabel : offLabel,
      icon: 'volume_up',
      onClick: () =>
        updatePersisted((p) => ({
          ...p,
          camera: { ...p.camera, shutterSound: !p.camera.shutterSound },
        })),
    },
    {
      id: 'mirror',
      title: t('camera.mirror_front', undefined, '前置镜像'),
      value: persisted.camera.mirrorFront ? onLabel : offLabel,
      icon: 'flip',
      onClick: () =>
        updatePersisted((p) => ({
          ...p,
          camera: { ...p.camera, mirrorFront: !p.camera.mirrorFront },
        })),
    },
    {
      id: 'watermark',
      title: t('camera.frame_watermark', undefined, '边框水印'),
      value: watermarkStyleLabel(watermark, t),
      icon: 'filter_frames',
      onClick: () => {
        haptic(8);
        setSettingsPage('watermark');
      },
    },
    {
      id: 'auto-save',
      title: t('camera.auto_save_short', undefined, '自动保存'),
      value: persisted.camera.autoSaveToDevice ? onLabel : offLabel,
      icon: 'download',
      onClick: () => {
        haptic(8);
        updatePersisted((p) => ({
          ...p,
          camera: {
            ...p.camera,
            autoSaveToDevice: !p.camera.autoSaveToDevice,
            autoSaveToDeviceCustomized: true,
          },
        }));
      },
    },
    {
      id: 'import',
      title: t('camera.import_photo', undefined, '导入照片'),
      value: t('camera.import_photo_local', undefined, '从本地相册导入'),
      icon: 'add_photo_alternate',
      onClick: () => {
        setSettingsOpen(false);
        importPhotoInputRef.current?.click();
      },
    },
  ];

  const modeInkActive = layout.overlay ? '#81D4D6' : 'var(--md-sys-color-primary)';
  const modeInkIdle = layout.overlay ? 'rgba(255,255,255,0.84)' : 'var(--md-sys-color-on-surface-variant)';

  const proItems: { key: ProKey; short: string; val: string }[] = [
    { key: 'EV', short: 'EV', val: formatEv(ev) },
    {
      key: 'SHUTTER',
      short: 'S',
      val: proShutter === 0 ? autoLabel : `${proShutter > 0 ? '+' : ''}${Math.round(proShutter * 100)}`,
    },
    { key: 'ISO', short: 'ISO', val: proIso === 0 ? autoLabel : `${proIso}` },
    { key: 'WB', short: 'WB', val: Math.abs(proWb - 5500) <= 50 ? autoLabel : `${proWb}K` },
    { key: 'FOCUS', short: 'F', val: proManualFocus ? 'MF' : 'AF' },
  ];

  const resetAllPro = () => {
    setEv(0);
    setProShutter(0);
    setProIso(0);
    setProWb(5500);
    setProManualFocus(false);
    setActiveParam(null);
  };

  return (
    <div
      className="cam-root"
      data-testid="polaroid-camera"
      style={{
        paddingTop: 'var(--kigtts-safe-top)',
        paddingBottom: 'var(--kigtts-safe-bottom)',
        paddingLeft: 'var(--kigtts-safe-left)',
        paddingRight: 'var(--kigtts-safe-right)',
      }}
    >
      {/* Hidden file inputs */}
      <input
        ref={importPhotoInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImportPhoto(f);
        }}
      />
      <input
        ref={importLutInputRef}
        type="file"
        accept=".cube,.txt,text/plain"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImportCubeLut(f);
        }}
      />
      <input
        ref={scanImageInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.mhtml,.mht,image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleScanImage(f);
        }}
      />

      {/* Safe-area camera stage so all absolute controls clear Dynamic Island / Notch / Home Indicator */}
      <div ref={stageRef} className="cam-stage" style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* 1. Rounded Viewfinder Window (`CameraPaperPreview.kt`) */}
      <div
        data-testid="camera-photo-window"
        data-allow-multitouch="true"
        onClick={handleViewfinderFocusTap}
        onPointerDown={handleViewfinderPointerDown}
        onPointerMove={handleViewfinderPointerMove}
        onPointerUp={handleViewfinderPointerUp}
        onPointerCancel={handleViewfinderPointerUp}
        style={{
          position: 'absolute',
          left: fullFrame ? 'calc(-1 * var(--kigtts-safe-left))' : Math.round(layout.photo.left),
          top: fullFrame ? 'calc(-1 * var(--kigtts-safe-top))' : Math.round(layout.photo.top),
          width: fullFrame
            ? 'calc(100% + var(--kigtts-safe-left) + var(--kigtts-safe-right))'
            : Math.round(layout.photo.width),
          height: fullFrame
            ? 'calc(100% + var(--kigtts-safe-top) + var(--kigtts-safe-bottom))'
            : Math.round(layout.photo.height),
          borderRadius: fullFrame ? 0 : 'var(--kigtts-corner)',
          background: '#000000',
          overflow: 'hidden',
          transition:
            'left 220ms cubic-bezier(0.4, 0, 0.2, 1), top 220ms cubic-bezier(0.4, 0, 0.2, 1), width 220ms cubic-bezier(0.4, 0, 0.2, 1), height 220ms cubic-bezier(0.4, 0, 0.2, 1), border-radius 220ms ease',
        }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: `${facing === 'user' && persisted.camera.mirrorFront ? 'scaleX(-1) ' : ''}scale(${zoom})`,
            transformOrigin: 'center center',
            filter: combinedCssFilter,
            display: cameraError ? 'none' : 'block',
            transition: zoomDialDragging || instantMotion ? 'none' : 'transform 140ms ease-out',
          }}
        />

        {/* Real-time WebGL1 GPU Look Preview (exact ColorMatrix + 3D CubeLUT + stackable Aberration/Bloom/Vignette/Grain) */}
        <canvas
          ref={webglCanvasRef}
          data-testid="camera-webgl-preview"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            display: webglActive ? 'block' : 'none',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        {/* Real-time KIGARFACE Expression Sticker & Face-Focus Tracking Overlay (`CameraExpressionDraw.kt`) */}
        <canvas
          ref={expressionCanvasRef}
          data-testid="camera-expression-overlay"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            display: faceTrackingNeeded ? 'block' : 'none',
            pointerEvents: 'none',
            transform: `${facing === 'user' && persisted.camera.mirrorFront ? 'scaleX(-1) ' : ''}scale(${zoom})`,
            transformOrigin: 'center center',
            transition: zoomDialDragging || instantMotion ? 'none' : 'transform 140ms ease-out',
            zIndex: 2,
          }}
        />

        {/* Stacked CSS fallback overlays (only shown when WebGL live preview is not active; always off in SCAN mode) */}
        {!cameraError && mode !== 'SCAN' && !webglActive && effects.vignette > 0.001 && (
          <div
            data-testid="camera-fallback-vignette"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: `radial-gradient(circle, transparent 42%, rgba(0,0,0,${(effects.vignette * 0.65).toFixed(2)}) 100%)`,
            }}
          />
        )}
        {!cameraError && mode !== 'SCAN' && !webglActive && effects.grain > 0.001 && liveGrain && (
          <>
            <div
              data-testid="camera-organic-grain-fine"
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                opacity: Math.min(0.68, effects.grain * 0.62),
                mixBlendMode: 'overlay',
                backgroundImage: `url("${liveGrain.fineUrl}")`,
                backgroundSize: `${liveGrain.fineSize}px ${liveGrain.fineSize}px`,
                backgroundRepeat: 'repeat',
              }}
            />
            <div
              data-testid="camera-organic-grain-coarse"
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                opacity: Math.min(0.42, effects.grain * 0.36),
                mixBlendMode: 'soft-light',
                backgroundImage: `url("${liveGrain.coarseUrl}")`,
                backgroundSize: `${liveGrain.coarseSize}px ${liveGrain.coarseSize}px`,
                backgroundPosition: '73px 119px',
                backgroundRepeat: 'repeat',
              }}
            />
          </>
        )}
        {!cameraError && mode !== 'SCAN' && !webglActive && effects.aberration > 0.001 && (
          <div
            data-testid="camera-fallback-aberration"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              boxShadow: `inset ${(effects.aberration * 6).toFixed(1)}px 0 ${(effects.aberration * 18).toFixed(1)}px rgba(255,48,72,${(effects.aberration * 0.24).toFixed(2)}), inset ${(-effects.aberration * 6).toFixed(1)}px 0 ${(effects.aberration * 18).toFixed(1)}px rgba(48,140,255,${(effects.aberration * 0.24).toFixed(2)})`,
            }}
          />
        )}
        {!cameraError && mode !== 'SCAN' && !webglActive && effects.bloom > 0.001 && (
          <div
            data-testid="camera-fallback-bloom"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              mixBlendMode: 'screen',
              background: `radial-gradient(circle at 50% 45%, rgba(255,248,236,${(effects.bloom * 0.24).toFixed(2)}) 0%, rgba(255,245,230,${(effects.bloom * 0.08).toFixed(2)}) 65%, transparent 100%)`,
            }}
          />
        )}

        {cameraError && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              padding: 24,
              textAlign: 'center',
              color: 'rgba(255,255,255,0.88)',
            }}
          >
            <SymbolIcon name="no_photography" size={40} style={{ opacity: 0.7 }} />
            <div style={{ fontSize: 14, opacity: 0.85 }}>{t(cameraError)}</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="m3e-btn m3e-btn-tonal" onClick={startStream}>
                {t('camera.retry', undefined, '重试')}
              </button>
              <button
                type="button"
                className="m3e-btn m3e-btn-filled"
                onClick={() => importPhotoInputRef.current?.click()}
              >
                <SymbolIcon name="add_photo_alternate" size={18} />
                <span>{t('camera.import_photo', undefined, '导入照片')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Composition Guides (`CameraCompositionGuides.kt`) */}
        {!cameraError && mode !== 'SCAN' && (gridMode !== 'OFF' || showLevel) && (
          <svg
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
          >
            {gridMode !== 'OFF' &&
              Array.from({ length: gridMode === 'SQUARE' ? 3 : 2 }, (_, i) => {
                const frac = ((i + 1) / (gridMode === 'SQUARE' ? 4 : 3)) * 100;
                return (
                  <g key={i}>
                    <line x1={`${frac}%`} y1="0%" x2={`${frac}%`} y2="100%" stroke="rgba(0,0,0,0.18)" strokeWidth={2} />
                    <line x1={`${frac}%`} y1="0%" x2={`${frac}%`} y2="100%" stroke="rgba(255,255,255,0.48)" strokeWidth={0.75} />
                    <line x1="0%" y1={`${frac}%`} x2="100%" y2={`${frac}%`} stroke="rgba(0,0,0,0.18)" strokeWidth={2} />
                    <line x1="0%" y1={`${frac}%`} x2="100%" y2={`${frac}%`} stroke="rgba(255,255,255,0.48)" strokeWidth={0.75} />
                  </g>
                );
              })}
            {showLevel && (
              <g transform={`translate(${layout.photo.width / 2}, ${layout.photo.height / 2})`}>
                <line x1={-43} y1={0} x2={-32} y2={0} stroke="rgba(255,255,255,0.55)" strokeWidth={1.2} />
                <line x1={32} y1={0} x2={43} y2={0} stroke="rgba(255,255,255,0.55)" strokeWidth={1.2} />
                <g transform={`rotate(${rollDeg})`}>
                  <line x1={-28} y1={0} x2={28} y2={0} stroke="rgba(0,0,0,0.38)" strokeWidth={3.5} strokeLinecap="round" />
                  <line
                    x1={-28}
                    y1={0}
                    x2={28}
                    y2={0}
                    stroke={Math.abs(rollDeg) < 1.5 ? '#FFDD66' : 'rgba(255,255,255,0.88)'}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                  />
                </g>
              </g>
            )}
          </svg>
        )}

        {/* Scan Viewfinder Frame Overlay */}
        {mode === 'SCAN' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                width: vertical ? '44%' : '62%',
                maxWidth: 220,
                aspectRatio: '1 / 1',
                borderRadius: 24,
                border: '2.5px solid rgba(255,255,255,0.72)',
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.32)',
              }}
            />
            <span
              style={{
                fontSize: 13,
                color: '#fff',
                background: 'rgba(0,0,0,0.45)',
                padding: '4px 12px',
                borderRadius: 999,
              }}
            >
              {t('camera.scan_hint', undefined, '对准二维码，或选取图片识别')}
            </span>
          </div>
        )}

        {/* Recording Badge in Landscape */}
        {recording && vertical && (
          <div
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '4px 12px',
              borderRadius: 999,
              background: 'rgba(0,0,0,0.52)',
              color: '#fff',
              fontSize: 13,
              fontWeight: 'var(--kigtts-weight-semibold)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              pointerEvents: 'none',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--md-sys-color-error)' }} />
            <span>
              {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
            </span>
          </div>
        )}

        {/* Temporary spot-metering reset chip when focus ring faded out with active temporary EV bias */}
        {!focusTarget && !cameraError && mode !== 'SCAN' && Math.abs(focusMeterEv) >= 0.05 && (
          <button
            type="button"
            data-testid="camera-ae-reset"
            onClick={(e) => {
              e.stopPropagation();
              setFocusMeterEv(0);
              haptic(8);
            }}
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '4px 10px',
              borderRadius: 999,
              background: 'rgba(0,0,0,0.55)',
              color: '#FFD54F',
              fontSize: 12,
              fontWeight: 'var(--kigtts-weight-semibold)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              zIndex: 10,
            }}
          >
            <SymbolIcon name="light_mode" size={14} />
            <span>AE {formatEv(focusMeterEv)}</span>
            <SymbolIcon name="close" size={13} style={{ opacity: 0.85 }} />
          </button>
        )}

        {/* Focus Reticle + Side Vertical Temporary Exposure Slider (`CameraFocusOverlay.kt`) */}
        {focusTarget && (() => {
          const circle = Math.min(48, focusTarget.w, focusTarget.h);
          const ringLeft = Math.max(0, Math.min(focusTarget.w - circle, focusTarget.x - circle / 2));
          const ringTop = Math.max(0, Math.min(focusTarget.h - circle, focusTarget.y - circle / 2));
          const sliderW = 44;
          const sliderH = Math.max(84, Math.min(132, focusTarget.h - 16));
          const rightCand = focusTarget.x + circle / 2 + 8;
          const onLeftSide = rightCand + sliderW > focusTarget.w - 4;
          const sliderLeft = onLeftSide
            ? Math.max(4, focusTarget.x - circle / 2 - sliderW - 8)
            : Math.min(focusTarget.w - sliderW - 4, rightCand);
          const sliderTop = Math.max(8, Math.min(focusTarget.h - sliderH - 8, focusTarget.y - sliderH / 2));
          const evRatio = Math.max(0, Math.min(1, (focusMeterEv + 2) / 4));

          const updateFocusEvFromPointer = (clientY: number, el: HTMLElement) => {
            const r = el.getBoundingClientRect();
            const trackTop = r.top + 24;
            const trackBottom = r.bottom - 10;
            const frac = Math.max(0, Math.min(1, (trackBottom - clientY) / Math.max(1, trackBottom - trackTop)));
            const nextEv = Math.round((-2 + frac * 4) * 10) / 10;
            setFocusMeterEv(nextEv);
            const tick = Math.round(nextEv * 5);
            if (tick !== focusLastTickRef.current) {
              focusLastTickRef.current = tick;
              haptic(6);
            }
          };

          return (
            <div
              key={focusTarget.key}
              data-testid="camera-focus-overlay"
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 11 }}
            >
              <div
                data-testid="camera-focus-ring"
                className="cam-focus-ring"
                style={{
                  left: ringLeft + circle / 2,
                  top: ringTop + circle / 2,
                  width: circle,
                  height: circle,
                }}
              />
              <div
                data-testid="camera-focus-exposure-slider"
                role="slider"
                aria-label={t('camera.focus_ev_temp', undefined, '对焦临时曝光补偿')}
                aria-valuemin={-2}
                aria-valuemax={2}
                aria-valuenow={focusMeterEv}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setFocusSliderDragging(true);
                  if (focusFadeTimerRef.current !== null) {
                    window.clearTimeout(focusFadeTimerRef.current);
                    focusFadeTimerRef.current = null;
                  }
                  updateFocusEvFromPointer(e.clientY, e.currentTarget as HTMLElement);
                }}
                onPointerMove={(e) => {
                  if (!focusSliderDragging && e.buttons === 0) return;
                  e.stopPropagation();
                  updateFocusEvFromPointer(e.clientY, e.currentTarget as HTMLElement);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  setFocusSliderDragging(false);
                  scheduleFocusHide(3200);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  setFocusSliderDragging(false);
                  scheduleFocusHide(3200);
                }}
                style={{
                  position: 'absolute',
                  left: Math.round(sliderLeft),
                  top: Math.round(sliderTop),
                  width: sliderW,
                  height: sliderH,
                  pointerEvents: 'auto',
                  touchAction: 'none',
                  cursor: 'ns-resize',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  paddingTop: 4,
                  paddingBottom: 10,
                  gap: 6,
                }}
              >
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <SymbolIcon
                    name="light_mode"
                    size={16}
                    style={{ color: '#FFD54F', filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.7))' }}
                  />
                  {(focusSliderDragging || Math.abs(focusMeterEv) >= 0.05) && (
                    <span
                      style={{
                        position: 'absolute',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        ...(onLeftSide ? { right: 22 } : { left: 22 }),
                        padding: '1px 5px',
                        borderRadius: 6,
                        background: 'rgba(0,0,0,0.62)',
                        color: '#FFD54F',
                        fontSize: 10.5,
                        fontWeight: 'var(--kigtts-weight-bold)',
                        whiteSpace: 'nowrap',
                        pointerEvents: 'none',
                      }}
                    >
                      {formatEv(focusMeterEv)}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    position: 'relative',
                    flex: 1,
                    width: 3,
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.65)',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.45)',
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: `${evRatio * 100}%`,
                      borderRadius: 999,
                      background: '#FFD54F',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      left: '50%',
                      bottom: `${evRatio * 100}%`,
                      transform: `translate(-50%, 50%) scale(${focusSliderDragging ? 1.18 : 1})`,
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: '#FFFFFF',
                      boxShadow: '0 1px 5px rgba(0,0,0,0.55)',
                      transition: 'transform 120ms ease',
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })()}

        {countdown !== null && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 92,
              fontWeight: 800,
              color: '#fff',
              textShadow: '0 4px 24px rgba(0,0,0,0.6)',
              pointerEvents: 'none',
            }}
          >
            {countdown}
          </div>
        )}

        {flashing && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', pointerEvents: 'none' }} />
        )}

        {/* Inside-Viewfinder Picker: Filters & Stackable Effects (`CameraViewfinderPicker.kt` + `CameraFilterPicker.kt` + `CameraEffectPicker.kt`)
            Portrait: bottom horizontal drawer | Landscape: right-edge vertical drawer */}
        {filtersMounted && mode !== 'SCAN' && (() => {
          const activeEffectAmt =
            selectedEffect === 'NONE' ? 0 : getPhotoEffectAmount(effects, selectedEffect);
          const sliderDisabled =
            filterTab === 'FILTERS' ? filter === 'ORIGINAL' : selectedEffect === 'NONE';
          const sliderValue = filterTab === 'FILTERS' ? filterStrength : activeEffectAmt;
          const activeEffectMeta = PHOTO_EFFECTS.find((e) => e.id === selectedEffect);
          const activeEffectLabel = activeEffectMeta
            ? t(activeEffectMeta.i18nKey, undefined, activeEffectMeta.fallbackLabel)
            : '';

          const renderFilterTiles = () => (
            <>
              {PHOTO_FILTERS.map((f) => {
                const selected = filter === f.id;
                const label = t(f.i18nKey, undefined, f.fallbackName);
                return (
                  <button
                    key={f.id}
                    type="button"
                    data-testid={`camera-filter-${f.id}`}
                    onClick={() => handleSelectFilter(f.id, null)}
                    style={{
                      position: 'relative',
                      width: 80,
                      height: 80,
                      flexShrink: 0,
                      borderRadius: 12,
                      overflow: 'hidden',
                      border: selected
                        ? '3px solid var(--md-sys-color-primary)'
                        : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
                      padding: 0,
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
                          fontWeight: selected ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                          lineHeight: 1.2,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {label}
                      </span>
                    </div>
                  </button>
                );
              })}

              {persisted.customLuts.map((lutRec) => {
                const selected = filter === 'CUSTOM' && customLutId === lutRec.id;
                const loaded = customLutMap[lutRec.id];
                return (
                  <div
                    key={lutRec.id}
                    style={{
                      position: 'relative',
                      width: 80,
                      height: 80,
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      data-testid={`camera-filter-custom-${lutRec.id}`}
                      onClick={() => handleSelectFilter('CUSTOM', lutRec.id)}
                      style={{
                        position: 'relative',
                        width: 80,
                        height: 80,
                        borderRadius: 12,
                        overflow: 'hidden',
                        border: selected
                          ? '3px solid var(--md-sys-color-primary)'
                          : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
                        padding: 0,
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
                            fontSize: 11,
                            fontWeight: selected ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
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
                    <button
                      type="button"
                      aria-label={t('camera.delete_item', { title: lutRec.title }, `删除 ${lutRec.title}`)}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCustomLut(lutRec);
                      }}
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        background: 'rgba(0,0,0,0.62)',
                        color: '#fff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 0,
                        zIndex: 2,
                      }}
                    >
                      <SymbolIcon name="close" size={12} />
                    </button>
                  </div>
                );
              })}

              {/* Native `+ 导入 LUT` card */}
              <button
                type="button"
                data-testid="camera-import-lut"
                onClick={() => importLutInputRef.current?.click()}
                style={{
                  width: 80,
                  height: 80,
                  flexShrink: 0,
                  borderRadius: 12,
                  border: '1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 55%, var(--md-sys-color-outline))',
                  background: 'var(--md-sys-color-surface-container-high)',
                  color: 'var(--md-sys-color-on-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  padding: 6,
                }}
              >
                <SymbolIcon name="add" size={22} style={{ color: 'var(--md-sys-color-primary)' }} />
                <span style={{ fontSize: 11, fontWeight: 'var(--kigtts-weight-medium)', lineHeight: 1.15 }}>
                  {t('camera.import_lut', undefined, '导入 LUT')}
                </span>
              </button>
            </>
          );

          const renderEffectTiles = () => (
            <>
              {PHOTO_EFFECTS.map((ef) => {
                const label = t(ef.i18nKey, undefined, ef.fallbackLabel);
                const amount = ef.id === 'NONE' ? 0 : getPhotoEffectAmount(effects, ef.id);
                const isOn = ef.id === 'NONE' ? !anyEffectActive : amount > 0.001;
                const isFocused =
                  ef.id === 'NONE'
                    ? !anyEffectActive
                    : selectedEffect === ef.id && amount > 0.001;
                return (
                  <button
                    key={ef.id}
                    type="button"
                    data-testid={`camera-effect-${ef.id}`}
                    data-active={isOn ? 'true' : 'false'}
                    data-focused={isFocused ? 'true' : 'false'}
                    onClick={() => handleSelectEffectTile(ef.id)}
                    style={{
                      position: 'relative',
                      width: 80,
                      height: 80,
                      flexShrink: 0,
                      borderRadius: 12,
                      overflow: 'hidden',
                      border: isFocused
                        ? '3px solid var(--md-sys-color-primary)'
                        : isOn
                        ? '2px solid color-mix(in srgb, var(--md-sys-color-primary) 65%, white)'
                        : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 45%, transparent)',
                      padding: 0,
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
                          lineHeight: 1.35,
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
                        padding: '3px 7px 5px',
                        background: 'rgba(0,0,0,0.68)',
                        textAlign: 'left',
                      }}
                    >
                      <span
                        style={{
                          color: '#fff',
                          fontSize: 11.5,
                          fontWeight: isOn ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ef.id !== 'NONE' && isOn ? `• ${label}` : label}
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
              data-testid="camera-filters"
              className={`cam-filters-drawer ${vertical ? 'is-vertical' : ''} ${filtersVisible ? 'is-open' : ''} ${instantMotion ? 'is-instant' : ''}`}
              style={pickerClearanceStyle}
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
                      justifyContent: 'space-between',
                    }}
                  >
                    <button
                      type="button"
                      className="plain-icon-btn"
                      style={{ width: 38, height: 38 }}
                      title={t('camera.close_filters', undefined, '收起滤镜')}
                      onClick={() => setFiltersOpen(false)}
                    >
                      <SymbolIcon name="chevron_right" size={22} />
                    </button>

                    <VerticalStrengthSlider
                      min={0}
                      max={1}
                      step={0.05}
                      disabled={sliderDisabled}
                      value={sliderValue}
                      onChange={(v) =>
                        filterTab === 'FILTERS'
                          ? handleFilterStrengthChange(v)
                          : handleEffectStrengthChange(v)
                      }
                    />

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <button
                        type="button"
                        data-testid="camera-tab-filters"
                        title={t('camera.filters', undefined, '滤镜')}
                        onClick={() => setFilterTab('FILTERS')}
                        style={{
                          position: 'relative',
                          width: 32,
                          height: 32,
                          borderRadius: '16px 16px 6px 6px',
                          background:
                            filterTab === 'FILTERS'
                              ? 'var(--md-sys-color-primary)'
                              : 'var(--md-sys-color-surface-container-highest)',
                          color:
                            filterTab === 'FILTERS'
                              ? 'var(--md-sys-color-on-primary)'
                              : 'var(--md-sys-color-on-surface)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SymbolIcon name="photo_filter" size={17} />
                        {filter !== 'ORIGINAL' && filterTab !== 'FILTERS' && (
                          <span
                            style={{
                              position: 'absolute',
                              top: 3,
                              right: 3,
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: 'var(--md-sys-color-primary)',
                            }}
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid="camera-tab-effects"
                        title={t('camera.effects', undefined, '特效')}
                        onClick={() => setFilterTab('EFFECTS')}
                        style={{
                          position: 'relative',
                          width: 32,
                          height: 32,
                          borderRadius: '6px 6px 16px 16px',
                          background:
                            filterTab === 'EFFECTS'
                              ? 'var(--md-sys-color-primary)'
                              : 'var(--md-sys-color-surface-container-highest)',
                          color:
                            filterTab === 'EFFECTS'
                              ? 'var(--md-sys-color-on-primary)'
                              : 'var(--md-sys-color-on-surface)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SymbolIcon name="auto_awesome" size={17} />
                        {activeEffectCount > 0 && (
                          <span
                            data-testid="camera-effects-badge"
                            style={{
                              position: 'absolute',
                              top: -3,
                              right: -4,
                              minWidth: 15,
                              height: 15,
                              padding: '0 3px',
                              borderRadius: 999,
                              background:
                                filterTab === 'EFFECTS'
                                  ? 'var(--md-sys-color-tertiary)'
                                  : 'var(--md-sys-color-primary)',
                              color:
                                filterTab === 'EFFECTS'
                                  ? 'var(--md-sys-color-on-tertiary)'
                                  : 'var(--md-sys-color-on-primary)',
                              fontSize: 9.5,
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {activeEffectCount}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  <div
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
                    {filterTab === 'FILTERS' ? renderFilterTiles() : renderEffectTiles()}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 40 }}>
                    <div style={{ display: 'inline-flex', gap: 3 }}>
                      <button
                        type="button"
                        data-testid="camera-tab-filters"
                        title={t('camera.filters', undefined, '滤镜')}
                        onClick={() => setFilterTab('FILTERS')}
                        style={{
                          position: 'relative',
                          width: 34,
                          height: 32,
                          borderRadius: '16px 6px 6px 16px',
                          background:
                            filterTab === 'FILTERS'
                              ? 'var(--md-sys-color-primary)'
                              : 'var(--md-sys-color-surface-container-highest)',
                          color:
                            filterTab === 'FILTERS'
                              ? 'var(--md-sys-color-on-primary)'
                              : 'var(--md-sys-color-on-surface)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SymbolIcon name="photo_filter" size={18} />
                        {filter !== 'ORIGINAL' && filterTab !== 'FILTERS' && (
                          <span
                            style={{
                              position: 'absolute',
                              top: 4,
                              right: 4,
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: 'var(--md-sys-color-primary)',
                            }}
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        data-testid="camera-tab-effects"
                        title={t('camera.effects', undefined, '特效')}
                        onClick={() => setFilterTab('EFFECTS')}
                        style={{
                          position: 'relative',
                          width: 34,
                          height: 32,
                          borderRadius: '6px 16px 16px 6px',
                          background:
                            filterTab === 'EFFECTS'
                              ? 'var(--md-sys-color-primary)'
                              : 'var(--md-sys-color-surface-container-highest)',
                          color:
                            filterTab === 'EFFECTS'
                              ? 'var(--md-sys-color-on-primary)'
                              : 'var(--md-sys-color-on-surface)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SymbolIcon name="auto_awesome" size={18} />
                        {activeEffectCount > 0 && (
                          <span
                            data-testid="camera-effects-badge"
                            style={{
                              position: 'absolute',
                              top: -4,
                              right: -4,
                              minWidth: 16,
                              height: 16,
                              padding: '0 4px',
                              borderRadius: 999,
                              background:
                                filterTab === 'EFFECTS'
                                  ? 'var(--md-sys-color-tertiary)'
                                  : 'var(--md-sys-color-primary)',
                              color:
                                filterTab === 'EFFECTS'
                                  ? 'var(--md-sys-color-on-tertiary)'
                                  : 'var(--md-sys-color-on-primary)',
                              fontSize: 10,
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {activeEffectCount}
                          </span>
                        )}
                      </button>
                    </div>

                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        opacity: sliderDisabled ? 0.45 : 1,
                        pointerEvents: sliderDisabled ? 'none' : 'auto',
                      }}
                    >
                      <DetentSlider
                        min={0}
                        max={1}
                        step={0.05}
                        defaultValue={filterTab === 'FILTERS' ? 1 : 0.6}
                        value={sliderValue}
                        ariaLabel={t(
                          'camera.status_effect_strength',
                          {
                            value:
                              filterTab === 'FILTERS'
                                ? activeFilterLabel
                                : activeEffectLabel || t('camera.effects', undefined, '特效'),
                          },
                          filterTab === 'FILTERS'
                            ? `${activeFilterLabel}强度`
                            : `${activeEffectLabel || '特效'}强度`,
                        )}
                        onChange={(v) =>
                          filterTab === 'FILTERS'
                            ? handleFilterStrengthChange(v)
                            : handleEffectStrengthChange(v)
                        }
                      />
                      <span
                        data-testid="camera-look-strength-label"
                        style={{
                          fontSize: 11.5,
                          fontWeight: 'var(--kigtts-weight-semibold)',
                          color: 'var(--md-sys-color-on-surface-variant)',
                          whiteSpace: 'nowrap',
                          minWidth: 34,
                          textAlign: 'right',
                        }}
                      >
                        {sliderDisabled ? '—' : `${Math.round(sliderValue * 100)}%`}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="plain-icon-btn"
                      style={{ width: 38, height: 38 }}
                      title={t('camera.close_filters', undefined, '收起滤镜')}
                      onClick={() => setFiltersOpen(false)}
                    >
                      <SymbolIcon name="expand_more" size={22} />
                    </button>
                  </div>

                  <div
                    data-testid={
                      filterTab === 'FILTERS' ? 'camera-filter-strip' : 'camera-effect-strip'
                    }
                    style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2, scrollbarWidth: 'none' }}
                  >
                    {filterTab === 'FILTERS' ? renderFilterTiles() : renderEffectTiles()}
                  </div>
                </>
              )}
            </div>
          );
        })()}
        {/* Inside-Viewfinder Face Sticker Picker (`CameraFaceStickerPicker.kt` + `CameraViewfinderPicker.kt`) */}
        {stickersMounted && mode !== 'SCAN' && (
          <CameraExpressionPickerDrawer
            effects={expressionCatalog}
            selectedId={expressionId}
            vertical={vertical}
            visible={stickersVisible}
            instant={instantMotion}
            clearanceStyle={pickerClearanceStyle}
            trackerState={trackerState}
            t={t}
            onSelect={handleSelectExpression}
            onClose={() => setStickersOpen(false)}
            onOpenManager={() => {
              setStickersOpen(false);
              setExpressionManagerOpen(true);
            }}
          />
        )}
      </div>

      {/* 2. Floating Top-Left Back Button (`CameraCornerToolbar.kt`) */}
      <div
        data-testid="camera-corner-toolbar"
        style={{
          position: 'absolute',
          top: 8,
          left: 8,
          zIndex: 20,
        }}
      >
        <button
          type="button"
          className="cam-tonal-btn back-btn-motion"
          aria-label={t('action.back', undefined, '返回')}
          onClick={() => {
            if (recording) toggleVideoRecord();
            else if (filtersOpen) setFiltersOpen(false);
            else if (stickersOpen) setStickersOpen(false);
            else if (activeParam) setActiveParam(null);
            else navigateBack();
          }}
        >
          <SymbolIcon name="arrow_back" size={22} className="back-btn-arrow" />
        </button>
      </div>

      {/* 3. Connected Capsule Control Group (`CameraControlGroup.kt`)
          Portrait: Top-Right horizontal | Landscape: Bottom-Left vertical */}
      <div
        data-testid="camera-switch-strip"
        className={`cam-capsule-group ${vertical ? 'is-vertical' : ''}`}
        style={{
          position: 'absolute',
          top: vertical ? undefined : 8,
          right: vertical ? undefined : 8,
          bottom: vertical ? 8 : undefined,
          left: vertical ? 8 : undefined,
          zIndex: 20,
        }}
      >
        {mode !== 'SCAN' && (
          <button
            type="button"
            className={`cam-capsule-btn ${filtersOpen || filter !== 'ORIGINAL' || anyEffectActive ? 'is-active' : ''}`}
            title={t('camera.filters', undefined, '滤镜')}
            data-testid="camera-filter-toggle"
            onClick={() => {
              setActiveParam(null);
              setStickersOpen(false);
              setFiltersOpen((v) => !v);
            }}
          >
            <SymbolIcon name="photo_filter" size={22} />
          </button>
        )}
        {mode !== 'SCAN' && (
          <button
            type="button"
            className="cam-capsule-btn"
            title={t('camera.aspect_label', { value: activeAspectLabel }, `画幅 ${activeAspectLabel}`)}
            data-testid="camera-format"
            onClick={cycleAspectOrFormat}
          >
            <SymbolIcon name={aspectIconName} size={22} />
          </button>
        )}
        <button
          type="button"
          className="cam-capsule-btn"
          title={t('camera.settings', undefined, '相机设置')}
          data-testid="camera-settings"
          onClick={() => {
            setFiltersOpen(false);
            setStickersOpen(false);
            setActiveParam(null);
            setSettingsOpen(true);
          }}
        >
          <SymbolIcon name="tune" size={22} />
        </button>
      </div>

      {/* 4. Floating Parameter Rail (`CameraParameterRail.kt` + `CameraZoomControls.kt` + `CameraExposureRail.kt`)
          Portrait: [EV] [Zoom/Ruler] [Face Stickers] horizontal
          Landscape: [Face Stickers (top)] [Zoom/Vertical Ruler] [EV (bottom)] vertical */}
      {mode !== 'SCAN' && (
        <div
          data-testid="camera-zoom-rail"
          style={{
            position: 'absolute',
            left: Math.round(layout.zoomBand.left),
            top: Math.round(layout.zoomBand.top),
            width: Math.round(layout.zoomBand.width),
            height: Math.round(layout.zoomBand.height),
            display: 'flex',
            flexDirection: vertical ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            zIndex: 18,
            opacity: filtersOpen || stickersOpen || zoomDialActive ? 0 : 1,
            pointerEvents: filtersOpen || stickersOpen || zoomDialActive ? 'none' : 'auto',
            transform:
              filtersOpen || stickersOpen
                ? vertical
                  ? 'translate3d(10px, 0, 0)'
                  : 'translate3d(0, 10px, 0)'
                : 'translate3d(0, 0, 0)',
            transition: instantMotion
              ? 'none'
              : 'left 220ms ease, top 220ms ease, width 220ms ease, height 220ms ease, opacity 120ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* In Portrait: Left = EV (or balancing spacer in PRO mode so zoom pill stays centered) */}
          {!activeParam && !vertical && (
            mode !== 'PRO' ? (
              <button
                type="button"
                className={`cam-tonal-btn ${ev !== 0 ? 'is-active' : ''}`}
                title={t('camera.pro.ev', undefined, '曝光补偿')}
                data-testid="camera-global-exposure"
                onClick={() => {
                  setFiltersOpen(false);
                  setStickersOpen(false);
                  setActiveParam('EV');
                }}
              >
                <SymbolIcon name="exposure" size={21} />
              </button>
            ) : (
              <div style={{ width: 44, height: 44, flexShrink: 0, pointerEvents: 'none' }} aria-hidden="true" />
            )
          )}

          {/* In Landscape: Top = Face Stickers (`CameraParameterRail.kt:39-40`) */}
          {!activeParam && vertical && (
            <button
              type="button"
              className={`cam-tonal-btn ${stickersOpen || activeExpressionEffect !== null ? 'is-active' : ''}`}
              title={t('expression.title', undefined, '面部贴纸')}
              data-testid="camera-face-stickers"
              onClick={() => {
                setFiltersOpen(false);
                setActiveParam(null);
                setStickersOpen((v) => !v);
                haptic(8);
              }}
            >
              <SymbolIcon name="face" size={21} />
            </button>
          )}

          {/* Centered Morphing Capsule (`CameraZoomControls.kt`) */}
          <div
            data-testid="camera-zoom-capsule"
            data-no-edge-back="true"
            data-no-drag-scroll="true"
            onPointerDown={(e) => beginZoomDrag(e, false)}
            onWheel={handleZoomWheel}
            style={{
              width: vertical
                ? 48
                : activeParam
                ? Math.min(340, layout.zoomBand.width)
                : ZOOM_STOPS.length * 48,
              height: vertical
                ? activeParam
                  ? Math.min(340, layout.zoomBand.height)
                  : ZOOM_STOPS.length * 48
                : 48,
              borderRadius: 999,
              background: 'color-mix(in srgb, var(--md-sys-color-surface-container) 88%, transparent)',
              display: 'flex',
              flexDirection: vertical ? 'column' : 'row',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              transition: 'width 220ms ease, height 220ms ease',
              touchAction: 'none',
            }}
          >
            {activeParam ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: vertical ? 'column-reverse' : 'row',
                  alignItems: 'center',
                  width: '100%',
                  height: '100%',
                }}
              >
                <button
                  type="button"
                  className="plain-icon-btn"
                  style={{ width: 44, height: 44, flexShrink: 0 }}
                  title={t('common.reset', undefined, '重置')}
                  onClick={() => {
                    if (activeParam === 'EV') {
                      setEv(0);
                      setFocusMeterEv(0);
                    }
                    else if (activeParam === 'SHUTTER') setProShutter(0);
                    else if (activeParam === 'ISO') setProIso(0);
                    else if (activeParam === 'WB') setProWb(5500);
                    else if (activeParam === 'FOCUS') setProManualFocus(false);
                  }}
                >
                  <SymbolIcon name="restart_alt" size={20} />
                </button>
                {activeParam === 'EV' && (
                  <CameraTickRuler
                    min={-2}
                    max={2}
                    step={0.2}
                    value={ev}
                    label={`EV ${formatEv(ev)}`}
                    vertical={vertical}
                    onChange={setEv}
                  />
                )}
                {activeParam === 'SHUTTER' && (
                  <CameraTickRuler
                    min={-1}
                    max={1}
                    step={0.1}
                    value={proShutter}
                    label={
                      proShutter === 0
                        ? `S ${autoLabel}`
                        : `S ${proShutter > 0 ? '+' : ''}${Math.round(proShutter * 100)}%`
                    }
                    vertical={vertical}
                    onChange={setProShutter}
                  />
                )}
                {activeParam === 'ISO' && (
                  <CameraTickRuler
                    min={0}
                    max={1600}
                    step={100}
                    value={proIso}
                    label={proIso === 0 ? `ISO ${autoLabel}` : `ISO ${proIso}`}
                    vertical={vertical}
                    onChange={setProIso}
                  />
                )}
                {activeParam === 'WB' && (
                  <CameraTickRuler
                    min={2800}
                    max={7500}
                    step={100}
                    value={proWb}
                    label={Math.abs(proWb - 5500) <= 50 ? `WB ${autoLabel}` : `${proWb}K`}
                    vertical={vertical}
                    onChange={setProWb}
                  />
                )}
                {activeParam === 'FOCUS' && (
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      flexDirection: vertical ? 'column' : 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className={`m3e-btn ${!proManualFocus ? 'm3e-btn-filled' : 'm3e-btn-text'}`}
                      style={{ minHeight: 32, padding: '0 10px', fontSize: 12.5 }}
                      onClick={() => setProManualFocus(false)}
                    >
                      AF
                    </button>
                    <button
                      type="button"
                      className={`m3e-btn ${proManualFocus ? 'm3e-btn-filled' : 'm3e-btn-text'}`}
                      style={{ minHeight: 32, padding: '0 10px', fontSize: 12.5 }}
                      onClick={() => setProManualFocus(true)}
                    >
                      MF
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="plain-icon-btn"
                  style={{ width: 44, height: 44, flexShrink: 0 }}
                  title={t('camera.collapse', undefined, '收起')}
                  onClick={() => setActiveParam(null)}
                >
                  <SymbolIcon name="close" size={20} />
                </button>
              </div>
            ) : (
              ZOOM_STOPS.map((stop) => {
                const selected = stop === closestZoomStop;
                return (
                  <button
                    key={stop}
                    type="button"
                    data-testid={`camera-zoom-stop-${stop}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (performance.now() < zoomSuppressClickRef.current) return;
                      setZoom(stop);
                      haptic(8);
                    }}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      background: selected ? 'var(--md-sys-color-surface-container-highest)' : 'transparent',
                      color: selected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface)',
                      fontSize: 13,
                      fontWeight: 'var(--kigtts-weight-semibold)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <span data-testid={selected ? 'camera-zoom-value' : undefined}>
                      {selected ? formatZoom(zoom) : `${stop}`}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* In Portrait: Right = Face Stickers (`CameraParameterRail.kt:39-40`) */}
          {!activeParam && !vertical && (
            <button
              type="button"
              className={`cam-tonal-btn ${stickersOpen || activeExpressionEffect !== null ? 'is-active' : ''}`}
              title={t('expression.title', undefined, '面部贴纸')}
              data-testid="camera-face-stickers"
              onClick={() => {
                setFiltersOpen(false);
                setActiveParam(null);
                setStickersOpen((v) => !v);
                haptic(8);
              }}
            >
              <SymbolIcon name="face" size={21} />
            </button>
          )}

          {/* In Landscape: Bottom = EV (or balancing spacer in PRO mode) */}
          {!activeParam && vertical && (
            mode !== 'PRO' ? (
              <button
                type="button"
                className={`cam-tonal-btn ${ev !== 0 ? 'is-active' : ''}`}
                title={t('camera.pro.ev', undefined, '曝光补偿')}
                data-testid="camera-global-exposure"
                onClick={() => {
                  setFiltersOpen(false);
                  setStickersOpen(false);
                  setActiveParam('EV');
                }}
              >
                <SymbolIcon name="exposure" size={21} />
              </button>
            ) : (
              <div style={{ width: 44, height: 44, flexShrink: 0, pointerEvents: 'none' }} aria-hidden="true" />
            )
          )}
        </div>
      )}

      {/* 4b. Rotary Arc Zoom Dial (`CameraZoomDial.kt` + `CameraZoomDialGeometry.kt` + `CameraZoomControls.kt`) */}
      {zoomDialMounted && mode !== 'SCAN' && (
        <CameraZoomDial
          value={zoom}
          min={CAMERA_ZOOM_MIN}
          max={CAMERA_ZOOM_MAX}
          vertical={vertical}
          width={vertical ? Math.min(viewport.w, Math.round(layout.dockPos)) : viewport.w}
          height={vertical ? viewport.h : Math.min(viewport.h, Math.round(layout.dockPos))}
          visible={zoomDialVisible}
          instant={instantMotion}
          onPointerDown={(e) => beginZoomDrag(e, true)}
          onWheel={handleZoomWheel}
          onStepZoom={(next) => {
            setZoomDialOpen(true);
            applyZoomWithHaptics(next);
          }}
        />
      )}

      {/* 5. Pro Control Band (`CameraProControls.kt` — BOTH Portrait horizontal AND Landscape vertical!) */}
      {mode === 'PRO' && (
        <div
          data-testid="camera-pro-controls"
          style={{
            position: 'absolute',
            left: Math.round(layout.proBand.left),
            top: Math.round(layout.proBand.top),
            width: Math.round(layout.proBand.width),
            height: Math.round(layout.proBand.height),
            borderRadius: 16,
            background: 'color-mix(in srgb, var(--md-sys-color-surface-container) 90%, transparent)',
            display: 'flex',
            flexDirection: vertical ? 'column' : 'row',
            alignItems: 'center',
            padding: vertical ? '6px 0' : '0 6px',
            zIndex: 18,
            opacity: filtersOpen || stickersOpen || zoomDialActive ? 0 : 1,
            pointerEvents: filtersOpen || stickersOpen || zoomDialActive ? 'none' : 'auto',
            transform:
              filtersOpen || stickersOpen
                ? vertical
                  ? 'translate3d(10px, 0, 0)'
                  : 'translate3d(0, 10px, 0)'
                : 'translate3d(0, 0, 0)',
            transition: instantMotion
              ? 'none'
              : 'opacity 140ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {!vertical && (
            <button
              type="button"
              className="plain-icon-btn"
              style={{ width: 42, height: 42, flexShrink: 0 }}
              title={t('camera.reset_params', undefined, '重置参数')}
              onClick={resetAllPro}
            >
              <SymbolIcon name="restart_alt" size={20} />
            </button>
          )}

          {(vertical ? [...proItems].reverse() : proItems).map((item) => {
            const on = activeParam === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveParam(on ? null : item.key)}
                style={{
                  flex: 1,
                  width: vertical ? '100%' : undefined,
                  height: vertical ? undefined : '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: on ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface)',
                  padding: '0 2px',
                }}
              >
                <span
                  style={{
                    fontSize: vertical ? 11.5 : 13,
                    fontWeight: 'var(--kigtts-weight-semibold)',
                    lineHeight: 1.2,
                    maxWidth: '100%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.val}
                </span>
                <span style={{ fontSize: 10, opacity: 0.72, lineHeight: 1.2 }}>{item.short}</span>
              </button>
            );
          })}

          {vertical && (
            <button
              type="button"
              className="plain-icon-btn"
              style={{ width: 42, height: 42, flexShrink: 0 }}
              title={t('camera.reset_params', undefined, '重置参数')}
              onClick={resetAllPro}
            >
              <SymbolIcon name="restart_alt" size={20} />
            </button>
          )}
        </div>
      )}

      {/* 6. Dark Gradient Scrim Backdrop only when Preview Overlaps Dock (`CameraDockBackdrop`) */}
      <div
        data-testid="camera-dock-backdrop"
        style={{
          position: 'absolute',
          left: vertical ? Math.round(layout.dockPos) : 0,
          right: 0,
          top: vertical ? 0 : Math.round(layout.dockPos),
          bottom: 0,
          pointerEvents: 'none',
          opacity: layout.overlay ? 1 : 0,
          transition: 'opacity 220ms ease',
          zIndex: 14,
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: vertical
              ? 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.68) 50%, rgba(0,0,0,0.88) 100%)'
              : 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.68) 50%, rgba(0,0,0,0.88) 100%)',
            opacity: zoomDialVisible ? 0 : 1,
            transition: instantMotion
              ? 'none'
              : `opacity ${zoomDialVisible ? 140 : 180}ms ease`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: CAMERA_ZOOM_DIAL_BACKDROP,
            opacity: zoomDialVisible ? 1 : 0,
            transition: instantMotion
              ? 'none'
              : `opacity ${zoomDialVisible ? 140 : 180}ms ease`,
          }}
        />
      </div>

      {/* 7. Bottom / Side Dock positioned via exact `CameraCaptureBaseline.dockPositionInStage()` */}
      <div
        data-testid={vertical ? 'camera-side-controls' : 'camera-bottom-controls'}
        style={
          vertical
            ? {
                position: 'absolute',
                left: Math.round(layout.dockPos),
                top: 0,
                bottom: 0,
                width: layout.dockDepth,
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                zIndex: 16,
              }
            : {
                position: 'absolute',
                left: 0,
                right: 0,
                top: Math.round(layout.dockPos),
                height: layout.dockDepth,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'flex-end',
                zIndex: 16,
              }
        }
      >
        {recording && !vertical && (
          <div
            style={{
              position: 'absolute',
              top: -26,
              left: '50%',
              transform: 'translateX(-50%)',
              fontSize: 13.5,
              fontWeight: 'var(--kigtts-weight-semibold)',
              color: modeInkIdle,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--md-sys-color-error)' }} />
            <span>
              {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
            </span>
          </div>
        )}

        {/* Native Auto-Collapsing Centered Swipeable Mode Strip (`CameraModeStrip.kt` — BOTH Portrait & -90° Landscape!) */}
        {vertical ? (
          <div
            style={{
              width: 72,
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              data-testid="camera-mode-strip"
              data-no-edge-back="true"
              data-no-drag-scroll="true"
              onPointerDown={handleModeStripPointerDown}
              onPointerMove={handleModeStripPointerMove}
              onPointerUp={(e) => finishModeStripDrag(e, false)}
              onPointerCancel={(e) => finishModeStripDrag(e, true)}
              onWheel={handleModeStripWheel}
              onMouseEnter={() => {
                setModeStripExpanded(true);
                setModeStripWake((w) => w + 1);
              }}
              style={{
                position: 'relative',
                width: 48,
                height: modeStripExpanded ? viewport.h : Math.min(104, viewport.h),
                borderRadius: 24,
                overflow: 'hidden',
                touchAction: 'none',
                cursor: modeStripDragging ? 'grabbing' : 'grab',
                background: modeStripExpanded
                  ? 'transparent'
                  : layout.overlay
                  ? 'rgba(0,0,0,0.38)'
                  : 'var(--md-sys-color-surface-container-highest)',
                transition: 'height 220ms ease, background 220ms ease',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: '50%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  transform: `translate3d(0, ${-(reversedActiveIdx * 92 + 46) + modeDragOffset}px, 0)`,
                  transition: modeStripDragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {reversedModes.map((m, idx) => {
                  const active =
                    modeStripDragging && modePreviewIdx !== null ? idx === modePreviewIdx : mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={recording}
                      data-testid={`camera-mode-${m.id}`}
                      onClick={() => {
                        if (performance.now() < modeSuppressClickRef.current) return;
                        setMode(m.id);
                        setModeStripWake((w) => w + 1);
                        haptic(8);
                      }}
                      style={{
                        width: 48,
                        height: 92,
                        flexShrink: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: active ? modeInkActive : modeInkIdle,
                        transition: 'color 180ms ease',
                      }}
                    >
                      <span
                        style={{
                          transform: 'rotate(-90deg)',
                          fontSize: 14,
                          fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                          whiteSpace: 'nowrap',
                          display: 'inline-block',
                          pointerEvents: 'none',
                        }}
                      >
                        {t(m.labelKey, undefined, m.fallbackLabel)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              width: '100%',
              height: 48,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              data-testid="camera-mode-strip"
              data-no-edge-back="true"
              data-no-drag-scroll="true"
              onPointerDown={handleModeStripPointerDown}
              onPointerMove={handleModeStripPointerMove}
              onPointerUp={(e) => finishModeStripDrag(e, false)}
              onPointerCancel={(e) => finishModeStripDrag(e, true)}
              onWheel={handleModeStripWheel}
              onMouseEnter={() => {
                setModeStripExpanded(true);
                setModeStripWake((w) => w + 1);
              }}
              style={{
                position: 'relative',
                width: modeStripExpanded ? viewport.w : Math.min(104, viewport.w),
                height: 40,
                borderRadius: 24,
                overflow: 'hidden',
                touchAction: 'none',
                cursor: modeStripDragging ? 'grabbing' : 'grab',
                background: modeStripExpanded
                  ? 'transparent'
                  : layout.overlay
                  ? 'rgba(0,0,0,0.38)'
                  : 'var(--md-sys-color-surface-container-highest)',
                transition: 'width 220ms ease, background 220ms ease',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  transform: `translate3d(${-(activeModeIdx * 84 + 42) + modeDragOffset}px, 0, 0)`,
                  transition: modeStripDragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {CAMERA_MODES.map((m, idx) => {
                  const active =
                    modeStripDragging && modePreviewIdx !== null ? idx === modePreviewIdx : mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={recording}
                      data-testid={`camera-mode-${m.id}`}
                      onClick={() => {
                        if (performance.now() < modeSuppressClickRef.current) return;
                        setMode(m.id);
                        setModeStripWake((w) => w + 1);
                        haptic(8);
                      }}
                      style={{
                        width: 84,
                        height: 40,
                        flexShrink: 0,
                        fontSize: 14,
                        fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                        color: active ? modeInkActive : modeInkIdle,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        whiteSpace: 'nowrap',
                        transition: 'color 180ms ease',
                      }}
                    >
                      {t(m.labelKey, undefined, m.fallbackLabel)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Action Bar: Gallery (44dp) · Signature Shutter (76dp) · Switch Lens (44dp) (`CameraControls.kt`) */}
        <div
          style={
            vertical
              ? {
                  width: 92,
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column-reverse',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 0',
                }
              : {
                  width: '100%',
                  maxWidth: 440,
                  height: 92,
                  padding: '0 22px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }
          }
        >
          <button
            type="button"
            className="cam-tonal-btn"
            data-testid="camera-gallery"
            title={
              mode === 'SCAN'
                ? t('camera.pick_image', undefined, '选取图片')
                : t('camera.gallery', undefined, '相册')
            }
            onClick={() => {
              if (mode === 'SCAN') {
                scanImageInputRef.current?.click();
              } else {
                navigate({ name: 'album' });
              }
            }}
            style={{ overflow: 'hidden', padding: 0 }}
          >
            {mode === 'SCAN' ? (
              <SymbolIcon name="image" size={22} />
            ) : lastThumbUrl ? (
              <img
                src={lastThumbUrl}
                alt={t('camera.gallery', undefined, '相册')}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <SymbolIcon name="photo_library" size={22} />
            )}
          </button>

          {mode === 'VIDEO' ? (
            <button
              type="button"
              ref={mainShutterRef}
              data-testid="camera-video-shutter"
              aria-label={
                recording
                  ? t('camera.stop_video', undefined, '停止录像')
                  : t('camera.start_video', undefined, '开始录像')
              }
              className={`cam-shutter-video ${layout.overlay ? 'is-overlay' : ''} ${recording ? 'is-recording' : ''}`}
              onClick={triggerShutter}
            >
              <span className="cam-shutter-video-dot" />
            </button>
          ) : mode === 'SCAN' ? (
            <div
              style={{
                width: 76,
                height: 76,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: modeInkIdle,
              }}
            >
              <SymbolIcon name="qr_code_scanner" size={32} />
            </div>
          ) : (
            <button
              type="button"
              ref={mainShutterRef}
              data-testid="camera-shutter"
              aria-label={
                countdown !== null
                  ? t('camera.cancel_timer', undefined, '取消倒计时')
                  : t('camera.take_photo', undefined, '拍照')
              }
              title={t('camera.shutter_hint', undefined, '点按拍照，拖出临时快门')}
              className={`cam-shutter-photo ${layout.overlay ? 'is-overlay' : ''}`}
              onClick={triggerShutter}
              onPointerDown={beginShutterPointer}
            >
              <SymbolIcon name={countdown !== null ? 'timer_off' : 'photo_camera'} size={32} />
            </button>
          )}

          <button
            type="button"
            className="cam-tonal-btn"
            data-testid="camera-flip"
            title={t('camera.switch_lens', undefined, '切换镜头')}
            onClick={() => {
              setFacing((f) => (f === 'user' ? 'environment' : 'user'));
              haptic(10);
            }}
          >
            <SymbolIcon name="cameraswitch" size={22} />
          </button>
        </div>
      </div>
      </div>

      {/* 8. Draggable Floating Temporary Shutter (`CameraFloatingShutter.kt`) */}
      {floatShutter && mode !== 'VIDEO' && mode !== 'SCAN' && !toolsOpen && (
        <button
          type="button"
          data-testid="camera-floating-shutter"
          aria-label={t('camera.temporary_shutter', undefined, '临时快门')}
          title={t('camera.temp_shutter_hint', undefined, '点按拍照，拖回快门键收回')}
          className="cam-shutter-photo is-overlay"
          onPointerDown={beginFloatShutterPointer}
          style={{
            position: 'fixed',
            left: floatShutter.x,
            top: floatShutter.y,
            width: 60,
            height: 60,
            borderRadius: 30,
            transform: `translate(-50%, -50%) scale(${floatHoverDock ? 0.78 : 1})`,
            opacity: floatDimmed ? 0.5 : 1,
            zIndex: 45,
            boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
            transition: 'opacity 160ms ease, transform 115ms ease, border-radius 130ms ease',
          }}
        >
          <SymbolIcon name={countdown !== null ? 'timer_off' : 'photo_camera'} size={26} />
        </button>
      )}

      {/* 9. Native Camera Settings Bottom Sheet with smooth enter/exit & swipe-down dismiss (`CameraSettingsPanel.kt`) */}
      {settingsMounted && (
        <div
          className={`cam-settings-scrim ${settingsVisible ? 'is-open' : ''}`}
          onClick={() => setSettingsOpen(false)}
          data-testid="camera-settings-sheet"
        >
          <div
            className="cam-settings-sheet"
            onClick={(e) => e.stopPropagation()}
            style={
              settingsDragY > 0
                ? { transform: `translateY(${settingsDragY}px)`, transition: 'none' }
                : undefined
            }
          >
            <div
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                settingsDragRef.current = { startY: e.clientY, dragging: true };
              }}
              onPointerMove={(e) => {
                if (!settingsDragRef.current?.dragging) return;
                const dy = Math.max(0, e.clientY - settingsDragRef.current.startY);
                setSettingsDragY(dy);
              }}
              onPointerUp={(e) => {
                if (!settingsDragRef.current?.dragging) return;
                const dy = e.clientY - settingsDragRef.current.startY;
                settingsDragRef.current = null;
                if (dy > 72) {
                  setSettingsDragY(0);
                  setSettingsOpen(false);
                } else {
                  setSettingsDragY(0);
                }
              }}
              onPointerCancel={() => {
                settingsDragRef.current = null;
                setSettingsDragY(0);
              }}
              style={{
                display: 'flex',
                justifyContent: 'center',
                padding: '6px 0 8px',
                cursor: 'grab',
                touchAction: 'none',
              }}
            >
              <span
                style={{
                  width: 32,
                  height: 4,
                  borderRadius: 999,
                  background: 'var(--md-sys-color-outline-variant)',
                }}
              />
            </div>

            {settingsPage === 'watermark' ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="plain-icon-btn"
                    data-testid="camera-watermark-back"
                    aria-label={t('camera.back_settings', undefined, '返回相机设置')}
                    style={{ width: 38, height: 38, marginLeft: -6 }}
                    onClick={() => {
                      haptic(6);
                      setSettingsPage('grid');
                    }}
                  >
                    <SymbolIcon name="arrow_back" size={22} />
                  </button>
                  <span style={{ fontSize: 20, fontWeight: 'var(--kigtts-weight-semibold)' }}>
                    {t('camera.frame_watermark', undefined, '边框水印')}
                  </span>
                </div>

                <WatermarkPickerContent
                  layout="row"
                  value={watermark}
                  onChange={(next) => {
                    haptic(8);
                    setWatermark(next);
                    updatePersisted((p) => ({ ...p, camera: { ...p.camera, watermark: next } }));
                  }}
                />
              </>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <SymbolIcon name="tune" size={22} />
                  <span style={{ fontSize: 20, fontWeight: 'var(--kigtts-weight-semibold)' }}>
                    {t('camera.settings', undefined, '相机设置')}
                  </span>
                </div>

                <div className="cam-settings-grid">
                  {settingTiles.map((tile, idx) => {
                    const isFullRow =
                      settingTiles.length % 3 === 1 && idx === settingTiles.length - 1;
                    const row = Math.floor(idx / 3);
                    const col = idx % 3;
                    const totalRows = Math.ceil(settingTiles.length / 3);
                    const cornerClasses = isFullRow
                      ? 'is-bl is-br'
                      : [
                          row === 0 && col === 0 ? 'is-tl' : '',
                          row === 0 && col === 2 ? 'is-tr' : '',
                          row === totalRows - 1 && col === 0 ? 'is-bl' : '',
                          row === totalRows - 1 && col === 2 ? 'is-br' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        data-testid={`cam-setting-tile-${tile.id}`}
                        className={`cam-setting-tile ${cornerClasses}`}
                        style={
                          isFullRow
                            ? {
                                gridColumn: '1 / -1',
                                flexDirection: 'row',
                                justifyContent: 'center',
                                gap: 10,
                                padding: '13px 16px',
                              }
                            : undefined
                        }
                        onClick={tile.onClick}
                      >
                        <SymbolIcon
                          name={tile.icon}
                          size={isFullRow ? 22 : 26}
                          style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                        />
                        <span style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-semibold)', lineHeight: 1.2 }}>
                          {tile.title}
                        </span>
                        <span
                          style={{
                            fontSize: 12,
                            color: 'var(--md-sys-color-on-surface-variant)',
                            lineHeight: 1.2,
                          }}
                        >
                          {tile.value}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Expression Stickers Manager & Custom Editor Modal */}
      <CameraExpressionManagerModal
        open={expressionManagerOpen}
        effects={expressionCatalog}
        selectedId={expressionId}
        t={t}
        onClose={() => setExpressionManagerOpen(false)}
        onApply={handleSelectExpression}
        onSaveEffect={handleSaveCustomExpression}
        onDeleteEffect={handleDeleteCustomExpression}
        onImportPack={handleImportExpressionPack}
        showToast={showToast}
      />

      {/* Scan Result Dialog */}
      <ModalDialog
        open={scanResult !== null}
        title={t('camera.scan_result_title', undefined, '扫码结果')}
        onClose={() => setScanResult(null)}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              onClick={() => {
                if (scanResult) {
                  navigator.clipboard?.writeText(scanResult);
                  showToast(t('common.copied', undefined, '已复制'));
                }
              }}
            >
              {t('action.copy', undefined, '复制')}
            </button>
            {scanResult && /^https?:\/\//i.test(scanResult) && (
              <button
                type="button"
                className="m3e-btn m3e-btn-filled"
                onClick={() => window.open(scanResult, '_blank', 'noopener,noreferrer')}
              >
                {t('camera.open_link', undefined, '打开链接')}
              </button>
            )}
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setScanResult(null)}>
              {t('action.close', undefined, '关闭')}
            </button>
          </>
        }
      >
        <div style={{ wordBreak: 'break-all', fontSize: 14.5, lineHeight: 1.5 }}>{scanResult}</div>
      </ModalDialog>
    </div>
  );
};
