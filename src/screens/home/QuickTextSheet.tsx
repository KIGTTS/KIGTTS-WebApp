import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { CategoryItem, QuickPhrase } from '../../types/app';
import { SymbolIcon } from '../../components/BrandMark';
import { PopupMenu } from '../../components/M3Controls';
import { useReorder } from '../../components/useReorder';
import { hexLuminance } from '../../theme/colorEngine';
import type { VoiceHoldAnchor } from './VoiceInputOverlay';
import {
  createLandscapePanelGeometry,
  createPortraitPanelGeometry,
  HOME_PANEL_SIZES,
  LANDSCAPE_PANEL_SIZES,
  quickPhraseColumns,
} from './panelGeometry';

const { COLLAPSED: COLLAPSED_H, PEEK: PEEK_H, ROW_HEIGHT } = HOME_PANEL_SIZES;
const { COLLAPSED: COLLAPSED_W, CHROME: LANDSCAPE_CHROME } = LANDSCAPE_PANEL_SIZES;

/** Exact port of Android `QuickPageKeys.kt` `quickPageDistance()` (counts whole tiles without skipping an oversized tile). */
export function quickPageDistance(viewport: number, item: number, spacing: number): number {
  if (viewport <= 0 || item <= 0) return 0;
  if (viewport < item) return viewport;
  const stride = item + spacing;
  return Math.floor((viewport + spacing) / stride) * stride;
}

/** Exact port of Android `QuickPageKeys.kt` `QuickPageCapsule()` (horizontal in portrait chrome, vertical in landscape chrome). */
const QuickPageCapsule = React.memo<{
  capsuleRef?: React.RefObject<HTMLDivElement | null>;
  groups: boolean;
  vertical: boolean;
  ink: boolean;
  canBack: boolean;
  canForward: boolean;
  backLabel: string;
  forwardLabel: string;
  onStep: (step: -1 | 1) => void;
  style?: React.CSSProperties;
}>(({
  capsuleRef,
  groups,
  vertical,
  ink,
  canBack,
  canForward,
  backLabel,
  forwardLabel,
  onStep,
  style,
}) => {
  const backIcon = groups ? 'chevron_left' : 'expand_less';
  const forwardIcon = groups ? 'chevron_right' : 'expand_more';
  return (
    <div
      ref={capsuleRef}
      className={`quick-page-capsule ${vertical ? 'is-vertical' : ''}`}
      data-testid={groups ? 'quick-group-keys' : 'quick-page-keys'}
      style={style}
    >
      <button
        type="button"
        className={`quick-page-btn ${!canBack ? 'is-disabled' : ''}`}
        aria-label={backLabel}
        title={backLabel}
        disabled={!canBack}
        onClick={() => onStep(-1)}
      >
        <SymbolIcon
          name={backIcon}
          size={ink && !canBack ? 16 : 22}
          className={`quick-page-icon ${!canBack ? 'is-disabled' : ''}`}
          style={{
            opacity: ink || canBack ? 1 : 0.38,
            transition: ink ? 'none' : 'opacity 140ms ease',
          }}
        />
      </button>
      <button
        type="button"
        className={`quick-page-btn ${!canForward ? 'is-disabled' : ''}`}
        aria-label={forwardLabel}
        title={forwardLabel}
        disabled={!canForward}
        onClick={() => onStep(1)}
      >
        <SymbolIcon
          name={forwardIcon}
          size={ink && !canForward ? 16 : 22}
          className={`quick-page-icon ${!canForward ? 'is-disabled' : ''}`}
          style={{
            opacity: ink || canForward ? 1 : 0.38,
            transition: ink ? 'none' : 'opacity 140ms ease',
          }}
        />
      </button>
    </div>
  );
});

function resolveConnectedTileCorners(
  idx: number,
  total: number,
  cols: number,
  singleRow: boolean,
  pressedIdx: number | null,
  ink: boolean,
  outerPx = 20,
  innerPx = 5,
): string {
  let hasAbove = false;
  let hasBelow = false;
  let hasStart = false;
  let hasEnd = false;
  let neighborPressed = false;

  if (singleRow) {
    hasStart = idx > 0;
    hasEnd = idx < total - 1;
    neighborPressed =
      pressedIdx !== null && (pressedIdx === idx - 1 || pressedIdx === idx + 1);
  } else {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rows = Math.ceil(total / cols);
    hasAbove = row > 0;
    hasBelow = row < rows - 1 && idx + cols < total;
    hasStart = col > 0;
    hasEnd = col < cols - 1 && idx + 1 < total;
    if (pressedIdx !== null && pressedIdx !== idx) {
      const pRow = Math.floor(pressedIdx / cols);
      const pCol = pressedIdx % cols;
      neighborPressed = Math.abs(pRow - row) + Math.abs(pCol - col) === 1;
    }
  }

  const pressed = !ink && pressedIdx === idx;
  const nearPressed = !ink && neighborPressed;

  const corner = (connected: boolean) => {
    if (ink) return connected ? innerPx : outerPx;
    if (pressed) return Math.max(4, connected ? 4 : Math.round(outerPx * 0.45));
    if (nearPressed) return Math.max(4, connected ? Math.round(innerPx * 0.55) : Math.round(outerPx * 0.8));
    return connected ? innerPx : outerPx;
  };

  const tl = corner(hasStart || hasAbove);
  const tr = corner(hasEnd || hasAbove);
  const br = corner(hasEnd || hasBelow);
  const bl = corner(hasStart || hasBelow);
  return `${tl}px ${tr}px ${br}px ${bl}px`;
}

function resolveTabCorners(
  idx: number,
  total: number,
  selected: boolean,
  pressedIdx: number | null,
  ink: boolean,
): string {
  if (selected) return '16px';
  const hasStart = idx > 0;
  const hasEnd = idx < total - 1;
  const pressed = !ink && pressedIdx === idx;
  const neighborPressed =
    !ink && pressedIdx !== null && (pressedIdx === idx - 1 || pressedIdx === idx + 1);
  const outer = 16;
  const inner = 5;
  const c = (connected: boolean) => {
    if (ink) return connected ? inner : outer;
    if (pressed) return Math.max(4, connected ? 4 : Math.round(outer * 0.45));
    if (neighborPressed) return Math.max(4, connected ? 4 : Math.round(outer * 0.8));
    return connected ? inner : outer;
  };
  const left = c(hasStart);
  const right = c(hasEnd);
  return `${left}px ${right}px ${right}px ${left}px`;
}

interface ResolvedPhraseMeta {
  phrase: QuickPhrase;
  customBg: string | undefined;
  customFg: string | undefined;
  badgeIcon: string | null;
  titleTrim: string;
  textTrim: string;
  showTwoLines: boolean;
}

/**
 * Memoized phrase grid/row subtree with zero-rerender direct-DOM press-morph.
 * Keeps DOM nodes mounted when morphing between 1-row peek and multi-row grid.
 */
const QuickPhraseList = React.memo<{
  items: ResolvedPhraseMeta[];
  gridCols: number;
  singleRow: boolean;
  ink: boolean;
  cornerOuter: number;
  cornerInner: number;
  hiddenKey: string | null;
  scrollRef: React.Ref<HTMLDivElement>;
  registerItem: (key: string) => (el: HTMLElement | null) => void;
  onStartReorder: (id: string, e: React.PointerEvent<HTMLButtonElement>) => void;
  onTileClick: (phrase: QuickPhrase) => void;
  onTileContextMenu: (phrase: QuickPhrase, x: number, y: number) => void;
  onEditQuickTexts: () => void;
}>(({
  items,
  gridCols,
  singleRow,
  ink,
  cornerOuter,
  cornerInner,
  hiddenKey,
  scrollRef,
  registerItem,
  onStartReorder,
  onTileClick,
  onTileContextMenu,
  onEditQuickTexts,
}) => {
  const { t } = useI18n();
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const pressedIdxRef = useRef<number | null>(null);

  // Direct-DOM corner morph on ONLY the pressed tile + its immediate neighbors (<= 5 DOM nodes, 0 React re-renders)
  const applyPressedNeighbors = useCallback(
    (nextPressed: number | null) => {
      if (ink) return;
      const wrap = listWrapRef.current;
      if (!wrap) return;
      const prevPressed = pressedIdxRef.current;
      if (prevPressed === nextPressed) return;
      pressedIdxRef.current = nextPressed;

      const total = items.length;
      const touched = new Set<number>();
      const addWithNeighbors = (idx: number | null) => {
        if (idx === null || idx < 0 || idx >= total) return;
        touched.add(idx);
        if (singleRow) {
          if (idx > 0) touched.add(idx - 1);
          if (idx + 1 < total) touched.add(idx + 1);
        } else {
          const col = idx % gridCols;
          if (col > 0) touched.add(idx - 1);
          if (col + 1 < gridCols && idx + 1 < total) touched.add(idx + 1);
          if (idx - gridCols >= 0) touched.add(idx - gridCols);
          if (idx + gridCols < total) touched.add(idx + gridCols);
        }
      };
      addWithNeighbors(prevPressed);
      addWithNeighbors(nextPressed);

      const children = wrap.children;
      for (const idx of touched) {
        const el = children[idx] as HTMLElement | undefined;
        if (!el) continue;
        el.style.borderRadius = resolveConnectedTileCorners(
          idx,
          total,
          gridCols,
          singleRow,
          nextPressed,
          ink,
          cornerOuter,
          cornerInner,
        );
      }
    },
    [items.length, gridCols, singleRow, ink, cornerOuter, cornerInner],
  );

  // Reset pressed ref if layout topology changes OR when a drag-reorder lifts a card
  useEffect(() => {
    pressedIdxRef.current = null;
  }, [items.length, gridCols, singleRow]);

  useEffect(() => {
    if (hiddenKey !== null) {
      applyPressedNeighbors(null);
    }
  }, [hiddenKey, applyPressedNeighbors]);

  return (
    <div
      ref={scrollRef}
      className="quick-phrases-scroll"
      style={{
        overflowY: singleRow ? 'hidden' : 'auto',
        overflowX: singleRow ? 'auto' : 'hidden',
      }}
    >
      {items.length === 0 ? (
        <div
          style={{
            height: '100%',
            minHeight: 72,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            color: 'var(--md-sys-color-on-surface-variant)',
            fontSize: 13.5,
          }}
        >
          <span>{t('quick.group_empty', undefined, '此分组暂无快捷文本')}</span>
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
            onClick={onEditQuickTexts}
          >
            {t('quick.go_add', undefined, '去添加')}
          </button>
        </div>
      ) : (
        <div
          ref={listWrapRef}
          className={singleRow ? 'quick-phrases-row' : 'quick-phrases-grid'}
          style={singleRow ? undefined : { gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
        >
          {items.map((meta, idx) => {
            const { phrase, customBg, customFg, badgeIcon, titleTrim, textTrim, showTwoLines } = meta;
            const hiddenSlot = hiddenKey === phrase.id;
            return (
              <button
                key={phrase.id}
                ref={registerItem(phrase.id)}
                type="button"
                className="phrase-tile"
                style={{
                  borderRadius: resolveConnectedTileCorners(
                    idx,
                    items.length,
                    gridCols,
                    singleRow,
                    null,
                    ink,
                    cornerOuter,
                    cornerInner,
                  ),
                  height: singleRow ? '100%' : ROW_HEIGHT,
                  width: singleRow ? 164 : '100%',
                  flexShrink: 0,
                  background: customBg,
                  color: customFg,
                  visibility: hiddenSlot ? 'hidden' : 'visible',
                  pointerEvents: hiddenSlot ? 'none' : undefined,
                }}
                onPointerDown={(e) => {
                  applyPressedNeighbors(idx);
                  onStartReorder(phrase.id, e);
                }}
                onPointerUp={() => applyPressedNeighbors(null)}
                onPointerLeave={() => {
                  if (pressedIdxRef.current === idx) applyPressedNeighbors(null);
                }}
                onPointerCancel={() => applyPressedNeighbors(null)}
                onClick={() => onTileClick(phrase)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onTileContextMenu(phrase, e.clientX, e.clientY);
                }}
              >
                <div
                  className="phrase-tile-title"
                  style={{ WebkitLineClamp: showTwoLines ? 1 : 2 }}
                >
                  {titleTrim || textTrim}
                </div>
                {showTwoLines && <div className="phrase-tile-sub">{textTrim}</div>}
                {badgeIcon && (
                  <span
                    style={{
                      position: 'absolute',
                      right: 8,
                      bottom: 6,
                      opacity: 0.65,
                      display: 'inline-flex',
                    }}
                  >
                    <SymbolIcon name={badgeIcon} size={15} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

/**
 * Memoized category tab strip with zero-rerender direct-DOM press-morph & native long-press drag-reorder.
 */
const QuickCategoryTabs = React.memo<{
  categories: CategoryItem[];
  selectedCat: string;
  ink: boolean;
  reducedMotion: boolean;
  initialOpacity: number;
  hiddenKey: string | null;
  tabsRef: React.RefObject<HTMLDivElement | null>;
  registerItem: (key: string) => (el: HTMLElement | null) => void;
  onStartReorder: (name: string, e: React.PointerEvent<HTMLButtonElement>) => void;
  shouldSuppressClick: () => boolean;
  onSelectCategory: (name: string) => void;
}>(({
  categories,
  selectedCat,
  ink,
  reducedMotion,
  initialOpacity,
  hiddenKey,
  tabsRef,
  registerItem,
  onStartReorder,
  shouldSuppressClick,
  onSelectCategory,
}) => {
  const pressedIdxRef = useRef<number | null>(null);

  const applyPressedTab = useCallback(
    (nextPressed: number | null) => {
      if (ink) return;
      const bar = tabsRef.current;
      if (!bar) return;
      const prevPressed = pressedIdxRef.current;
      if (prevPressed === nextPressed) return;
      pressedIdxRef.current = nextPressed;

      const total = categories.length;
      const touched = new Set<number>();
      const add = (idx: number | null) => {
        if (idx === null || idx < 0 || idx >= total) return;
        touched.add(idx);
        if (idx > 0) touched.add(idx - 1);
        if (idx + 1 < total) touched.add(idx + 1);
      };
      add(prevPressed);
      add(nextPressed);

      const children = bar.children;
      for (const idx of touched) {
        const el = children[idx] as HTMLElement | undefined;
        if (!el) continue;
        const active = categories[idx]?.name === selectedCat;
        el.style.borderRadius = resolveTabCorners(idx, total, active, nextPressed, ink);
      }
    },
    [categories, selectedCat, ink, tabsRef],
  );

  useEffect(() => {
    pressedIdxRef.current = null;
  }, [categories.length, selectedCat]);

  useEffect(() => {
    if (hiddenKey !== null) {
      applyPressedTab(null);
    }
  }, [hiddenKey, applyPressedTab]);

  // Keep active category tab visible when switching groups via swipe or page keys (`CategoryTabs.kt:60-64`)
  useEffect(() => {
    const bar = tabsRef.current;
    if (!bar) return;
    const idx = categories.findIndex((c) => c.name === selectedCat);
    if (idx < 0) return;
    const btn = bar.children[idx] as HTMLElement | undefined;
    if (!btn) return;
    const left = btn.offsetLeft;
    const right = left + btn.offsetWidth;
    const viewLeft = bar.scrollLeft;
    const viewRight = viewLeft + bar.clientWidth;
    if (left < viewLeft || right > viewRight) {
      const target = Math.max(0, left - (bar.clientWidth - btn.offsetWidth) / 2);
      bar.scrollTo({ left: target, behavior: ink || reducedMotion ? 'auto' : 'smooth' });
    }
  }, [categories, selectedCat, ink, reducedMotion, tabsRef]);

  return (
    <div ref={tabsRef} className="cat-tabs-bar" data-no-home-swipe="true" style={{ opacity: initialOpacity }}>
      {categories.map((cat, idx) => {
        const active = cat.name === selectedCat;
        const hiddenTab = hiddenKey === cat.name;
        return (
          <button
            key={cat.name}
            ref={registerItem(cat.name)}
            type="button"
            className={`cat-tab-btn ${active ? 'is-active' : ''}`}
            style={{
              borderRadius: resolveTabCorners(idx, categories.length, active, null, ink),
              visibility: hiddenTab ? 'hidden' : 'visible',
              pointerEvents: hiddenTab ? 'none' : undefined,
            }}
            onPointerDown={(e) => {
              applyPressedTab(idx);
              onStartReorder(cat.name, e);
            }}
            onPointerUp={() => applyPressedTab(null)}
            onPointerLeave={() => {
              if (pressedIdxRef.current === idx) applyPressedTab(null);
            }}
            onPointerCancel={() => applyPressedTab(null)}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              if (shouldSuppressClick()) return;
              onSelectCategory(cat.name);
            }}
          >
            <SymbolIcon name={cat.icon || 'chat'} size={16} variant="symbol" filled={active} />
            <span>{cat.name}</span>
          </button>
        );
      })}
    </div>
  );
});

export const QuickTextSheet: React.FC<{
  landscape: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  height: number;
  setHeight: (h: number) => void;
  columns: number;
  setColumns: (cols: number) => void;
  availablePortraitHeight: number;
  availableLandscapeWidth: number;
  hasBackdrop: boolean;
  onEditQuickTexts: () => void;
  onCameraAction?: (longPress: boolean) => void;
  onStartVoiceInputHold?: (anchor: VoiceHoldAnchor) => void;
}> = React.memo(({
  landscape,
  open,
  setOpen,
  height,
  setHeight,
  columns,
  setColumns,
  availablePortraitHeight,
  availableLandscapeWidth,
  hasBackdrop,
  onEditQuickTexts,
  onCameraAction,
  onStartVoiceInputHold,
}) => {
  const {
    persisted,
    updatePersisted,
    navigate,
    triggerPhrase,
    speakText,
    speechRecognitionSupported,
    continuousVoiceInput,
    endVoiceInput,
    showToast,
    haptic,
  } = useApp();
  const { t } = useI18n();

  // Direct-DOM refs for 60/120fps zero-React-rerender sheet drag & morph
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const chromeRef = useRef<HTMLDivElement | null>(null);
  const leftBtnRef = useRef<HTMLButtonElement | null>(null);
  const rightBtnRef = useRef<HTMLButtonElement | null>(null);
  const leftClosedIconRef = useRef<HTMLSpanElement | null>(null);
  const leftOpenIconRef = useRef<HTMLSpanElement | null>(null);
  const rightClosedIconRef = useRef<HTMLSpanElement | null>(null);
  const rightOpenIconRef = useRef<HTMLSpanElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const pillLabelRef = useRef<HTMLDivElement | null>(null);
  const contentPaneRef = useRef<HTMLDivElement | null>(null);
  const catTabsRef = useRef<HTMLDivElement | null>(null);
  const phraseScrollRef = useRef<HTMLDivElement | null>(null);
  const pageCapsuleRef = useRef<HTMLDivElement | null>(null);
  const groupCapsuleRef = useRef<HTMLDivElement | null>(null);
  const [phraseScrollEl, setPhraseScrollEl] = useState<HTMLDivElement | null>(null);
  const bindPhraseScrollRef = useCallback((el: HTMLDivElement | null) => {
    phraseScrollRef.current = el;
    setPhraseScrollEl((prev) => (prev === el ? prev : el));
  }, []);

  const [sheetInnerWidth, setSheetInnerWidth] = useState(372);
  const lastInnerWidthRef = useRef(372);
  const [contextPhrase, setContextPhrase] = useState<{ phrase: QuickPhrase; x: number; y: number } | null>(null);
  const lastContextPhraseRef = useRef<{ phrase: QuickPhrase; x: number; y: number } | null>(null);
  if (contextPhrase) lastContextPhraseRef.current = contextPhrase;

  // Only 2 low-frequency structural phase flags during active drag (at most 1-2 flips per drag instead of 60fps!)
  const [dragRevealContent, setDragRevealContent] = useState(false);
  const [dragSingleRow, setDragSingleRow] = useState<boolean | null>(null);
  const [dragCols, setDragCols] = useState<number | null>(null);

  const dragRevealRef = useRef(false);
  const dragSingleRowRef = useRef<boolean | null>(null);
  const dragColsRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const handlePressedRef = useRef(false);
  const liveExtentRef = useRef<number | null>(null);
  const pendingExtentRef = useRef<number | null>(null);
  const extentRafRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const dockLastTouchRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const suppressDragClickUntilRef = useRef(0);
  // Camera shortcut tap vs long-press tracker (`HomeCameraShortcut.kt`: tap = preferred, long-press = alternate)
  const camPressRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    longReady: boolean;
    timer: number | null;
  } | null>(null);
  const camLongHandledUntilRef = useRef(0);

  const clearCamPress = useCallback(() => {
    const cur = camPressRef.current;
    if (cur?.timer) window.clearTimeout(cur.timer);
    camPressRef.current = null;
  }, []);

  const startCamPress = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (open) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearCamPress();
      const timer = window.setTimeout(() => {
        if (camPressRef.current && camPressRef.current.pointerId === e.pointerId) {
          camPressRef.current.longReady = true;
          haptic(18);
        }
      }, 450);
      camPressRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        longReady: false,
        timer,
      };
    },
    [open, clearCamPress, haptic],
  );

  const moveCamPress = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const cur = camPressRef.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      if (Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 14) {
        clearCamPress();
      }
    },
    [clearCamPress],
  );

  const dispatchCamAction = useCallback(
    (longPress: boolean) => {
      if (onCameraAction) onCameraAction(longPress);
      else navigate({ name: 'camera' });
    },
    [onCameraAction, navigate],
  );

  // Keep `touchend` clean: let the subsequent `click` event dispatch BOTH tap & long-press synchronously,
  // because iOS Safari / Standalone PWA only grants `<input type="file">.click()` activation inside `click`!
  const finishCamTouchEnd = useCallback(() => {
    // No-op: `handleCamClick` consumes `camPressRef.current.longReady` inside `click` (and `handleCamContextMenu`
    // covers Android browsers that emit `contextmenu` instead of `click` on long press).
  }, []);

  const handleCamClick = useCallback(
    (openAction: () => void) => {
      haptic(10);
      if (open) {
        clearCamPress();
        openAction();
        return;
      }
      if (performance.now() < camLongHandledUntilRef.current) {
        clearCamPress();
        return;
      }
      const wasLong = Boolean(camPressRef.current?.longReady);
      clearCamPress();
      dispatchCamAction(wasLong);
    },
    [haptic, open, clearCamPress, dispatchCamAction],
  );

  const handleCamContextMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (open) return;
      e.preventDefault();
      if (performance.now() < camLongHandledUntilRef.current) return;
      clearCamPress();
      camLongHandledUntilRef.current = performance.now() + 450;
      haptic(18);
      dispatchCamAction(true);
    },
    [open, clearCamPress, haptic, dispatchCamAction],
  );

  const dragRef = useRef<{
    pointerId: number;
    startCoord: number;
    startExtent: number;
    startedClosed: boolean;
    lastCoord: number;
    lastTime: number;
    velocityPxPerSec: number;
    lastAnchor: number;
    moved: boolean;
    longPressed: boolean;
  } | null>(null);

  // Exact 1.0.2 stepped snap geometries
  const portraitGeo = useMemo(
    () => createPortraitPanelGeometry(availablePortraitHeight),
    [availablePortraitHeight],
  );
  const landscapeGeo = useMemo(
    () => createLandscapePanelGeometry(availableLandscapeWidth),
    [availableLandscapeWidth],
  );

  const ink = persisted.theme.inkScreen;
  const cornerOuter =
    persisted.theme.cornerLevel === 'SMALL' ? 8 : persisted.theme.cornerLevel === 'MEDIUM' ? 14 : 20;
  const cornerInner = Math.max(4, Math.min(cornerOuter, Math.round(cornerOuter * 0.25)));

  const selectedCat = persisted.selectedCategory || persisted.categories[0]?.name || '';
  const visiblePhrases = useMemo(
    () => persisted.phrases.filter((p) => p.category === selectedCat),
    [persisted.phrases, selectedCat],
  );

  const resolvedPhraseMeta = useMemo<ResolvedPhraseMeta[]>(
    () =>
      visiblePhrases.map((phrase) => {
        const customBg = !ink && phrase.colorMode === 'CUSTOM' ? phrase.color : undefined;
        const customFg = customBg
          ? hexLuminance(customBg) > 0.42
            ? '#1A1C1C'
            : '#FFFFFF'
          : undefined;
        const badgeIcon =
          phrase.type === 'MEDIA'
            ? 'image'
            : phrase.type === 'AUDIO'
              ? 'graphic_eq'
              : phrase.type === 'PAGE'
                ? 'public'
                : null;
        const titleTrim = phrase.title.trim();
        const textTrim = phrase.text.trim();
        const showTwoLines =
          titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;
        return { phrase, customBg, customFg, badgeIcon, titleTrim, textTrim, showTwoLines };
      }),
    [visiblePhrases, ink],
  );

  // Target settled extents snapped strictly to stepped anchors
  const settledPortraitH = open
    ? portraitGeo.nearest(Math.max(PEEK_H, Math.min(portraitGeo.maximum, height)))
    : COLLAPSED_H;
  const settledLandscapeW = open
    ? landscapeGeo.widthFor(Math.max(1, Math.min(landscapeGeo.maximumColumns, columns)))
    : COLLAPSED_W;

  const settledProgress = landscape
    ? Math.min(
        1,
        Math.max(
          0,
          (settledLandscapeW - COLLAPSED_W) / Math.max(1, landscapeGeo.widthFor(1) - COLLAPSED_W),
        ),
      )
    : Math.min(1, Math.max(0, (settledPortraitH - COLLAPSED_H) / (PEEK_H - COLLAPSED_H)));

  const settledCatOpacity = landscape
    ? Math.min(
        1,
        Math.max(0, (settledLandscapeW - 136) / Math.max(1, landscapeGeo.widthFor(1) - 136)),
      )
    : Math.min(1, Math.max(0, (settledPortraitH - 96) / (PEEK_H - 96)));

  const hasPortraitContent = !landscape && (open || dragRevealContent);
  const hasLandscapeContent = landscape && (open || dragRevealContent);
  const singleRow = !landscape && (dragSingleRow !== null ? dragSingleRow : settledPortraitH <= 192);
  const reducedMotion = persisted.subtitleAppearance.reducedMotion;
  const [settledSingleRow, setSettledSingleRow] = useState(singleRow);
  const modeCrossfadeActive = !landscape && !ink && !reducedMotion && settledSingleRow !== singleRow;

  useEffect(() => {
    if (settledSingleRow === singleRow) return;
    if (landscape || ink || reducedMotion) {
      setSettledSingleRow(singleRow);
      return;
    }
    const timer = window.setTimeout(() => setSettledSingleRow(singleRow), 185);
    return () => window.clearTimeout(timer);
  }, [singleRow, settledSingleRow, landscape, ink, reducedMotion]);

  const noopRegisterItem = useCallback((_key: string) => (_el: HTMLElement | null) => {}, []);
  const noopScrollRef = useRef<HTMLDivElement | null>(null);
  const noopStartReorder = useCallback((_id: string, _e: React.PointerEvent<HTMLButtonElement>) => {}, []);

  // Category swipe pager (`CategoryContentMotion.kt`: horizontal in multi-row grid, vertical in single-row strip)
  const activeModeLayerRef = useRef<HTMLDivElement | null>(null);
  const catOrder = useMemo(() => persisted.categories.map((c) => c.name), [persisted.categories]);
  const activeCatIdx = Math.max(0, catOrder.indexOf(selectedCat));
  const [catSlide, setCatSlide] = useState<{ axis: 'x' | 'y'; dir: 1 | -1; rev: number } | null>(null);
  const catSlideTimerRef = useRef<number | null>(null);
  const catSwipeSuppressClickUntilRef = useRef(0);
  const catSwipeRef = useRef<{
    pointerId: number;
    axis: 'x' | 'y';
    startX: number;
    startY: number;
    lastCoord: number;
    lastTime: number;
    velocity: number;
    locked: boolean;
    deltaPx: number;
  } | null>(null);

  useEffect(
    () => () => {
      if (catSlideTimerRef.current !== null) window.clearTimeout(catSlideTimerRef.current);
    },
    [],
  );

  const triggerCategorySlide = useCallback(
    (nextName: string, explicitDir?: 1 | -1) => {
      if (nextName === selectedCat) return;
      const curIdx = catOrder.indexOf(selectedCat);
      const nextIdx = catOrder.indexOf(nextName);
      const dir: 1 | -1 = explicitDir ?? (nextIdx >= curIdx ? 1 : -1);
      if (!ink && !reducedMotion) {
        if (catSlideTimerRef.current !== null) window.clearTimeout(catSlideTimerRef.current);
        setCatSlide((prev) => ({ axis: singleRow ? 'y' : 'x', dir, rev: (prev?.rev ?? 0) + 1 }));
        catSlideTimerRef.current = window.setTimeout(() => {
          catSlideTimerRef.current = null;
          setCatSlide(null);
        }, 240);
      } else {
        setCatSlide(null);
      }
      updatePersisted((prev) =>
        prev.selectedCategory === nextName ? prev : { ...prev, selectedCategory: nextName },
      );
    },
    [selectedCat, catOrder, ink, reducedMotion, singleRow, updatePersisted],
  );

  const resetCatLayerTransform = useCallback(
    (animate: boolean) => {
      const el = activeModeLayerRef.current;
      if (!el) return;
      if (animate && !ink && !reducedMotion) {
        el.style.transition = 'transform 200ms var(--kigtts-spring)';
        el.style.transform = 'translate3d(0, 0, 0)';
        window.setTimeout(() => {
          if (activeModeLayerRef.current) {
            activeModeLayerRef.current.style.transition = '';
            activeModeLayerRef.current.style.transform = '';
          }
        }, 210);
      } else {
        el.style.transition = '';
        el.style.transform = '';
      }
    },
    [ink, reducedMotion],
  );

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (catOrder.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isDraggingRef.current || document.documentElement.dataset.kigttsReordering === 'true') return;
    if (quickReorder.overlay) return;
    catSwipeRef.current = {
      pointerId: e.pointerId,
      axis: singleRow ? 'y' : 'x',
      startX: e.clientX,
      startY: e.clientY,
      lastCoord: singleRow ? e.clientY : e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      locked: false,
      deltaPx: 0,
    };
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = catSwipeRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    if (
      isDraggingRef.current ||
      document.documentElement.dataset.kigttsReordering === 'true' ||
      quickReorder.overlay
    ) {
      if (st.locked) resetCatLayerTransform(true);
      catSwipeRef.current = null;
      return;
    }

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const primary = st.axis === 'x' ? dx : dy;
    const cross = st.axis === 'x' ? dy : dx;
    const absPrimary = Math.abs(primary);
    const absCross = Math.abs(cross);

    if (!st.locked) {
      // Yield immediately to the card list's native scroll axis (vertical in grid, horizontal in single-row)
      if (absCross >= 12 && absCross > absPrimary * 1.15) {
        catSwipeRef.current = null;
        return;
      }
      if (absPrimary < 14 || absPrimary <= absCross * 1.25) {
        return;
      }
      st.locked = true;
      window.getSelection()?.removeAllRanges();
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    const coord = st.axis === 'x' ? e.clientX : e.clientY;
    st.velocity = st.velocity * 0.4 + ((coord - st.lastCoord) / dt) * 0.6;
    st.lastCoord = coord;
    st.lastTime = now;
    st.deltaPx = primary;

    const wantsPrev = primary > 0;
    const atEdge = (wantsPrev && activeCatIdx <= 0) || (!wantsPrev && activeCatIdx >= catOrder.length - 1);
    const visualShift = atEdge ? primary * 0.28 : primary * 0.68;

    const layer = activeModeLayerRef.current;
    if (layer && !ink && !reducedMotion) {
      layer.style.transition = 'none';
      layer.style.transform =
        st.axis === 'x'
          ? `translate3d(${visualShift.toFixed(1)}px, 0, 0)`
          : `translate3d(0, ${visualShift.toFixed(1)}px, 0)`;
    }
  };

  const finishStageSwipe = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const st = catSwipeRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    catSwipeRef.current = null;
    if (!st.locked) return;

    catSwipeSuppressClickUntilRef.current = performance.now() + 260;
    const primary = st.deltaPx;
    const absP = Math.abs(primary);
    const commitDist = st.axis === 'y' ? 30 : 48;
    const flick = absP >= 18 && Math.abs(st.velocity) >= 0.32 && Math.sign(st.velocity) === Math.sign(primary);
    const shouldSwitch = !cancelled && (absP >= commitDist || flick);
    const step = primary < 0 ? 1 : -1;
    const nextIdx = activeCatIdx + step;

    if (shouldSwitch && nextIdx >= 0 && nextIdx < catOrder.length) {
      resetCatLayerTransform(false);
      haptic(10);
      triggerCategorySlide(catOrder[nextIdx], step > 0 ? 1 : -1);
    } else {
      resetCatLayerTransform(true);
    }
  };

  const gridCols = landscape
    ? dragCols !== null
      ? dragCols
      : landscapeGeo.columnsAt(settledLandscapeW)
    : quickPhraseColumns(sheetInnerWidth);

  const setDraggingClasses = useCallback((active: boolean) => {
    const toggle = (el: HTMLElement | null) => el?.classList.toggle('is-dragging', active);
    toggle(sheetRef.current);
    toggle(chromeRef.current);
    toggle(leftBtnRef.current);
    toggle(rightBtnRef.current);
    toggle(pillRef.current);
    toggle(pageCapsuleRef.current);
    toggle(groupCapsuleRef.current);
    toggle(leftClosedIconRef.current);
    toggle(leftOpenIconRef.current);
    toggle(rightClosedIconRef.current);
    toggle(rightOpenIconRef.current);
    if (active) {
      document.documentElement.dataset.kigttsSheetDragging = 'true';
    } else {
      delete document.documentElement.dataset.kigttsSheetDragging;
    }
  }, []);

  const quickPageKeys = Boolean(persisted.feedback.quickPageKeys);
  const [pageEdges, setPageEdges] = useState<{ canBack: boolean; canForward: boolean }>({
    canBack: false,
    canForward: false,
  });
  const pageAnimRef = useRef<{ raf: number; target: number; axis: 'x' | 'y' } | null>(null);

  const cancelPageAnim = useCallback(() => {
    if (pageAnimRef.current !== null) {
      cancelAnimationFrame(pageAnimRef.current.raf);
      pageAnimRef.current = null;
    }
  }, []);

  useEffect(() => cancelPageAnim, [cancelPageAnim]);

  const syncPageEdges = useCallback(() => {
    const el = phraseScrollRef.current;
    if (!el || !quickPageKeys) {
      setPageEdges((prev) => (prev.canBack || prev.canForward ? { canBack: false, canForward: false } : prev));
      return;
    }
    const canBack = singleRow ? el.scrollLeft > 1 : el.scrollTop > 1;
    const canForward = singleRow
      ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setPageEdges((prev) =>
      prev.canBack === canBack && prev.canForward === canForward ? prev : { canBack, canForward },
    );
  }, [quickPageKeys, singleRow]);

  useEffect(() => {
    if (!quickPageKeys || !phraseScrollEl) {
      setPageEdges((prev) => (prev.canBack || prev.canForward ? { canBack: false, canForward: false } : prev));
      return;
    }
    syncPageEdges();
    const raf = requestAnimationFrame(syncPageEdges);
    phraseScrollEl.addEventListener('scroll', syncPageEdges, { passive: true });
    phraseScrollEl.addEventListener('pointerdown', cancelPageAnim, { passive: true });
    phraseScrollEl.addEventListener('wheel', cancelPageAnim, { passive: true });
    const ro = new ResizeObserver(syncPageEdges);
    ro.observe(phraseScrollEl);
    if (phraseScrollEl.firstElementChild) {
      ro.observe(phraseScrollEl.firstElementChild);
    }
    return () => {
      cancelAnimationFrame(raf);
      cancelPageAnim();
      phraseScrollEl.removeEventListener('scroll', syncPageEdges);
      phraseScrollEl.removeEventListener('pointerdown', cancelPageAnim);
      phraseScrollEl.removeEventListener('wheel', cancelPageAnim);
      ro.disconnect();
    };
  }, [
    quickPageKeys,
    phraseScrollEl,
    syncPageEdges,
    cancelPageAnim,
    visiblePhrases.length,
    gridCols,
    selectedCat,
    settledPortraitH,
    settledLandscapeW,
  ]);

  // Reset scroll offset to leading edge on group switch so page-up/down bounds stay crisp
  useEffect(() => {
    cancelPageAnim();
    const el = phraseScrollRef.current;
    if (!el) return;
    el.scrollLeft = 0;
    el.scrollTop = 0;
    syncPageEdges();
  }, [selectedCat, syncPageEdges, cancelPageAnim]);

  const handleQuickPageStep = useCallback(
    (step: -1 | 1) => {
      const el = phraseScrollRef.current;
      if (!el) return;
      const firstTile = el.querySelector<HTMLElement>('.phrase-tile');
      const itemSize = singleRow
        ? firstTile?.offsetWidth || 164
        : firstTile?.offsetHeight || ROW_HEIGHT;
      const cs = singleRow ? window.getComputedStyle(el) : null;
      const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
      const viewport = singleRow ? Math.max(0, el.clientWidth - padX) : el.clientHeight;
      const distance = quickPageDistance(viewport, itemSize, 4);
      if (distance <= 0) return;
      haptic(8);

      const axis: 'x' | 'y' = singleRow ? 'x' : 'y';
      const maxScroll = Math.max(0, singleRow ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight);
      const currentPos = singleRow ? el.scrollLeft : el.scrollTop;
      const basePos =
        pageAnimRef.current && pageAnimRef.current.axis === axis
          ? pageAnimRef.current.target
          : currentPos;
      const targetPos = Math.max(0, Math.min(maxScroll, basePos + step * distance));

      cancelPageAnim();
      if (ink || reducedMotion) {
        if (singleRow) el.scrollLeft = targetPos;
        else el.scrollTop = targetPos;
        syncPageEdges();
        return;
      }

      const startPos = currentPos;
      const delta = targetPos - startPos;
      if (Math.abs(delta) < 0.5) {
        syncPageEdges();
        return;
      }
      const durationMs = 200;
      const startTime = performance.now();
      const tick = (now: number) => {
        const tNorm = Math.min(1, (now - startTime) / durationMs);
        // Snappy cubic-out deceleration matching Compose animateScrollBy
        const eased = 1 - Math.pow(1 - tNorm, 3);
        const pos = startPos + delta * eased;
        if (singleRow) el.scrollLeft = pos;
        else el.scrollTop = pos;
        if (tNorm < 1) {
          pageAnimRef.current = { raf: requestAnimationFrame(tick), target: targetPos, axis };
        } else {
          pageAnimRef.current = null;
          syncPageEdges();
        }
      };
      pageAnimRef.current = { raf: requestAnimationFrame(tick), target: targetPos, axis };
    },
    [singleRow, haptic, ink, reducedMotion, cancelPageAnim, syncPageEdges],
  );

  const canPrevGroup = activeCatIdx > 0;
  const canNextGroup = activeCatIdx >= 0 && activeCatIdx < catOrder.length - 1;

  const handleQuickGroupStep = useCallback(
    (step: -1 | 1) => {
      const idx = catOrder.indexOf(selectedCat);
      if (idx < 0) return;
      const nextName = catOrder[idx + step];
      if (!nextName) return;
      haptic(8);
      triggerCategorySlide(nextName, step);
    },
    [catOrder, selectedCat, haptic, triggerCategorySlide],
  );

  const computePortraitCapsuleW = useCallback((p: number, innerW: number) => {
    const side = 48 - 16 * p;
    const free = Math.max(0, innerW - 2 * side - 24);
    const handleMin = 88 - 40 * p;
    return Math.round(Math.max(0, Math.min(72, (free - handleMin) / 2)) * p);
  }, []);

  const computeLandscapeCapsuleH = useCallback((p: number, chromeH: number) => {
    const side = 48 - 16 * p;
    return Math.round(Math.max(0, Math.min(72, (chromeH - 2 * side - 60) / 2)) * p);
  }, []);

  // Direct-DOM paint for every morphing element of the bottom/side dock (0 React re-renders per frame!)
  const applyExtentToDom = useCallback(
    (extent: number, pulling: boolean, isOpenHint?: boolean) => {
      const sheet = sheetRef.current;
      if (!sheet) return;

      const p = landscape
        ? Math.min(
            1,
            Math.max(
              0,
              (extent - COLLAPSED_W) / Math.max(1, landscapeGeo.widthFor(1) - COLLAPSED_W),
            ),
          )
        : Math.min(1, Math.max(0, (extent - COLLAPSED_H) / (PEEK_H - COLLAPSED_H)));

      const backdropShown = (isOpenHint ?? open) || p > 0.04;
      const sideSize = Math.round(48 - 16 * p);

      sheet.classList.toggle('is-open', backdropShown);
      if (landscape) {
        sheet.style.width = `${Math.round(extent)}px`;
        sheet.style.borderRadius = backdropShown
          ? 'var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home) var(--kigtts-corner-inner)'
          : 'var(--kigtts-corner-home)';
      } else {
        sheet.style.height = `${Math.round(extent)}px`;
        sheet.style.borderRadius = backdropShown
          ? 'var(--kigtts-corner-inner) var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home)'
          : 'var(--kigtts-corner-home)';
      }

      const chrome = chromeRef.current;
      if (chrome) {
        if (landscape) {
          chrome.style.width = `${Math.round(LANDSCAPE_CHROME + 24 * (1 - p))}px`;
        } else {
          chrome.style.height = `${Math.round(64 - 16 * p)}px`;
          chrome.style.marginTop = `${Math.round(((COLLAPSED_H - 64) / 2) * (1 - p))}px`;
        }
      }

      const sizePx = `${sideSize}px`;
      if (leftBtnRef.current) {
        leftBtnRef.current.style.width = sizePx;
        leftBtnRef.current.style.height = sizePx;
      }
      if (rightBtnRef.current) {
        rightBtnRef.current.style.width = sizePx;
        rightBtnRef.current.style.height = sizePx;
      }

      const closedOp = (1 - p).toFixed(3);
      const closedTf = `scale(${(1 - 0.18 * p).toFixed(3)})`;
      const openOp = p.toFixed(3);
      const openTf = `scale(${(0.82 + 0.18 * p).toFixed(3)})`;

      if (leftClosedIconRef.current) {
        leftClosedIconRef.current.style.opacity = closedOp;
        leftClosedIconRef.current.style.transform = closedTf;
      }
      if (leftOpenIconRef.current) {
        leftOpenIconRef.current.style.opacity = openOp;
        leftOpenIconRef.current.style.transform = openTf;
      }
      if (rightClosedIconRef.current) {
        rightClosedIconRef.current.style.opacity = closedOp;
        rightClosedIconRef.current.style.transform = closedTf;
      }
      if (rightOpenIconRef.current) {
        rightOpenIconRef.current.style.opacity = openOp;
        rightOpenIconRef.current.style.transform = openTf;
      }

      const pill = pillRef.current;
      if (pill) {
        const closedPressed = !ink && handlePressedRef.current && !(isOpenHint ?? open) && !isDraggingRef.current;
        pill.classList.toggle('is-pressed-closed', !landscape && closedPressed);
        if (landscape) {
          const pillW = Math.max(
            2,
            Math.round(closedPressed ? 44 : 48 - 44 * p + (pulling && !ink ? 3 * p : 0)),
          );
          const pillLen = pulling && !ink ? 88 : 76;
          const pillH = Math.round(160 * (1 - p) + pillLen * p);
          const pillR = Math.max(0, Math.round(closedPressed ? 8 : 24 - 22 * p));
          pill.style.width = `${pillW}px`;
          pill.style.height = `${pillH}px`;
          pill.style.borderRadius = `${pillR}px`;
        } else {
          const pillH = Math.round(48 - 43 * p + (pulling && !ink ? 2 * p : 0));
          const pillR = Math.round(24 - 21.5 * p);
          const gripW = pulling && !ink ? 88 : 76;
          pill.style.width =
            p <= 0.01
              ? '100%'
              : p >= 0.99
                ? `${gripW}px`
                : `calc(${((1 - p) * 100).toFixed(2)}% + ${Math.round(gripW * p)}px)`;
          pill.style.height = `${pillH}px`;
          pill.style.borderRadius = `${pillR}px`;
        }
      }

      if (pillLabelRef.current) {
        const labelOp = Math.max(0, 1 - p * (landscape ? 1.4 : 1.45));
        pillLabelRef.current.style.opacity = labelOp.toFixed(3);
        pillLabelRef.current.style.transform = `scale(${(1 - 0.18 * p).toFixed(3)})`;
      }

      if (contentPaneRef.current) {
        contentPaneRef.current.style.opacity = Math.min(1, p * 1.45).toFixed(3);
      }

      if (pageCapsuleRef.current || groupCapsuleRef.current) {
        const capOp = Math.min(1, p * 1.4).toFixed(3);
        if (landscape) {
          const chromeH = chromeRef.current?.clientHeight || Math.max(240, window.innerHeight - 24);
          const capH = `${computeLandscapeCapsuleH(p, chromeH)}px`;
          if (pageCapsuleRef.current) {
            pageCapsuleRef.current.style.height = capH;
            pageCapsuleRef.current.style.opacity = capOp;
          }
          if (groupCapsuleRef.current) {
            groupCapsuleRef.current.style.height = capH;
            groupCapsuleRef.current.style.opacity = capOp;
          }
        } else {
          const capW = `${computePortraitCapsuleW(p, lastInnerWidthRef.current)}px`;
          if (pageCapsuleRef.current) {
            pageCapsuleRef.current.style.width = capW;
            pageCapsuleRef.current.style.opacity = capOp;
          }
          if (groupCapsuleRef.current) {
            groupCapsuleRef.current.style.width = capW;
            groupCapsuleRef.current.style.opacity = capOp;
          }
        }
      }

      if (catTabsRef.current) {
        const catOp = landscape
          ? Math.min(1, Math.max(0, (extent - 136) / Math.max(1, landscapeGeo.widthFor(1) - 136)))
          : Math.min(1, Math.max(0, (extent - 96) / (PEEK_H - 96)));
        catTabsRef.current.style.opacity = catOp.toFixed(3);
      }
    },
    [landscape, landscapeGeo, open, ink, computeLandscapeCapsuleH, computePortraitCapsuleW],
  );

  // Sync DOM immediately whenever settled props or layout orientation change (and not mid-drag)
  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    applyExtentToDom(landscape ? settledLandscapeW : settledPortraitH, handlePressedRef.current, open);
  }, [landscape, settledLandscapeW, settledPortraitH, open, applyExtentToDom]);

  // Also sync content/tabs opacity right after dragRevealContent mounts the inner pane mid-drag
  useLayoutEffect(() => {
    if (isDraggingRef.current && liveExtentRef.current !== null) {
      applyExtentToDom(liveExtentRef.current, true);
    }
  }, [dragRevealContent, dragSingleRow, applyExtentToDom]);

  const cancelLiveExtentRaf = useCallback(() => {
    if (extentRafRef.current !== null) {
      cancelAnimationFrame(extentRafRef.current);
      extentRafRef.current = null;
    }
    pendingExtentRef.current = null;
  }, []);

  const scheduleLiveExtent = useCallback(
    (val: number) => {
      pendingExtentRef.current = val;
      if (extentRafRef.current === null) {
        extentRafRef.current = requestAnimationFrame(() => {
          extentRafRef.current = null;
          const next = pendingExtentRef.current;
          if (next === null) return;
          liveExtentRef.current = next;
          applyExtentToDom(next, true);

          // Only notify React on rare structural threshold crossings (0-2 times per entire drag!)
          if (landscape) {
            if (next >= 136 && !dragRevealRef.current) {
              dragRevealRef.current = true;
              setDragRevealContent(true);
            }
            const nextCols = landscapeGeo.columnsAt(next);
            if (dragColsRef.current !== nextCols) {
              dragColsRef.current = nextCols;
              setDragCols(nextCols);
            }
          } else {
            if (next > 80 && !dragRevealRef.current) {
              dragRevealRef.current = true;
              setDragRevealContent(true);
            }
            const nextSingle = next <= 192;
            if (dragSingleRowRef.current !== nextSingle) {
              dragSingleRowRef.current = nextSingle;
              setDragSingleRow(nextSingle);
            }
          }
        });
      }
    },
    [applyExtentToDom, landscape, landscapeGeo],
  );

  useEffect(() => {
    return () => {
      cancelLiveExtentRaf();
      delete document.documentElement.dataset.kigttsSheetDragging;
    };
  }, [cancelLiveExtentRaf]);

  // Observe sheet width ONLY (early-return when width unchanged so portrait vertical drag costs zero!)
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(160, Math.round(entry.contentRect.width - 16));
        if (nextW !== lastInnerWidthRef.current) {
          lastInnerWidthRef.current = nextW;
          setSheetInnerWidth(nextW);
        }
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Long-press quick sort inside the Home drawer (QuickPhraseDragOverlay.kt + QuickTextPanel.kt)
  const visiblePhraseKeys = useMemo(() => visiblePhrases.map((p) => p.id), [visiblePhrases]);
  const visiblePhrasesRef = useRef(visiblePhrases);
  visiblePhrasesRef.current = visiblePhrases;

  const handleReorderStep = useCallback(() => haptic(8), [haptic]);
  const handleReorderMove = useCallback(
    (fromId: string, toId: string) => {
      updatePersisted((prev) => {
        const fi = prev.phrases.findIndex((p) => p.id === fromId);
        const ti = prev.phrases.findIndex((p) => p.id === toId);
        if (fi < 0 || ti < 0) return prev;
        const next = [...prev.phrases];
        const [moved] = next.splice(fi, 1);
        next.splice(ti, 0, moved);
        return { ...prev, phrases: next };
      });
    },
    [updatePersisted],
  );
  const handleStationaryHold = useCallback((id: string, x: number, y: number) => {
    const phrase = visiblePhrasesRef.current.find((p) => p.id === id);
    if (phrase) setContextPhrase({ phrase, x, y });
  }, []);

  const quickReorder = useReorder({
    keys: visiblePhraseKeys,
    horizontalOnly: singleRow,
    scrollContainerRef: phraseScrollRef,
    inkScreen: ink,
    onStep: handleReorderStep,
    onMove: handleReorderMove,
    onStationaryHold: handleStationaryHold,
  });

  const handleStartReorder = useCallback(
    (id: string, e: React.PointerEvent<HTMLButtonElement>) => {
      quickReorder.startLongPressDrag(id, e, 340);
    },
    [quickReorder.startLongPressDrag],
  );

  // Long-press horizontal drag-reorder for bottom Category Tabs (`CategoryTabs.kt:69`)
  const handleReorderCategory = useCallback(
    (fromName: string, toName: string) => {
      if (fromName === toName) return;
      updatePersisted((prev) => {
        const fi = prev.categories.findIndex((c) => c.name === fromName);
        const ti = prev.categories.findIndex((c) => c.name === toName);
        if (fi < 0 || ti < 0) return prev;
        const next = [...prev.categories];
        const [moved] = next.splice(fi, 1);
        next.splice(ti, 0, moved);
        return { ...prev, categories: next };
      });
    },
    [updatePersisted],
  );

  const catReorder = useReorder({
    keys: catOrder,
    horizontalOnly: true,
    scrollContainerRef: catTabsRef,
    inkScreen: ink,
    onStep: handleReorderStep,
    onMove: handleReorderCategory,
  });

  const handleStartCatReorder = useCallback(
    (name: string, e: React.PointerEvent<HTMLButtonElement>) => {
      catReorder.startLongPressDrag(name, e, 280);
    },
    [catReorder.startLongPressDrag],
  );

  const armDockVoiceHold = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (open) return;
      const pointerId = e.pointerId;
      const isTouch = e.pointerType === 'touch';
      const startX = e.clientX;
      const startY = e.clientY;
      const lt = dockLastTouchRef.current;
      const touchId =
        isTouch && lt && performance.now() - lt.time < 120 && Math.hypot(lt.x - startX, lt.y - startY) < 40
          ? lt.id
          : null;

      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        if (!dragRef.current || dragRef.current.moved) return;
        dragRef.current.moved = true;
        dragRef.current.longPressed = true;
        handlePressedRef.current = false;
        suppressDragClickUntilRef.current = performance.now() + 500;
        if (continuousVoiceInput) {
          haptic(14);
          endVoiceInput(false);
          showToast(t('listening.continuous_voice_stopped', undefined, '已停止持续语音输入'));
        } else if (onStartVoiceInputHold && speechRecognitionSupported) {
          haptic(16);
          onStartVoiceInputHold({
            clientX: startX,
            clientY: startY,
            isTouch,
            touchId,
            pointerId,
          });
        } else {
          showToast(t('listening.browser_unsupported', undefined, '当前浏览器不支持实时语音识别（建议使用 Chrome / Edge / Safari）'));
        }
      }, 380);
    },
    [open, continuousVoiceInput, endVoiceInput, haptic, onStartVoiceInputHold, speechRecognitionSupported, showToast, t],
  );

  const handleTileClick = useCallback(
    (phrase: QuickPhrase) => {
      if (quickReorder.shouldSuppressClick() || performance.now() < catSwipeSuppressClickUntilRef.current) return;
      triggerPhrase(phrase);
    },
    [quickReorder.shouldSuppressClick, triggerPhrase],
  );

  const handleTileContextMenu = useCallback((phrase: QuickPhrase, x: number, y: number) => {
    setContextPhrase({ phrase, x, y });
  }, []);

  const handleSelectCategory = useCallback(
    (name: string) => {
      triggerCategorySlide(name);
    },
    [triggerCategorySlide],
  );

  const resetDragPhases = useCallback(() => {
    dragRevealRef.current = false;
    dragSingleRowRef.current = null;
    dragColsRef.current = null;
    setDragRevealContent(false);
    setDragSingleRow(null);
    setDragCols(null);
  }, []);

  const notifySheetSettled = useCallback(() => {
    window.dispatchEvent(new CustomEvent('kigtts:sheet-settled'));
  }, []);

  const commitPortraitAnchor = (anchor: number) => {
    if (anchor <= COLLAPSED_H) {
      applyExtentToDom(COLLAPSED_H, false, false);
      setOpen(false);
    } else {
      const snapped = portraitGeo.nearest(Math.max(PEEK_H, Math.min(portraitGeo.maximum, anchor)));
      applyExtentToDom(snapped, false, true);
      setOpen(true);
      setHeight(snapped);
      updatePersisted((prev) => ({ ...prev, lastExpandedPanelHeight: snapped }));
    }
    notifySheetSettled();
  };

  const commitLandscapeAnchor = (anchor: number) => {
    if (anchor <= COLLAPSED_W) {
      applyExtentToDom(COLLAPSED_W, false, false);
      setOpen(false);
    } else {
      const cols = landscapeGeo.columnsAt(anchor);
      const targetW = landscapeGeo.widthFor(cols);
      applyExtentToDom(targetW, false, true);
      setOpen(true);
      setColumns(cols);
      updatePersisted((prev) => ({ ...prev, panelColumns: cols }));
    }
    notifySheetSettled();
  };

  const handleToggleSheet = () => {
    haptic(10);
    if (open) {
      setOpen(false);
    } else {
      setOpen(true);
      if (!landscape) {
        const restored = portraitGeo.nearest(
          Math.max(PEEK_H, Math.min(portraitGeo.maximum, persisted.lastExpandedPanelHeight ?? PEEK_H)),
        );
        setHeight(restored);
      } else {
        const restoredCols = Math.max(
          1,
          Math.min(landscapeGeo.maximumColumns, persisted.panelColumns ?? 1),
        );
        setColumns(restoredCols);
      }
    }
    notifySheetSettled();
  };

  const renderPhrasesAndTabs = () => (
    <div
      ref={contentPaneRef}
      className={`quick-content-pane ${landscape ? 'is-landscape' : ''}`}
      style={{ opacity: Math.min(1, settledProgress * 1.45) }}
    >
      {/* Crossfade between single-row strip and multi-row grid (QuickTextPanel.kt) + Category swipe pager */}
      <div
        className="quick-phrases-stage"
        data-no-home-swipe="true"
        data-cat-swipe-axis={singleRow ? 'y' : 'x'}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={(e) => finishStageSwipe(e, false)}
        onPointerCancel={(e) => finishStageSwipe(e, true)}
      >
        {modeCrossfadeActive && (
          <div
            key={`out-${settledSingleRow ? 'row' : 'grid'}`}
            className="quick-mode-layer is-exiting"
            aria-hidden="true"
          >
            <QuickPhraseList
              items={resolvedPhraseMeta}
              gridCols={gridCols}
              singleRow={settledSingleRow}
              ink={ink}
              cornerOuter={cornerOuter}
              cornerInner={cornerInner}
              hiddenKey={null}
              scrollRef={noopScrollRef}
              registerItem={noopRegisterItem}
              onStartReorder={noopStartReorder}
              onTileClick={handleTileClick}
              onTileContextMenu={handleTileContextMenu}
              onEditQuickTexts={onEditQuickTexts}
            />
          </div>
        )}
        <div
          ref={activeModeLayerRef}
          key={`${landscape ? 'land-grid' : singleRow ? 'row' : 'grid'}-${catSlide ? catSlide.rev : 'steady'}`}
          className={[
            'quick-mode-layer',
            modeCrossfadeActive ? 'is-entering' : '',
            catSlide
              ? catSlide.axis === 'x'
                ? catSlide.dir > 0
                  ? 'is-cat-slide-left'
                  : 'is-cat-slide-right'
                : catSlide.dir > 0
                  ? 'is-cat-slide-up'
                  : 'is-cat-slide-down'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <QuickPhraseList
            items={resolvedPhraseMeta}
            gridCols={gridCols}
            singleRow={singleRow}
            ink={ink}
            cornerOuter={cornerOuter}
            cornerInner={cornerInner}
            hiddenKey={quickReorder.overlay?.key ?? null}
            scrollRef={bindPhraseScrollRef}
            registerItem={quickReorder.registerItem}
            onStartReorder={handleStartReorder}
            onTileClick={handleTileClick}
            onTileContextMenu={handleTileContextMenu}
            onEditQuickTexts={onEditQuickTexts}
          />
        </div>
      </div>

      <QuickCategoryTabs
        categories={persisted.categories}
        selectedCat={selectedCat}
        ink={ink}
        reducedMotion={reducedMotion}
        initialOpacity={settledCatOpacity}
        hiddenKey={catReorder.overlay?.key ?? null}
        tabsRef={catTabsRef}
        registerItem={catReorder.registerItem}
        onStartReorder={handleStartCatReorder}
        shouldSuppressClick={catReorder.shouldSuppressClick}
        onSelectCategory={handleSelectCategory}
      />
    </div>
  );

  // Context menu for phrase tile (portaled to body with smooth enter + exit motion)
  const renderContextMenu = () => {
    const activeCtx = contextPhrase ?? lastContextPhraseRef.current;
    if (!activeCtx) return null;
    const clampedLeft = Math.min(window.innerWidth - 220, Math.max(12, activeCtx.x));
    const clampedTop = Math.min(window.innerHeight - 200, Math.max(12, activeCtx.y));
    const originX = activeCtx.x > window.innerWidth - 220 ? 'right' : 'left';
    const originY = activeCtx.y > window.innerHeight - 200 ? 'bottom' : 'top';
    return (
      <PopupMenu
        open={Boolean(contextPhrase)}
        onClose={() => setContextPhrase(null)}
        testId="quick-phrase-context-menu"
        zIndex={800}
        style={{
          left: clampedLeft,
          top: clampedTop,
          transformOrigin: `${originY} ${originX}`,
        }}
      >
        <button
          type="button"
          className="popup-menu-item"
          onClick={() => {
            speakText(activeCtx.phrase.text);
            setContextPhrase(null);
          }}
        >
          <SymbolIcon name="volume_up" size={20} />
          <span>{t('quick.read_now', undefined, '直接朗读')}</span>
        </button>
        <button
          type="button"
          className="popup-menu-item"
          onClick={() => {
            setContextPhrase(null);
            onEditQuickTexts();
          }}
        >
          <SymbolIcon name="edit" size={20} />
          <span>{t('quick.manage', undefined, '管理快捷文本')}</span>
        </button>
        <button
          type="button"
          className="popup-menu-item"
          onClick={() => {
            const p = activeCtx.phrase;
            updatePersisted((prev) => ({
              ...prev,
              phrases: [
                ...prev.phrases,
                { ...p, id: `phrase_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
              ],
            }));
            showToast(t('quick.duplicated', undefined, '已复制卡片'));
            setContextPhrase(null);
          }}
        >
          <SymbolIcon name="content_copy" size={20} />
          <span>{t('quick.duplicate', undefined, '复制卡片')}</span>
        </button>
        <button
          type="button"
          className="popup-menu-item"
          style={{ color: 'var(--md-sys-color-error)' }}
          onClick={() => {
            const id = activeCtx.phrase.id;
            updatePersisted((prev) => ({
              ...prev,
              phrases: prev.phrases.filter((p) => p.id !== id),
            }));
            showToast(t('quick.deleted', undefined, '已删除卡片'));
            setContextPhrase(null);
          }}
        >
          <SymbolIcon name="delete_outline" size={20} />
          <span>{t('action.delete', undefined, '删除')}</span>
        </button>
      </PopupMenu>
    );
  };

  // Morphing Icon Blend helper (GPU opacity + transform driven directly during drag)
  const renderBlendedIcon = (
    closedIcon: string,
    openIcon: string,
    closedRef: React.RefObject<HTMLSpanElement | null>,
    openRef: React.RefObject<HTMLSpanElement | null>,
    closedSize = 22,
    openSize = 18,
  ) => (
    <span className="dock-blend-icon-box">
      <span
        ref={closedRef}
        className="dock-blend-icon-layer"
        style={{
          opacity: 1 - settledProgress,
          transform: `scale(${1 - 0.18 * settledProgress})`,
        }}
      >
        <SymbolIcon name={closedIcon} size={closedSize} />
      </span>
      <span
        ref={openRef}
        className="dock-blend-icon-layer"
        style={{
          opacity: settledProgress,
          transform: `scale(${0.82 + 0.18 * settledProgress})`,
        }}
      >
        <SymbolIcon name={openIcon} size={openSize} />
      </span>
    </span>
  );

  const renderReorderOverlays = () => (
    <>
      {quickReorder.overlay &&
        (() => {
          const ov = quickReorder.overlay;
          const idx = resolvedPhraseMeta.findIndex((m) => m.phrase.id === ov.key);
          const meta = resolvedPhraseMeta[idx];
          if (!meta) return null;
          return createPortal(
            <div
              className={`reorder-floating-overlay ${ov.settling ? 'is-settling' : ''}`}
              style={{
                width: ov.width,
                height: ov.height,
                transform: `translate3d(${ov.x}px, ${ov.y}px, 0) scale(${!ink && !ov.settling ? 1.02 : 1})`,
              }}
            >
              <div
                className="phrase-tile"
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: resolveConnectedTileCorners(
                    Math.max(0, idx),
                    resolvedPhraseMeta.length,
                    gridCols,
                    singleRow,
                    null,
                    ink,
                    cornerOuter,
                    cornerInner,
                  ),
                  background: meta.customBg,
                  color: meta.customFg,
                }}
              >
                <div
                  className="phrase-tile-title"
                  style={{ WebkitLineClamp: meta.showTwoLines ? 1 : 2 }}
                >
                  {meta.titleTrim || meta.textTrim}
                </div>
                {meta.showTwoLines && <div className="phrase-tile-sub">{meta.textTrim}</div>}
                {meta.badgeIcon && (
                  <span
                    style={{
                      position: 'absolute',
                      right: 8,
                      bottom: 6,
                      opacity: 0.65,
                      display: 'inline-flex',
                    }}
                  >
                    <SymbolIcon name={meta.badgeIcon} size={15} />
                  </span>
                )}
              </div>
            </div>,
            document.body,
          );
        })()}

      {catReorder.overlay &&
        (() => {
          const ov = catReorder.overlay;
          const idx = persisted.categories.findIndex((c) => c.name === ov.key);
          const cat = persisted.categories[idx];
          if (!cat) return null;
          const active = cat.name === selectedCat;
          return createPortal(
            <div
              className={`reorder-floating-overlay ${ov.settling ? 'is-settling' : ''}`}
              style={{
                width: ov.width,
                height: ov.height,
                transform: `translate3d(${ov.x}px, ${ov.y}px, 0) scale(${!ink && !ov.settling ? 1.04 : 1})`,
              }}
            >
              <div
                className={`cat-tab-btn ${active ? 'is-active' : ''}`}
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: ov.settling
                    ? resolveTabCorners(Math.max(0, idx), persisted.categories.length, active, null, ink)
                    : 16,
                  background: active
                    ? 'var(--md-sys-color-primary-container)'
                    : 'var(--md-sys-color-surface-container-lowest)',
                  borderColor: 'transparent',
                }}
              >
                <SymbolIcon name={cat.icon || 'chat'} size={16} variant="symbol" filled={active} />
                <span>{cat.name}</span>
              </div>
            </div>,
            document.body,
          );
        })()}
    </>
  );

  const sideBtnSize = Math.round(48 - 16 * settledProgress);
  const chromeHeight = Math.round(64 - 16 * settledProgress);
  const showPageCapsules = quickPageKeys && (open || dragRevealContent);
  const pageUpLabel = t('quick.page_up', undefined, '上一页');
  const pageDownLabel = t('quick.page_down', undefined, '下一页');
  const prevGroupLabel = t('quick.prev_group', undefined, '上一组');
  const nextGroupLabel = t('quick.next_group', undefined, '下一组');

  // LANDSCAPE RIGHT SIDE PANEL (LandscapeQuickPanel.kt + LandscapePanelGeometry.kt)
  if (landscape) {
    const chromeWidth = Math.round(LANDSCAPE_CHROME + 24 * (1 - settledProgress));
    const pillW = Math.max(2, Math.round(48 - 44 * settledProgress));
    const pillH = Math.round(160 * (1 - settledProgress) + 76 * settledProgress);
    const pillRadius = Math.max(0, Math.round(24 - 22 * settledProgress));
    const landCapH = computeLandscapeCapsuleH(
      settledProgress,
      chromeRef.current?.clientHeight || Math.max(240, window.innerHeight - 24),
    );

    return (
      <>
        <div
          ref={sheetRef}
          className={`quick-sheet-landscape ${open ? 'is-open' : ''} ${hasBackdrop ? 'has-backdrop' : ''}`}
          style={{
            width: settledLandscapeW,
            borderRadius: open
              ? 'var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home) var(--kigtts-corner-inner)'
              : 'var(--kigtts-corner-home)',
          }}
        >
          {/* Vertical Sheet Chrome (LandscapeQuickPanel.kt) */}
          <div
            ref={chromeRef}
            className="quick-chrome-landscape"
            style={{ width: chromeWidth }}
          >
            <button
              ref={leftBtnRef}
              type="button"
              className="dock-circle-btn"
              data-testid="home-camera-btn"
              title={open ? t('quick.edit', undefined, '编辑快捷文本') : t('quick.camera', undefined, '相机（长按切换系统相机）')}
              style={{ width: sideBtnSize, height: sideBtnSize }}
              onPointerDown={startCamPress}
              onPointerMove={moveCamPress}
              onPointerCancel={clearCamPress}
              onPointerLeave={clearCamPress}
              onTouchEnd={finishCamTouchEnd}
              onContextMenu={handleCamContextMenu}
              onClick={() => handleCamClick(onEditQuickTexts)}
            >
              {renderBlendedIcon('photo_camera', 'edit', leftClosedIconRef, leftOpenIconRef, 22, 18)}
            </button>

            {showPageCapsules && landCapH > 0 && (
              <QuickPageCapsule
                capsuleRef={pageCapsuleRef}
                groups={false}
                vertical
                ink={ink}
                canBack={pageEdges.canBack}
                canForward={pageEdges.canForward}
                backLabel={pageUpLabel}
                forwardLabel={pageDownLabel}
                onStep={handleQuickPageStep}
                style={{ width: 32, height: landCapH, opacity: Math.min(1, settledProgress * 1.4) }}
              />
            )}

            <div
              className="quick-drag-zone"
              data-testid="dock-main"
              role="button"
              tabIndex={0}
              aria-label={
                open
                  ? t('quick.collapse', undefined, '收起快捷文本')
                  : continuousVoiceInput
                    ? t('quick.dock_stop', undefined, '长按停止识别')
                    : speechRecognitionSupported
                      ? t('quick.dock_voice', undefined, '快捷文本 / 长按语音输入')
                      : t('quick.dock', undefined, '快捷文本')
              }
              data-haptic-tap="true"
              style={{ cursor: open ? 'col-resize' : 'pointer' }}
              onTouchStart={(e) => {
                const t0 = e.changedTouches[0];
                if (t0) {
                  dockLastTouchRef.current = {
                    id: t0.identifier,
                    x: t0.clientX,
                    y: t0.clientY,
                    time: performance.now(),
                  };
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                // Only capture immediately for mouse; on iOS/Android touch, calling setPointerCapture on
                // pointerdown retargets click away from the child `<label><input switch>` haptic overlay!
                if (e.pointerType === 'mouse') {
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }
                handlePressedRef.current = true;
                const startW = liveExtentRef.current ?? settledLandscapeW;
                applyExtentToDom(startW, true);
                dragRef.current = {
                  pointerId: e.pointerId,
                  startCoord: e.clientX,
                  startExtent: startW,
                  startedClosed: !open,
                  lastCoord: e.clientX,
                  lastTime: performance.now(),
                  velocityPxPerSec: 0,
                  lastAnchor: landscapeGeo.anchors.reduce((b, a) =>
                    Math.abs(a - startW) < Math.abs(b - startW) ? a : b,
                  ),
                  moved: false,
                  longPressed: false,
                };
                armDockVoiceHold(e);
              }}
              onPointerMove={(e) => {
                const dr = dragRef.current;
                if (!dr || e.pointerId !== dr.pointerId) return;
                const now = performance.now();
                const dt = Math.max(0.008, (now - dr.lastTime) / 1000);
                const instantVel = (dr.lastCoord - e.clientX) / dt;
                dr.velocityPxPerSec = dr.velocityPxPerSec * 0.4 + instantVel * 0.6;
                dr.lastCoord = e.clientX;
                dr.lastTime = now;
                const dx = dr.startCoord - e.clientX;
                if (!dr.moved && Math.abs(dx) > 8) {
                  dr.moved = true;
                  suppressDragClickUntilRef.current = performance.now() + 450;
                  isDraggingRef.current = true;
                  setDraggingClasses(true);
                  if (longPressTimerRef.current) {
                    clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = null;
                  }
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }
                if (!dr.moved || dr.longPressed) return;
                const rawW = dr.startExtent + dx;
                const dampedW = landscapeGeo.damp(rawW);
                const nearestStop = landscapeGeo.anchors.reduce((b, a) =>
                  Math.abs(a - dampedW) < Math.abs(b - dampedW) ? a : b,
                );
                if (nearestStop !== dr.lastAnchor && Math.abs(dampedW - nearestStop) <= 14) {
                  dr.lastAnchor = nearestStop;
                  haptic(8);
                }
                scheduleLiveExtent(dampedW);
              }}
              onPointerUp={(e) => {
                const dr = dragRef.current;
                if (dr && e.pointerId !== dr.pointerId) return;
                handlePressedRef.current = false;
                const latestPending = pendingExtentRef.current;
                cancelLiveExtentRaf();
                if (longPressTimerRef.current) {
                  clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
                dragRef.current = null;
                isDraggingRef.current = false;
                setDraggingClasses(false);
                try {
                  const el = e.currentTarget as HTMLElement;
                  if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
                if (!dr?.moved) {
                  // Keep DOM stationary until the native `click` event hits `<label><input switch>` on iOS!
                  liveExtentRef.current = null;
                  applyExtentToDom(settledLandscapeW, false);
                  return;
                }
                suppressDragClickUntilRef.current = performance.now() + 350;
                if (dr.longPressed) {
                  liveExtentRef.current = null;
                  resetDragPhases();
                  applyExtentToDom(settledLandscapeW, false);
                  return;
                }
                const cur = latestPending ?? liveExtentRef.current ?? settledLandscapeW;
                liveExtentRef.current = null;
                resetDragPhases();
                const nearest = landscapeGeo.settle(cur, dr.velocityPxPerSec);
                const restored = landscapeGeo.widthFor(
                  Math.max(1, Math.min(landscapeGeo.maximumColumns, persisted.panelColumns ?? 1)),
                );
                const anchor =
                  dr.startedClosed && cur > COLLAPSED_W + 12
                    ? Math.max(restored, nearest)
                    : nearest;
                commitLandscapeAnchor(anchor);
              }}
              onPointerCancel={() => {
                handlePressedRef.current = false;
                cancelLiveExtentRaf();
                if (longPressTimerRef.current) {
                  clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
                dragRef.current = null;
                isDraggingRef.current = false;
                liveExtentRef.current = null;
                setDraggingClasses(false);
                resetDragPhases();
                applyExtentToDom(settledLandscapeW, false);
                notifySheetSettled();
              }}
              onClick={() => {
                if (performance.now() < suppressDragClickUntilRef.current) return;
                handleToggleSheet();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleToggleSheet();
                }
              }}
            >
              <div
                ref={pillRef}
                className="dock-main-pill"
                style={{
                  width: pillW,
                  height: pillH,
                  borderRadius: pillRadius,
                  flexDirection: 'column',
                }}
              >
                <div
                  ref={pillLabelRef}
                  style={{
                    opacity: Math.max(0, 1 - settledProgress * 1.4),
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                    pointerEvents: 'none',
                  }}
                >
                  <SymbolIcon name={continuousVoiceInput ? 'graphic_eq' : 'text_snippet'} size={22} />
                  <span style={{ writingMode: 'vertical-rl', letterSpacing: 2, fontSize: 13 }}>
                    {continuousVoiceInput
                      ? t('quick.dock_stop', undefined, '长按停止识别')
                      : t('quick.dock', undefined, '快捷文本')}
                  </span>
                </div>
              </div>
            </div>

            {showPageCapsules && landCapH > 0 && (
              <QuickPageCapsule
                capsuleRef={groupCapsuleRef}
                groups
                vertical
                ink={ink}
                canBack={canPrevGroup}
                canForward={canNextGroup}
                backLabel={prevGroupLabel}
                forwardLabel={nextGroupLabel}
                onStep={handleQuickGroupStep}
                style={{ width: 32, height: landCapH, opacity: Math.min(1, settledProgress * 1.4) }}
              />
            )}

            <button
              ref={rightBtnRef}
              type="button"
              className="dock-circle-btn"
              title={open ? t('quick.collapse', undefined, '收起') : t('quick.sketch', undefined, '画板')}
              style={{ width: sideBtnSize, height: sideBtnSize }}
              onClick={() => {
                haptic(10);
                if (open) setOpen(false);
                else navigate({ name: 'sketch' });
              }}
            >
              {renderBlendedIcon('draw', 'chevron_right', rightClosedIconRef, rightOpenIconRef, 22, 20)}
            </button>
          </div>

          {hasLandscapeContent && renderPhrasesAndTabs()}
        </div>
        {renderReorderOverlays()}
        {renderContextMenu()}
      </>
    );
  }

  // PORTRAIT BOTTOM SHEET (HomePanels.kt + HomeSheetMotion.kt + PortraitPanelGeometry.kt + SheetChrome.kt)
  const pillHeight = Math.round(48 - 43 * settledProgress);
  const pillRadius = Math.round(24 - 21.5 * settledProgress);
  const portCapW = computePortraitCapsuleW(settledProgress, sheetInnerWidth);

  return (
    <>
      <div
        ref={sheetRef}
        className={`quick-sheet-portrait ${open ? 'is-open' : ''} ${hasBackdrop ? 'has-backdrop' : ''}`}
        style={{
          height: settledPortraitH,
          borderRadius: open
            ? 'var(--kigtts-corner-inner) var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home)'
            : 'var(--kigtts-corner-home)',
        }}
      >
        {/* Morphing Sheet Chrome Bar (SheetChrome.kt) */}
        <div
          ref={chromeRef}
          className="quick-chrome-portrait"
          style={{
            height: chromeHeight,
            marginTop: Math.round(((COLLAPSED_H - 64) / 2) * (1 - settledProgress)),
          }}
        >
          <button
            ref={leftBtnRef}
            type="button"
            className="dock-circle-btn"
            title={open ? t('quick.edit', undefined, '编辑快捷文本') : t('quick.sketch', undefined, '画板')}
            style={{ width: sideBtnSize, height: sideBtnSize }}
            onClick={() => {
              haptic(10);
              if (open) onEditQuickTexts();
              else navigate({ name: 'sketch' });
            }}
          >
            {renderBlendedIcon('draw', 'edit', leftClosedIconRef, leftOpenIconRef, 22, 18)}
          </button>

          {showPageCapsules && portCapW > 0 && (
            <QuickPageCapsule
              capsuleRef={pageCapsuleRef}
              groups={false}
              vertical={false}
              ink={ink}
              canBack={pageEdges.canBack}
              canForward={pageEdges.canForward}
              backLabel={pageUpLabel}
              forwardLabel={pageDownLabel}
              onStep={handleQuickPageStep}
              style={{ width: portCapW, height: 32, opacity: Math.min(1, settledProgress * 1.4) }}
            />
          )}

          {/* Center morphing primary pill / stepped drag handle */}
          <div
            className="quick-drag-zone"
            data-testid="dock-main"
            role="button"
            tabIndex={0}
            aria-label={
              open
                ? t('quick.collapse', undefined, '收起快捷文本')
                : continuousVoiceInput
                  ? t('quick.dock_stop', undefined, '长按停止识别')
                  : speechRecognitionSupported
                    ? t('quick.dock_voice', undefined, '快捷文本 / 长按语音输入')
                    : t('quick.dock', undefined, '快捷文本')
            }
            data-haptic-tap="true"
            style={{ cursor: open ? 'row-resize' : 'pointer' }}
            onTouchStart={(e) => {
              const t0 = e.changedTouches[0];
              if (t0) {
                dockLastTouchRef.current = {
                  id: t0.identifier,
                  x: t0.clientX,
                  y: t0.clientY,
                  time: performance.now(),
                };
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              // Only capture immediately for mouse; on iOS/Android touch, calling setPointerCapture on
              // pointerdown retargets click away from the child `<label><input switch>` haptic overlay!
              if (e.pointerType === 'mouse') {
                try {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
              handlePressedRef.current = true;
              const startH = liveExtentRef.current ?? settledPortraitH;
              applyExtentToDom(startH, true);
              dragRef.current = {
                pointerId: e.pointerId,
                startCoord: e.clientY,
                startExtent: startH,
                startedClosed: !open,
                lastCoord: e.clientY,
                lastTime: performance.now(),
                velocityPxPerSec: 0,
                lastAnchor: portraitGeo.nearest(startH),
                moved: false,
                longPressed: false,
              };
              armDockVoiceHold(e);
            }}
            onPointerMove={(e) => {
              const dr = dragRef.current;
              if (!dr || e.pointerId !== dr.pointerId) return;
              const now = performance.now();
              const dt = Math.max(0.008, (now - dr.lastTime) / 1000);
              // Positive velocity = dragging UP (expanding)
              const instantVel = (dr.lastCoord - e.clientY) / dt;
              dr.velocityPxPerSec = dr.velocityPxPerSec * 0.4 + instantVel * 0.6;
              dr.lastCoord = e.clientY;
              dr.lastTime = now;
              const dy = dr.startCoord - e.clientY;
              if (!dr.moved && Math.abs(dy) > 8) {
                dr.moved = true;
                suppressDragClickUntilRef.current = performance.now() + 450;
                isDraggingRef.current = true;
                setDraggingClasses(true);
                if (longPressTimerRef.current) {
                  clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
                try {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
              if (!dr.moved || dr.longPressed) return;
              const rawH = dr.startExtent + dy;
              const dampedH = portraitGeo.damp(rawH);
              const nearestStop = portraitGeo.nearest(dampedH);
              if (nearestStop !== dr.lastAnchor && Math.abs(dampedH - nearestStop) <= 14) {
                dr.lastAnchor = nearestStop;
                haptic(8);
              }
              scheduleLiveExtent(dampedH);
            }}
            onPointerUp={(e) => {
              const dr = dragRef.current;
              if (dr && e.pointerId !== dr.pointerId) return;
              handlePressedRef.current = false;
              const latestPending = pendingExtentRef.current;
              cancelLiveExtentRaf();
              if (longPressTimerRef.current) {
                clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
              dragRef.current = null;
              isDraggingRef.current = false;
              setDraggingClasses(false);
              try {
                const el = e.currentTarget as HTMLElement;
                if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              if (!dr?.moved) {
                // Keep DOM stationary until the native `click` event hits `<label><input switch>` on iOS!
                liveExtentRef.current = null;
                applyExtentToDom(settledPortraitH, false);
                return;
              }
              suppressDragClickUntilRef.current = performance.now() + 350;
              if (dr.longPressed) {
                liveExtentRef.current = null;
                resetDragPhases();
                applyExtentToDom(settledPortraitH, false);
                return;
              }
              // Exact HomeSheetMotion.kt + PortraitPanelGeometry.kt stepped row settle:
              // COLLAPSED (72), PEEK (184 = 1 row), 276 (2 rows), 368 (3 rows), 460 (4 rows)...
              const cur = latestPending ?? liveExtentRef.current ?? settledPortraitH;
              liveExtentRef.current = null;
              resetDragPhases();
              const nearest = portraitGeo.settle(cur, dr.velocityPxPerSec);
              const restored = portraitGeo.nearest(
                Math.max(PEEK_H, Math.min(portraitGeo.maximum, persisted.lastExpandedPanelHeight ?? PEEK_H)),
              );
              const anchor =
                cur <= COLLAPSED_H + 12
                  ? COLLAPSED_H
                  : dr.startedClosed
                    ? Math.max(restored, nearest)
                    : nearest;
              commitPortraitAnchor(anchor);
            }}
            onPointerCancel={() => {
              handlePressedRef.current = false;
              cancelLiveExtentRaf();
              if (longPressTimerRef.current) {
                clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
              dragRef.current = null;
              isDraggingRef.current = false;
              liveExtentRef.current = null;
              setDraggingClasses(false);
              resetDragPhases();
              applyExtentToDom(settledPortraitH, false);
              notifySheetSettled();
            }}
            onClick={() => {
              if (performance.now() < suppressDragClickUntilRef.current) return;
              handleToggleSheet();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleToggleSheet();
              }
            }}
          >
            <div
              ref={pillRef}
              className="dock-main-pill"
              style={{
                width: settledProgress <= 0.01 ? '100%' : '76px',
                maxWidth: '100%',
                height: pillHeight,
                borderRadius: pillRadius,
              }}
            >
              <div
                ref={pillLabelRef}
                style={{
                  opacity: Math.max(0, 1 - settledProgress * 1.45),
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  maxWidth: '100%',
                  padding: '0 10px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  pointerEvents: 'none',
                }}
              >
                <SymbolIcon name={continuousVoiceInput ? 'graphic_eq' : 'text_snippet'} size={21} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 13.5 }}>
                  {continuousVoiceInput
                    ? t('quick.dock_stop', undefined, '长按停止识别')
                    : speechRecognitionSupported
                      ? t('quick.dock_voice', undefined, '快捷文本 / 长按语音输入')
                      : t('quick.dock', undefined, '快捷文本')}
                </span>
              </div>
            </div>
          </div>

          {showPageCapsules && portCapW > 0 && (
            <QuickPageCapsule
              capsuleRef={groupCapsuleRef}
              groups
              vertical={false}
              ink={ink}
              canBack={canPrevGroup}
              canForward={canNextGroup}
              backLabel={prevGroupLabel}
              forwardLabel={nextGroupLabel}
              onStep={handleQuickGroupStep}
              style={{ width: portCapW, height: 32, opacity: Math.min(1, settledProgress * 1.4) }}
            />
          )}

          <button
            ref={rightBtnRef}
            type="button"
            className="dock-circle-btn"
            data-testid="home-camera-btn"
            title={open ? t('quick.collapse', undefined, '收起') : t('quick.camera', undefined, '相机（长按切换系统相机）')}
            style={{ width: sideBtnSize, height: sideBtnSize }}
            onPointerDown={startCamPress}
            onPointerMove={moveCamPress}
            onPointerCancel={clearCamPress}
            onPointerLeave={clearCamPress}
            onTouchEnd={finishCamTouchEnd}
            onContextMenu={handleCamContextMenu}
            onClick={() => handleCamClick(() => setOpen(false))}
          >
            {renderBlendedIcon('photo_camera', 'expand_more', rightClosedIconRef, rightOpenIconRef, 22, 22)}
          </button>
        </div>

        {hasPortraitContent && renderPhrasesAndTabs()}
      </div>

      {renderReorderOverlays()}
      {renderContextMenu()}
    </>
  );
});
