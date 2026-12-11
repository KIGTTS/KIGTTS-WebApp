import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { QuickPhrase } from '../../types/app';
import { SymbolIcon } from '../../components/BrandMark';
import { useReorder } from '../../components/useReorder';
import { hexLuminance } from '../../theme/colorEngine';
import {
  createLandscapePanelGeometry,
  createPortraitPanelGeometry,
  HOME_PANEL_SIZES,
  LANDSCAPE_PANEL_SIZES,
  quickPhraseColumns,
} from './panelGeometry';

const { COLLAPSED: COLLAPSED_H, PEEK: PEEK_H, ROW_HEIGHT } = HOME_PANEL_SIZES;
const { COLLAPSED: COLLAPSED_W, CHROME: LANDSCAPE_CHROME } = LANDSCAPE_PANEL_SIZES;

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
}) => {
  const {
    persisted,
    updatePersisted,
    navigate,
    triggerPhrase,
    speakText,
    listening,
    toggleListening,
    showToast,
    haptic,
  } = useApp();
  const { t } = useI18n();

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const phraseScrollRef = useRef<HTMLDivElement | null>(null);
  const [sheetInnerWidth, setSheetInnerWidth] = useState(372);
  const [contextPhrase, setContextPhrase] = useState<{ phrase: QuickPhrase; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [liveExtent, setLiveExtent] = useState<number | null>(null);
  const [handlePressed, setHandlePressed] = useState(false);
  const [pressedTileIdx, setPressedTileIdx] = useState<number | null>(null);
  const [pressedTabIdx, setPressedTabIdx] = useState<number | null>(null);

  const dragRef = useRef<{
    startCoord: number;
    startExtent: number;
    startedClosed: boolean;
    lastCoord: number;
    lastTime: number;
    velocityPxPerSec: number;
    lastAnchor: number;
    moved: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const extentRafRef = useRef<number | null>(null);
  const pendingExtentRef = useRef<number | null>(null);

  const scheduleLiveExtent = (val: number) => {
    pendingExtentRef.current = val;
    if (extentRafRef.current === null) {
      extentRafRef.current = requestAnimationFrame(() => {
        extentRafRef.current = null;
        if (pendingExtentRef.current !== null) {
          setLiveExtent(pendingExtentRef.current);
        }
      });
    }
  };

  const cancelLiveExtentRaf = () => {
    if (extentRafRef.current !== null) {
      cancelAnimationFrame(extentRafRef.current);
      extentRafRef.current = null;
    }
    pendingExtentRef.current = null;
  };

  useEffect(() => () => cancelLiveExtentRaf(), []);

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(160, Math.round(entry.contentRect.width - 16));
        setSheetInnerWidth((prev) => (prev === nextW ? prev : nextW));
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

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

  // Target settled extents snapped strictly to stepped anchors
  const settledPortraitH = open
    ? portraitGeo.nearest(Math.max(PEEK_H, Math.min(portraitGeo.maximum, height)))
    : COLLAPSED_H;
  const settledLandscapeW = open
    ? landscapeGeo.widthFor(Math.max(1, Math.min(landscapeGeo.maximumColumns, columns)))
    : COLLAPSED_W;

  const currentPortraitH = liveExtent !== null && !landscape ? liveExtent : settledPortraitH;
  const currentLandscapeW = liveExtent !== null && landscape ? liveExtent : settledLandscapeW;

  const progress = landscape
    ? Math.min(
        1,
        Math.max(
          0,
          (currentLandscapeW - COLLAPSED_W) / Math.max(1, landscapeGeo.widthFor(1) - COLLAPSED_W),
        ),
      )
    : Math.min(1, Math.max(0, (currentPortraitH - COLLAPSED_H) / (PEEK_H - COLLAPSED_H)));

  // Exact 1.0.2 thresholds (HomePanels.kt:26, QuickTextPanel.kt:28,34, LandscapeQuickPanel.kt:43)
  const hasPortraitContent = !landscape && (open || currentPortraitH > 80);
  const hasLandscapeContent = landscape && (open || currentLandscapeW >= 136);
  const panelBackdropShown = open || progress > 0.04;
  const singleRow = !landscape && currentPortraitH <= 192;
  const gridCols = landscape
    ? landscapeGeo.columnsAt(currentLandscapeW)
    : quickPhraseColumns(sheetInnerWidth);

  const categoryOpacity = landscape
    ? Math.min(
        1,
        Math.max(0, (currentLandscapeW - 136) / Math.max(1, landscapeGeo.widthFor(1) - 136)),
      )
    : Math.min(1, Math.max(0, (currentPortraitH - 96) / (PEEK_H - 96)));

  // Long-press quick sort inside the Home drawer (QuickPhraseDragOverlay.kt + QuickTextPanel.kt)
  const visiblePhraseKeys = useMemo(() => visiblePhrases.map((p) => p.id), [visiblePhrases]);
  const quickReorder = useReorder({
    keys: visiblePhraseKeys,
    horizontalOnly: singleRow,
    scrollContainerRef: phraseScrollRef,
    inkScreen: ink,
    onStep: () => haptic(8),
    onMove: (fromId, toId) => {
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
    onStationaryHold: (id, x, y) => {
      const phrase = visiblePhrases.find((p) => p.id === id);
      if (phrase) setContextPhrase({ phrase, x, y });
    },
  });

  const sideBtnSize = Math.round(48 - 16 * progress);
  const chromeHeight = Math.round(64 - 16 * progress);

  const commitPortraitAnchor = (anchor: number) => {
    if (anchor <= COLLAPSED_H) {
      setOpen(false);
    } else {
      const snapped = portraitGeo.nearest(Math.max(PEEK_H, Math.min(portraitGeo.maximum, anchor)));
      setOpen(true);
      setHeight(snapped);
      updatePersisted((prev) => ({ ...prev, lastExpandedPanelHeight: snapped }));
    }
  };

  const commitLandscapeAnchor = (anchor: number) => {
    if (anchor <= COLLAPSED_W) {
      setOpen(false);
    } else {
      const cols = landscapeGeo.columnsAt(anchor);
      setOpen(true);
      setColumns(cols);
      updatePersisted((prev) => ({ ...prev, panelColumns: cols }));
    }
  };

  const handleToggleSheet = () => {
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
  };

  const renderPhraseTile = (phrase: QuickPhrase, idx: number, total: number) => {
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
    const showTwoLines = titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;

    const hiddenSlot = quickReorder.isHiddenSlot(phrase.id);

    return (
      <button
        key={phrase.id}
        ref={quickReorder.registerItem(phrase.id)}
        type="button"
        className="phrase-tile"
        style={{
          borderRadius: resolveConnectedTileCorners(
            idx,
            total,
            gridCols,
            singleRow,
            pressedTileIdx,
            ink,
            cornerOuter,
            cornerInner,
          ),
          height: singleRow ? '100%' : ROW_HEIGHT,
          width: singleRow ? 164 : '100%',
          flexShrink: 0,
          background: customBg,
          color: customFg,
          opacity: hiddenSlot ? 0 : 1,
          pointerEvents: hiddenSlot ? 'none' : undefined,
        }}
        onPointerDown={(e) => {
          setPressedTileIdx(idx);
          quickReorder.startLongPressDrag(phrase.id, e, 360);
        }}
        onPointerUp={() => setPressedTileIdx(null)}
        onPointerLeave={() => setPressedTileIdx((cur) => (cur === idx ? null : cur))}
        onPointerCancel={() => setPressedTileIdx(null)}
        onClick={() => {
          if (quickReorder.shouldSuppressClick()) return;
          triggerPhrase(phrase);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextPhrase({ phrase, x: e.clientX, y: e.clientY });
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
  };

  // Exact QuickTextContent layout: single horizontal 8px padding container (vertical 8px in landscape)
  // so phrase grid/row AND CategoryTabs align flush with top chrome buttons!
  const renderPhrasesAndTabs = () => (
    <div
      className={`quick-content-pane ${landscape ? 'is-landscape' : ''}`}
      style={{ opacity: Math.min(1, progress * 1.45) }}
    >
      <div
        ref={phraseScrollRef}
        key={singleRow ? 'row' : 'grid'}
        className="quick-phrases-scroll"
        style={{
          overflowY: singleRow ? 'hidden' : 'auto',
          overflowX: singleRow ? 'auto' : 'hidden',
        }}
      >
        {visiblePhrases.length === 0 ? (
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
            <span>此分组暂无快捷文本</span>
            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
              onClick={onEditQuickTexts}
            >
              去添加
            </button>
          </div>
        ) : singleRow ? (
          <div style={{ display: 'flex', gap: 4, height: '100%', alignItems: 'stretch' }}>
            {visiblePhrases.map((p, i) => renderPhraseTile(p, i, visiblePhrases.length))}
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
              gap: 4,
            }}
          >
            {visiblePhrases.map((p, i) => renderPhraseTile(p, i, visiblePhrases.length))}
          </div>
        )}
      </div>

      {/* Category Tabs Bar (CategoryTabs.kt + ElasticTab.kt) */}
      <div className="cat-tabs-bar" style={{ opacity: categoryOpacity }}>
        {persisted.categories.map((cat, idx) => {
          const active = cat.name === selectedCat;
          return (
            <button
              key={cat.name}
              type="button"
              className={`cat-tab-btn ${active ? 'is-active' : ''}`}
              style={{
                borderRadius: resolveTabCorners(
                  idx,
                  persisted.categories.length,
                  active,
                  pressedTabIdx,
                  ink,
                ),
              }}
              onPointerDown={() => setPressedTabIdx(idx)}
              onPointerUp={() => setPressedTabIdx(null)}
              onPointerLeave={() => setPressedTabIdx((cur) => (cur === idx ? null : cur))}
              onPointerCancel={() => setPressedTabIdx(null)}
              onClick={() => updatePersisted((prev) => ({ ...prev, selectedCategory: cat.name }))}
            >
              <SymbolIcon name={cat.icon || 'chat'} size={16} variant="symbol" filled={active} />
              <span>{cat.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  // Context menu for phrase tile (portaled to body so sheet backdrop-filter never hijacks fixed coordinates)
  const renderContextMenu = () =>
    contextPhrase &&
    createPortal(
      <>
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 800 }}
          onClick={() => setContextPhrase(null)}
        />
        <div
          className="popup-menu"
          style={{
            position: 'fixed',
            zIndex: 810,
            left: Math.min(window.innerWidth - 220, Math.max(12, contextPhrase.x)),
            top: Math.min(window.innerHeight - 200, Math.max(12, contextPhrase.y)),
            transformOrigin: 'top left',
          }}
        >
          <button
            type="button"
            className="popup-menu-item"
            onClick={() => {
              speakText(contextPhrase.phrase.text);
              setContextPhrase(null);
            }}
          >
            <SymbolIcon name="volume_up" size={20} />
            <span>直接朗读</span>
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
            <span>管理快捷文本</span>
          </button>
          <button
            type="button"
            className="popup-menu-item"
            onClick={() => {
              const p = contextPhrase.phrase;
              updatePersisted((prev) => ({
                ...prev,
                phrases: [
                  ...prev.phrases,
                  { ...p, id: `phrase_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
                ],
              }));
              showToast('已复制卡片');
              setContextPhrase(null);
            }}
          >
            <SymbolIcon name="content_copy" size={20} />
            <span>复制卡片</span>
          </button>
          <button
            type="button"
            className="popup-menu-item"
            style={{ color: 'var(--md-sys-color-error)' }}
            onClick={() => {
              const id = contextPhrase.phrase.id;
              updatePersisted((prev) => ({
                ...prev,
                phrases: prev.phrases.filter((p) => p.id !== id),
              }));
              showToast('已删除卡片');
              setContextPhrase(null);
            }}
          >
            <SymbolIcon name="delete_outline" size={20} />
            <span>删除</span>
          </button>
        </div>
      </>,
      document.body,
    );

  // Morphing Icon Blend helper (matching ToolIconBlend in SheetChrome.kt)
  const renderBlendedIcon = (closedIcon: string, openIcon: string, closedSize = 22, openSize = 18) => (
    <span
      style={{
        position: 'relative',
        width: 24,
        height: 24,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <SymbolIcon
        name={closedIcon}
        size={closedSize}
        style={{
          position: 'absolute',
          opacity: 1 - progress,
          transform: `scale(${1 - 0.18 * progress})`,
          transition: dragging ? 'none' : 'opacity 200ms ease, transform 200ms ease',
        }}
      />
      <SymbolIcon
        name={openIcon}
        size={openSize}
        style={{
          position: 'absolute',
          opacity: progress,
          transform: `scale(${0.82 + 0.18 * progress})`,
          transition: dragging ? 'none' : 'opacity 200ms ease, transform 200ms ease',
        }}
      />
    </span>
  );

  // LANDSCAPE RIGHT SIDE PANEL (LandscapeQuickPanel.kt + LandscapePanelGeometry.kt)
  if (landscape) {
    const pulling = !ink && (dragging || handlePressed);
    const chromeWidth = Math.round(LANDSCAPE_CHROME + 24 * (1 - progress));
    const pillW = Math.max(
      2,
      Math.round(
        handlePressed && !open && !ink
          ? 44
          : 48 - 44 * progress + (pulling ? 3 * progress : 0),
      ),
    );
    const pillLength = pulling ? 88 : 76;
    const pillH = Math.round(160 * (1 - progress) + pillLength * progress);
    const pillRadius = Math.max(
      0,
      Math.round(handlePressed && !open && !ink ? 8 : 24 - 22 * progress),
    );

    return (
      <>
        <div
          ref={sheetRef}
          className={`quick-sheet-landscape ${panelBackdropShown ? 'is-open' : ''} ${dragging ? 'is-dragging' : ''} ${hasBackdrop ? 'has-backdrop' : ''}`}
          style={{
            width: currentLandscapeW,
            borderRadius: panelBackdropShown
              ? 'var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home) var(--kigtts-corner-inner)'
              : 'var(--kigtts-corner-home)',
          }}
        >
          {/* Vertical Sheet Chrome (LandscapeQuickPanel.kt) */}
          <div
            style={{
              width: chromeWidth,
              flexShrink: 0,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 0',
              gap: 8,
            }}
          >
            <button
              type="button"
              className={`dock-circle-btn ${dragging ? 'is-dragging' : ''}`}
              title={open ? t('quick.edit', undefined, '编辑快捷文本') : t('quick.camera', undefined, '相机')}
              style={{ width: sideBtnSize, height: sideBtnSize }}
              onClick={() => (open ? onEditQuickTexts() : navigate({ name: 'camera' }))}
            >
              {renderBlendedIcon('photo_camera', 'edit', 22, 18)}
            </button>

            <div
              style={{
                flex: 1,
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: open ? 'col-resize' : 'pointer',
                touchAction: 'none',
              }}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setHandlePressed(true);
                dragRef.current = {
                  startCoord: e.clientX,
                  startExtent: currentLandscapeW,
                  startedClosed: !open,
                  lastCoord: e.clientX,
                  lastTime: performance.now(),
                  velocityPxPerSec: 0,
                  lastAnchor: landscapeGeo.anchors.reduce((b, a) =>
                    Math.abs(a - currentLandscapeW) < Math.abs(b - currentLandscapeW) ? a : b,
                  ),
                  moved: false,
                };
              }}
              onPointerMove={(e) => {
                if (!dragRef.current) return;
                const now = performance.now();
                const dt = Math.max(0.008, (now - dragRef.current.lastTime) / 1000);
                // Positive velocity = dragging LEFT (expanding)
                const instantVel = (dragRef.current.lastCoord - e.clientX) / dt;
                dragRef.current.velocityPxPerSec =
                  dragRef.current.velocityPxPerSec * 0.4 + instantVel * 0.6;
                dragRef.current.lastCoord = e.clientX;
                dragRef.current.lastTime = now;
                const dx = dragRef.current.startCoord - e.clientX;
                if (Math.abs(dx) > 6) {
                  dragRef.current.moved = true;
                  setDragging(true);
                }
                if (!dragRef.current.moved) return;
                const rawW = dragRef.current.startExtent + dx;
                const dampedW = landscapeGeo.damp(rawW);
                const nearestStop = landscapeGeo.anchors.reduce((b, a) =>
                  Math.abs(a - dampedW) < Math.abs(b - dampedW) ? a : b,
                );
                if (nearestStop !== dragRef.current.lastAnchor && Math.abs(dampedW - nearestStop) <= 14) {
                  dragRef.current.lastAnchor = nearestStop;
                  haptic(8);
                }
                scheduleLiveExtent(dampedW);
              }}
              onPointerUp={() => {
                setHandlePressed(false);
                const latestPending = pendingExtentRef.current;
                cancelLiveExtentRaf();
                const dr = dragRef.current;
                dragRef.current = null;
                setDragging(false);
                if (!dr?.moved) {
                  setLiveExtent(null);
                  handleToggleSheet();
                  return;
                }
                const cur = latestPending ?? liveExtent ?? currentLandscapeW;
                setLiveExtent(null);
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
                setHandlePressed(false);
                dragRef.current = null;
                setDragging(false);
                setLiveExtent(null);
              }}
            >
              <div
                className={`dock-main-pill ${dragging ? 'is-dragging' : ''}`}
                style={{
                  width: pillW,
                  height: pillH,
                  borderRadius: pillRadius,
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    opacity: Math.max(0, 1 - progress * 1.4),
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                    pointerEvents: 'none',
                  }}
                >
                  <SymbolIcon name="text_snippet" size={Math.round(22 - 6 * progress)} />
                  <span style={{ writingMode: 'vertical-rl', letterSpacing: 2, fontSize: 13 }}>
                    {t('quick.dock', undefined, '快捷文本')}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className={`dock-circle-btn ${dragging ? 'is-dragging' : ''}`}
              title={open ? t('quick.collapse', undefined, '收起') : t('quick.sketch', undefined, '画板')}
              style={{ width: sideBtnSize, height: sideBtnSize }}
              onClick={() => (open ? setOpen(false) : navigate({ name: 'sketch' }))}
            >
              {renderBlendedIcon('draw', 'chevron_right', 22, 20)}
            </button>
          </div>

          {hasLandscapeContent && renderPhrasesAndTabs()}
        </div>
        {renderContextMenu()}
      </>
    );
  }

  // PORTRAIT BOTTOM SHEET (HomePanels.kt + HomeSheetMotion.kt + PortraitPanelGeometry.kt + SheetChrome.kt)
  const pulling = !ink && (dragging || handlePressed);
  const pillHeight = Math.round(48 - 43 * progress + (pulling ? 2 * progress : 0));
  const pillRadius = Math.round(24 - 21.5 * progress);
  const gripWidth = pulling ? 88 : 76;

  return (
    <>
      <div
        ref={sheetRef}
        className={`quick-sheet-portrait ${panelBackdropShown ? 'is-open' : ''} ${dragging ? 'is-dragging' : ''} ${hasBackdrop ? 'has-backdrop' : ''}`}
        style={{
          height: currentPortraitH,
          borderRadius: panelBackdropShown
            ? 'var(--kigtts-corner-inner) var(--kigtts-corner-inner) var(--kigtts-corner-home) var(--kigtts-corner-home)'
            : 'var(--kigtts-corner-home)',
        }}
      >
        {/* Morphing Sheet Chrome Bar (SheetChrome.kt) */}
        <div
          style={{
            height: chromeHeight,
            marginTop: Math.round((COLLAPSED_H - 64) / 2 * (1 - progress)),
            padding: '0 8px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
            transition: dragging ? 'none' : 'height 260ms cubic-bezier(0.4, 0, 0.2, 1), margin-top 260ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        >
          <button
            type="button"
            className={`dock-circle-btn ${dragging ? 'is-dragging' : ''}`}
            title={open ? t('quick.edit', undefined, '编辑快捷文本') : t('quick.sketch', undefined, '画板')}
            style={{ width: sideBtnSize, height: sideBtnSize }}
            onClick={() => (open ? onEditQuickTexts() : navigate({ name: 'sketch' }))}
          >
            {renderBlendedIcon('draw', 'edit', 22, 18)}
          </button>

          {/* Center morphing primary pill / stepped drag handle */}
          <div
            style={{
              flex: 1,
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: open ? 'row-resize' : 'pointer',
              touchAction: 'none',
            }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setHandlePressed(true);
              dragRef.current = {
                startCoord: e.clientY,
                startExtent: currentPortraitH,
                startedClosed: !open,
                lastCoord: e.clientY,
                lastTime: performance.now(),
                velocityPxPerSec: 0,
                lastAnchor: portraitGeo.nearest(currentPortraitH),
                moved: false,
              };
              if (!open) {
                longPressTimerRef.current = window.setTimeout(() => {
                  if (dragRef.current && !dragRef.current.moved) {
                    dragRef.current.moved = true;
                    toggleListening('subtitle');
                    showToast(listening ? '已停止语音输入' : '语音直输字幕已开始');
                  }
                }, 550);
              }
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return;
              const now = performance.now();
              const dt = Math.max(0.008, (now - dragRef.current.lastTime) / 1000);
              // Positive velocity = dragging UP (expanding)
              const instantVel = (dragRef.current.lastCoord - e.clientY) / dt;
              dragRef.current.velocityPxPerSec =
                dragRef.current.velocityPxPerSec * 0.4 + instantVel * 0.6;
              dragRef.current.lastCoord = e.clientY;
              dragRef.current.lastTime = now;
              const dy = dragRef.current.startCoord - e.clientY;
              if (Math.abs(dy) > 8) {
                dragRef.current.moved = true;
                setDragging(true);
                if (longPressTimerRef.current) {
                  clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = null;
                }
              }
              if (!dragRef.current.moved) return;
              const rawH = dragRef.current.startExtent + dy;
              const dampedH = portraitGeo.damp(rawH);
              const nearestStop = portraitGeo.nearest(dampedH);
              if (nearestStop !== dragRef.current.lastAnchor && Math.abs(dampedH - nearestStop) <= 14) {
                dragRef.current.lastAnchor = nearestStop;
                haptic(8);
              }
              scheduleLiveExtent(dampedH);
            }}
            onPointerUp={() => {
              setHandlePressed(false);
              const latestPending = pendingExtentRef.current;
              cancelLiveExtentRaf();
              if (longPressTimerRef.current) {
                clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
              const dr = dragRef.current;
              dragRef.current = null;
              setDragging(false);
              if (!dr?.moved) {
                setLiveExtent(null);
                handleToggleSheet();
                return;
              }
              // Exact HomeSheetMotion.kt + PortraitPanelGeometry.kt stepped row settle:
              // COLLAPSED (72), PEEK (184 = 1 row), 276 (2 rows), 368 (3 rows), 460 (4 rows)...
              const cur = latestPending ?? liveExtent ?? currentPortraitH;
              setLiveExtent(null);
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
              setHandlePressed(false);
              cancelLiveExtentRaf();
              if (longPressTimerRef.current) {
                clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
              dragRef.current = null;
              setDragging(false);
              setLiveExtent(null);
            }}
          >
            <div
              className={`dock-main-pill ${dragging ? 'is-dragging' : ''} ${handlePressed && !open && !ink ? 'is-pressed-closed' : ''}`}
              style={{
                width:
                  progress <= 0.01
                    ? '100%'
                    : progress >= 0.99
                    ? `${gripWidth}px`
                    : `calc(${(1 - progress) * 100}% + ${Math.round(gripWidth * progress)}px)`,
                maxWidth: '100%',
                height: pillHeight,
                borderRadius: pillRadius,
              }}
            >
              <div
                style={{
                  opacity: Math.max(0, 1 - progress * 1.45),
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                }}
              >
                <SymbolIcon name="text_snippet" size={Math.round(22 - 6 * progress)} />
                <span>{t('quick.dock', undefined, '快捷文本')}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className={`dock-circle-btn ${dragging ? 'is-dragging' : ''}`}
            title={open ? t('quick.collapse', undefined, '收起') : t('quick.camera', undefined, '相机')}
            style={{ width: sideBtnSize, height: sideBtnSize }}
            onClick={() => (open ? setOpen(false) : navigate({ name: 'camera' }))}
          >
            {renderBlendedIcon('photo_camera', 'expand_more', 22, 22)}
          </button>
        </div>

        {hasPortraitContent && renderPhrasesAndTabs()}
      </div>
      {quickReorder.overlay &&
        (() => {
          const ov = quickReorder.overlay;
          const idx = visiblePhrases.findIndex((p) => p.id === ov.key);
          const phrase = visiblePhrases[idx];
          if (!phrase) return null;
          const customBg = !ink && phrase.colorMode === 'CUSTOM' ? phrase.color : undefined;
          const customFg = customBg
            ? hexLuminance(customBg) > 0.42
              ? '#1A1C1C'
              : '#FFFFFF'
            : undefined;
          const titleTrim = phrase.title.trim();
          const textTrim = phrase.text.trim();
          const showTwoLines =
            titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;
          return (
            <div
              className={`reorder-floating-overlay ${ov.settling ? 'is-settling' : ''} ${ov.landed ? 'is-landed' : ''}`}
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
                    visiblePhrases.length,
                    gridCols,
                    singleRow,
                    null,
                    ink,
                    cornerOuter,
                    cornerInner,
                  ),
                  background: customBg,
                  color: customFg,
                }}
              >
                <div
                  className="phrase-tile-title"
                  style={{ WebkitLineClamp: showTwoLines ? 1 : 2 }}
                >
                  {titleTrim || textTrim}
                </div>
                {showTwoLines && <div className="phrase-tile-sub">{textTrim}</div>}
              </div>
            </div>
          );
        })()}
      {renderContextMenu()}
    </>
  );
});
