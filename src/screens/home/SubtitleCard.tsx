import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp, getMediaObjectUrl } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { GestureShapeId, SubtitleAlignment } from '../../types/app';
import { DetentSlider, ElasticButtonGroup, ModalDialog, PopupMenu } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { LedCanvas, LedStyleDialog } from './LedCanvas';
import { clearSubtitleFitCache, measureFittingSubtitleSize } from './subtitleAutoSize';
import { usePinchFontZoom } from '../../utils/usePinchFontZoom';

const ALIGNMENTS: { id: SubtitleAlignment; labelKey: string; label: string; justify: string; align: string; textAlign: 'left' | 'center' | 'right' }[] = [
  { id: 'TOP_LEFT', labelKey: 'subtitle.alignment.top_left', label: '左上', justify: 'flex-start', align: 'flex-start', textAlign: 'left' },
  { id: 'TOP_CENTER', labelKey: 'subtitle.alignment.top_center', label: '上中', justify: 'center', align: 'flex-start', textAlign: 'center' },
  { id: 'TOP_RIGHT', labelKey: 'subtitle.alignment.top_right', label: '右上', justify: 'flex-end', align: 'flex-start', textAlign: 'right' },
  { id: 'CENTER_LEFT', labelKey: 'subtitle.alignment.center_left', label: '左中', justify: 'flex-start', align: 'center', textAlign: 'left' },
  { id: 'CENTER', labelKey: 'subtitle.alignment.center', label: '居中', justify: 'center', align: 'center', textAlign: 'center' },
  { id: 'CENTER_RIGHT', labelKey: 'subtitle.alignment.center_right', label: '右中', justify: 'flex-end', align: 'center', textAlign: 'right' },
  { id: 'BOTTOM_LEFT', labelKey: 'subtitle.alignment.bottom_left', label: '左下', justify: 'flex-start', align: 'flex-end', textAlign: 'left' },
  { id: 'BOTTOM_CENTER', labelKey: 'subtitle.alignment.bottom_center', label: '下中', justify: 'center', align: 'flex-end', textAlign: 'center' },
  { id: 'BOTTOM_RIGHT', labelKey: 'subtitle.alignment.bottom_right', label: '右下', justify: 'flex-end', align: 'flex-end', textAlign: 'right' },
];

function detectGestureShape(pts: { x: number; y: number }[]): GestureShapeId | null {
  if (pts.length < 10) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 60 && h < 60) return null;

  // Count significant vertical direction reversals
  let dirY = 0;
  let reversalsY = 0;
  let dirX = 0;
  let reversalsX = 0;
  const step = Math.max(1, Math.floor(pts.length / 18));
  for (let i = step; i < pts.length; i += step) {
    const dx = pts[i].x - pts[i - step].x;
    const dy = pts[i].y - pts[i - step].y;
    if (Math.abs(dy) > 12) {
      const nd = dy > 0 ? 1 : -1;
      if (dirY !== 0 && nd !== dirY) reversalsY++;
      dirY = nd;
    }
    if (Math.abs(dx) > 12) {
      const nd = dx > 0 ? 1 : -1;
      if (dirX !== 0 && nd !== dirX) reversalsX++;
      dirX = nd;
    }
  }
  const start = pts[0];
  const end = pts[pts.length - 1];
  const startTop = start.y < minY + h * 0.45;
  const endBottom = end.y > minY + h * 0.55;

  if (reversalsY >= 3) {
    return startTop ? 'w_shape' : 'm_shape';
  }
  if (reversalsX >= 2 && startTop && endBottom) {
    return w > h * 0.85 ? 'z_shape' : 'lightning';
  }
  return null;
}

export const SubtitleCard: React.FC<{
  neighbors: { above?: boolean; below?: boolean; start?: boolean; end?: boolean };
  editing: boolean;
  setEditing: (v: boolean) => void;
  hasBackdrop: boolean;
  onOpenListeningSettings: () => void;
}> = React.memo(({ neighbors, editing, setEditing, hasBackdrop, onOpenListeningSettings }) => {
  const {
    persisted,
    updatePersisted,
    setSubtitleAppearance,
    setLed,
    subtitleText,
    setSubtitleText,
    setSubtitleHtml,
    subtitleFlipped,
    setSubtitleFlipped,
    subtitleFullscreen,
    setSubtitleFullscreen,
    activeMedia,
    setActiveMedia,
    mediaScale,
    setMediaScale,
    speaking,
    speakText,
    stopSpeaking,
    listening,
    voiceInputActive,
    captionsVisible,
    setCaptionsVisible,
    toggleListening,
    stopListening,
    triggerPhrase,
    showToast,
    haptic,
  } = useApp();
  const { t } = useI18n();

  const cardRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const toolbarStartRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [bodyWidth, setBodyWidth] = useState(340);
  const [bodyHeight, setBodyHeight] = useState(320);
  const [fontRev, setFontRev] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 112, left: 20 });
  const [fontBar, setFontBar] = useState(false);
  const [alignDialog, setAlignDialog] = useState(false);
  const [weightDialog, setWeightDialog] = useState(false);
  const [ledDialog, setLedDialog] = useState(false);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);

  const editingEnteredAtRef = useRef(0);
  const hadFocusInSessionRef = useRef(false);
  const kbOpenedInSessionRef = useRef(false);
  const composingRef = useRef(false);
  const shiftEnterPendingRef = useRef(false);
  const lastEnterSpeakAtRef = useRef(0);
  const speakTextRef = useRef(speakText);
  speakTextRef.current = speakText;
  const triggerEnterSpeak = () => {
    const now = performance.now();
    if (now - lastEnterSpeakAtRef.current < 120) return;
    lastEnterSpeakAtRef.current = now;
    speakTextRef.current();
  };
  const [compositionText, setCompositionText] = useState<string | null>(null);

  // Native DOM `beforeinput` listener on <textarea>: React 18's synthetic `onBeforeInput`
  // does not map reliably to real InputEvent.inputType ('insertLineBreak' / 'insertParagraph')
  // fired by iOS/Android soft keyboards and Chromium CDP.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const onNativeBeforeInput = (e: InputEvent) => {
      if (composingRef.current || e.isComposing) return;
      if (
        e.inputType === 'insertLineBreak' ||
        e.inputType === 'insertParagraph' ||
        e.data === '\n' ||
        e.data === '\r'
      ) {
        if (shiftEnterPendingRef.current) {
          shiftEnterPendingRef.current = false;
          return;
        }
        if (e.cancelable) e.preventDefault();
        triggerEnterSpeak();
      }
    };
    ta.addEventListener('beforeinput', onNativeBeforeInput);
    return () => ta.removeEventListener('beforeinput', onNativeBeforeInput);
  }, []);

  // Ensure textarea receives focus without scrolling the viewport if entered programmatically
  useEffect(() => {
    if (!editing) {
      hadFocusInSessionRef.current = false;
      kbOpenedInSessionRef.current = false;
      composingRef.current = false;
      setCompositionText(null);
      const ta = textareaRef.current;
      if (ta) {
        ta.classList.remove('is-editing');
        ta.classList.add('is-standby');
        if (document.activeElement === ta) {
          ta.blur();
        }
      }
      return;
    }
    const checkKb = () => {
      if (document.documentElement.dataset.keyboardOpen === 'true') {
        kbOpenedInSessionRef.current = true;
      }
    };
    checkKb();
    const ta = textareaRef.current;
    if (ta && document.activeElement !== ta) {
      ta.focus({ preventScroll: true });
    }
    window.visualViewport?.addEventListener('resize', checkKb);
    return () => {
      window.visualViewport?.removeEventListener('resize', checkKb);
    };
  }, [editing]);

  // Auto-exit subtitle editing mode when the mobile soft keyboard is dismissed
  useEffect(() => {
    if (!editing) return;
    const onKeyboardClosed = () => {
      if (performance.now() - editingEnteredAtRef.current < 500) return;
      if (fontBar || menuOpen || weightDialog || alignDialog || ledDialog) return;
      textareaRef.current?.blur();
      setEditing(false);
    };
    window.addEventListener('kigtts:keyboard-closed', onKeyboardClosed);
    return () => window.removeEventListener('kigtts:keyboard-closed', onKeyboardClosed);
  }, [editing, fontBar, menuOpen, weightDialog, alignDialog, ledDialog, setEditing]);

  // Keep textarea focused when tapping toolbar/footer controls (Clear, Speak, CursorTrack) while editing
  const keepEditorFocusOnDown = (e: React.MouseEvent) => {
    if (!editing) return;
    const target = e.target as Element | null;
    if (target?.closest('input, select, textarea')) return;
    e.preventDefault();
  };

  // Relative CursorTrack touch strip state (CursorTrack.kt: 12px/char relative step, ±30% indicator travel, spring back to 0)
  const [cursorActive, setCursorActive] = useState(false);
  const [cursorDragOffset, setCursorDragOffset] = useState(0);
  const cursorDragRef = useRef<{ lastX: number; remainder: number; maxTravel: number } | null>(null);

  // Gesture stroke tracking
  const [gesturePath, setGesturePath] = useState<{ x: number; y: number }[]>([]);
  const gestureActiveRef = useRef(false);

  // Sync document editing attribute so iOS haptic overlays inside SubtitleCard yield while keyboard is open
  useEffect(() => {
    if (editing) {
      document.documentElement.dataset.subtitleEditing = 'true';
    } else {
      delete document.documentElement.dataset.subtitleEditing;
    }
    return () => {
      delete document.documentElement.dataset.subtitleEditing;
    };
  }, [editing]);

  // Long-press fullscreen tracking (`SubtitleInteractions.kt`: hold ~400ms without drag/pinch).
  // Uses touch events for touchscreens (immune to Android's 400ms pointercancel) and pointer events for mouse.
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ id: number; kind: 'touch' | 'mouse'; x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);
  const activePointersRef = useRef<Set<number>>(new Set());
  const suppressLongPressClickUntilRef = useRef(0);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const triggerLongPressFullscreen = () => {
    if (longPressTriggeredRef.current) return;
    cancelLongPress();
    window.getSelection()?.removeAllRanges();
    longPressTriggeredRef.current = true;
    suppressLongPressClickUntilRef.current = performance.now() + 650;
    gestureActiveRef.current = false;
    setGesturePath([]);
    haptic(18);
    setSubtitleFullscreen((f) => !f);
  };

  const startLongPressWatch = (id: number, kind: 'touch' | 'mouse', x: number, y: number) => {
    window.getSelection()?.removeAllRanges();
    cancelLongPress();
    longPressTriggeredRef.current = false;
    longPressOriginRef.current = { id, kind, x, y };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (pinchZoom.isPinchingRef.current || activePointersRef.current.size > 1) return;
      triggerLongPressFullscreen();
    }, 400);
  };

  useEffect(() => () => cancelLongPress(), []);
  useEffect(() => {
    if (editing) cancelLongPress();
  }, [editing]);

  // Keep activePointersRef clean even if a pointer ends outside .subtitle-body-wrap or target unmounts
  useEffect(() => {
    const clearPointer = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      if (longPressOriginRef.current?.kind === 'mouse' && longPressOriginRef.current.id === e.pointerId) {
        cancelLongPress();
      }
    };
    const syncTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        activePointersRef.current.clear();
      }
    };
    const clearAll = () => {
      activePointersRef.current.clear();
      cancelLongPress();
    };
    window.addEventListener('pointerup', clearPointer, { passive: true, capture: true });
    window.addEventListener('pointercancel', clearPointer, { passive: true, capture: true });
    window.addEventListener('touchend', syncTouchEnd, { passive: true, capture: true });
    window.addEventListener('touchcancel', syncTouchEnd, { passive: true, capture: true });
    window.addEventListener('blur', clearAll);
    return () => {
      window.removeEventListener('pointerup', clearPointer, true);
      window.removeEventListener('pointercancel', clearPointer, true);
      window.removeEventListener('touchend', syncTouchEnd, true);
      window.removeEventListener('touchcancel', syncTouchEnd, true);
      window.removeEventListener('blur', clearAll);
    };
  }, []);

  // Measure window width + subtitle body content box for exact 1.0.2 preferred size & binary-search auto-fit
  const syncBodyMetrics = () => {
    const body = bodyRef.current;
    if (body) {
      const cs = getComputedStyle(body);
      const pw = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const ph = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const nextW = Math.max(1, Math.round(body.clientWidth - pw));
      const nextH = Math.max(1, Math.round(body.clientHeight - ph));
      setBodyWidth((prev) => (prev === nextW ? prev : nextW));
      setBodyHeight((prev) => (prev === nextH ? prev : nextH));
    }
    setViewportWidth(window.innerWidth);
  };

  useLayoutEffect(() => {
    syncBodyMetrics();
  }, [editing]);

  useEffect(() => {
    let resizeRaf: number | null = null;
    let settleTimer: number | null = null;
    let pendingW: number | null = null;
    let pendingH: number | null = null;
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      syncBodyMetrics();
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    const commitPending = () => {
      resizeRaf = null;
      const w = pendingW;
      const h = pendingH;
      if (w !== null) setBodyWidth((prev) => (prev === w ? prev : w));
      if (h !== null) setBodyHeight((prev) => (prev === h ? prev : h));
    };

    const scheduleCommit = () => {
      if (document.documentElement.dataset.kigttsSheetDragging === 'true') {
        // Defer subtitle auto-fit re-measurement while the bottom/side quick-text sheet is being dragged
        return;
      }
      if (resizeRaf === null && pendingW !== null && pendingH !== null) {
        resizeRaf = requestAnimationFrame(commitPending);
      }
    };

    const onSheetSettled = () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      scheduleCommit();
      // Catch final box size right after the 260ms sheet snap transition finishes
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        if (body) {
          const cs = getComputedStyle(body);
          const pw = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
          const ph = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
          pendingW = Math.max(1, Math.round(body.clientWidth - pw));
          pendingH = Math.max(1, Math.round(body.clientHeight - ph));
        }
        scheduleCommit();
      }, 280);
    };

    const body = bodyRef.current;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === body) {
          pendingW = Math.max(1, Math.round(entry.contentRect.width));
          pendingH = Math.max(1, Math.round(entry.contentRect.height));
        }
      }
      scheduleCommit();
    });
    if (body) obs.observe(body);
    window.addEventListener('kigtts:sheet-settled', onSheetSettled);
    return () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.removeEventListener('kigtts:sheet-settled', onSheetSettled);
      obs.disconnect();
    };
  }, []);

  // Re-measure when custom web fonts finish loading
  useEffect(() => {
    let active = true;
    document.fonts?.ready.then(() => {
      if (active) {
        clearSubtitleFitCache();
        setFontRev((r) => r + 1);
      }
    });
    return () => {
      active = false;
    };
  }, [persisted.theme.fontFamily]);

  // Load media object URL when activeMedia changes
  useEffect(() => {
    let mounted = true;
    if (!activeMedia?.mediaId) {
      setMediaUrl(null);
      return;
    }
    getMediaObjectUrl(activeMedia.mediaId).then((url) => {
      if (mounted) setMediaUrl(url);
    });
    return () => {
      mounted = false;
    };
  }, [activeMedia?.mediaId]);

  const square = subtitleFullscreen || editing;
  const ink = persisted.theme.inkScreen;
  const ledEnabled = persisted.led.enabled && !ink && !activeMedia;
  const appearance = persisted.subtitleAppearance;
  const alignMeta = ALIGNMENTS.find((a) => a.id === appearance.alignment) ?? ALIGNMENTS[4];

  // Exact KIGTTS corner neighbor geometry
  const cornerStyle = useMemo(() => {
    if (square) return '0px';
    const outer = 'var(--kigtts-corner-home)';
    const inner = 'var(--kigtts-corner-inner)';
    const tl = neighbors.start || neighbors.above ? inner : outer;
    const tr = neighbors.end || neighbors.above ? inner : outer;
    const br = neighbors.end || neighbors.below ? inner : outer;
    const bl = neighbors.start || neighbors.below ? inner : outer;
    return `${tl} ${tr} ${br} ${bl}`;
  }, [neighbors, square]);

  const effectiveWeight = useMemo(() => {
    const themeBase = persisted.theme.fontWeight + (persisted.theme.fontBold ? 300 : 0);
    const base = appearance.customWeight ?? themeBase;
    return Math.max(100, Math.min(900, appearance.bold ? base + 300 : base));
  }, [appearance.customWeight, appearance.bold, persisted.theme.fontWeight, persisted.theme.fontBold]);

  // Exact 1.0.2 placeholder semantics (SubtitlePlaceholderStore.kt):
  // null => localized default ("点击输入文字"), explicit "" => hidden ("不显示")
  const placeholderText =
    persisted.subtitlePlaceholder === null
      ? t('subtitle.placeholder', undefined, '点击输入文字')
      : persisted.subtitlePlaceholder;

  // Preferred font size (`SubtitlePreferredSize.kt`: windowWidth * percent / 100)
  const preferredFontSize = useMemo(() => {
    return Math.max(12, Math.min(280, (viewportWidth * persisted.subtitleSizePercent) / 100));
  }, [viewportWidth, persisted.subtitleSizePercent]);

  const resolvedFontFamily = useMemo(() => {
    void fontRev;
    return (
      getComputedStyle(document.documentElement).getPropertyValue('--kigtts-font-family').trim() ||
      'system-ui, -apple-system, sans-serif'
    );
  }, [persisted.theme.fontFamily, fontRev]);

  // Independent viewport auto-fit for placeholder vs body text (`SubtitleAutoSize.kt` + `SubtitleInput.kt`).
  // Includes live IME composition text while editing so typed characters auto-size immediately.
  const activeMeasureText = editing && compositionText !== null ? compositionText : subtitleText;

  const fittedPlaceholderSize = useMemo(
    () =>
      activeMeasureText.length > 0 || !placeholderText
        ? preferredFontSize
        : measureFittingSubtitleSize(
            placeholderText,
            preferredFontSize,
            bodyWidth,
            bodyHeight,
            resolvedFontFamily,
            effectiveWeight,
          ),
    [activeMeasureText.length > 0, placeholderText, preferredFontSize, bodyWidth, bodyHeight, resolvedFontFamily, effectiveWeight],
  );

  const fittedTextSize = useMemo(
    () =>
      activeMeasureText.length > 0
        ? measureFittingSubtitleSize(
            activeMeasureText,
            preferredFontSize,
            bodyWidth,
            bodyHeight,
            resolvedFontFamily,
            effectiveWeight,
          )
        : fittedPlaceholderSize,
    [activeMeasureText, preferredFontSize, bodyWidth, bodyHeight, resolvedFontFamily, effectiveWeight, fittedPlaceholderSize],
  );

  // Two-finger pinch-to-zoom font size (`SubtitleZoom.kt`: 3%..50%), aware of live auto-fit ceiling
  const effectiveZoomPercent =
    viewportWidth > 0 ? Math.min(persisted.subtitleSizePercent, (fittedTextSize / viewportWidth) * 100) : persisted.subtitleSizePercent;

  const pinchZoom = usePinchFontZoom<HTMLDivElement>({
    enabled: !activeMedia || activeMedia.type === 'AUDIO',
    value: persisted.subtitleSizePercent,
    effectiveValue: effectiveZoomPercent,
    min: 3,
    max: 50,
    decimals: 1,
    onChange: (next) => updatePersisted((p) => ({ ...p, subtitleSizePercent: next })),
    onPinchStart: () => {
      cancelLongPress();
      gestureActiveRef.current = false;
      setGesturePath([]);
    },
  });

  // Keep editable <textarea> auto-fitted & vertically centered inside the live keyboard-adjusted viewport
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (!editing) {
      ta.style.height = '';
      ta.style.fontSize = '';
      return;
    }

    const body = bodyRef.current;
    let availH = bodyHeight;
    if (body) {
      const cs = getComputedStyle(body);
      const ph = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      availH = Math.max(40, Math.round(body.clientHeight - ph));
    }
    const maxBoxH = Math.max(40, availH);

    let appliedSize = fittedTextSize;
    ta.style.fontSize = `${appliedSize}px`;
    ta.style.height = '0px';

    // Real <textarea> scrollHeight check: catches caret wrap margin & compact keyboard viewports
    // so live typed text smoothly shrinks instead of overflowing/clipping inside the editor.
    if (activeMeasureText.length > 0 && ta.scrollHeight > maxBoxH + 1.5) {
      const floorSize = Math.min(14, preferredFontSize);
      let low = Math.floor(floorSize);
      let high = Math.floor(appliedSize);
      let best = floorSize;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        ta.style.fontSize = `${mid}px`;
        if (ta.scrollHeight <= maxBoxH + 1.5) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      appliedSize = best;
      ta.style.fontSize = `${appliedSize}px`;
    }

    const nextH = Math.min(maxBoxH, Math.max(Math.ceil(appliedSize * 1.25), ta.scrollHeight));
    ta.style.height = `${nextH}px`;
  }, [editing, subtitleText, compositionText, activeMeasureText, fittedTextSize, preferredFontSize, bodyWidth, bodyHeight, appearance.alignment]);

  // Move caret to end when entering edit mode (matching SubtitleInput.kt)
  useEffect(() => {
    const ta = textareaRef.current;
    if (editing && ta) {
      if (document.activeElement !== ta) {
        ta.focus({ preventScroll: true });
      }
      const len = ta.value.length;
      try {
        ta.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    } else if (!editing && ta && document.activeElement === ta) {
      ta.blur();
    }
  }, [editing]);

  const handleAddToQuickText = () => {
    const content = subtitleText.trim();
    if (!content) return;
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
          title: content.slice(0, 18),
          text: content,
          type: 'TEXT',
          colorMode: 'DEFAULT',
          color: '#038387',
          autoPlay: true,
        },
      ],
    }));
    showToast(t('subtitle.added_to_group', { group: cat }, `已添加到「${cat}」`));
  };

  const moveSubtitleCursor = (steps: number) => {
    const ta = textareaRef.current;
    if (!ta || steps === 0) return;
    ta.focus();
    const len = ta.value.length;
    const current = ta.selectionEnd ?? len;
    const next = Math.max(0, Math.min(len, current + steps));
    if (next !== current) {
      ta.setSelectionRange(next, next);
      haptic(6);
    }
  };

  const contentOpen = activeMedia !== null;

  return (
    <div
      ref={cardRef}
      className={[
        'subtitle-card',
        hasBackdrop ? 'has-backdrop' : '',
        square ? 'is-square' : '',
        ledEnabled ? 'is-led' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ borderRadius: cornerStyle }}
    >
      {/* LED Dot-Matrix Background Layer */}
      {ledEnabled && !editing && (
        <LedCanvas
          text={subtitleText}
          placeholder={placeholderText}
          settings={persisted.led}
          fontWeight={effectiveWeight}
          fontFamily={resolvedFontFamily}
          reducedMotion={appearance.reducedMotion}
        />
      )}

      {/* Top Editor Toolbar with FontToolbarSwap.kt transition */}
      <div className="subtitle-toolbar" onMouseDown={keepEditorFocusOnDown}>
        <div className="font-toolbar-swap">
          {fontBar && !contentOpen ? (
            <div key="font-bar" className="font-toolbar-pane is-bar" style={{ gap: 8 }}>
              <button
                type="button"
                className="elastic-btn is-icon-only is-first is-last"
                title={t('subtitle.reset_font_size', undefined, '恢复默认字号')}
                onClick={() =>
                  updatePersisted((p) => ({ ...p, subtitleSizePercent: 3800 / 393 }))
                }
              >
                <SymbolIcon name="restart_alt" size={17} />
              </button>
              <DetentSlider
                min={3}
                max={50}
                step={0.5}
                defaultValue={3800 / 393}
                value={persisted.subtitleSizePercent}
                ariaLabel={t('subtitle.font', undefined, '字幕字号')}
                onChange={(v) => updatePersisted((p) => ({ ...p, subtitleSizePercent: v }))}
              />
              <span style={{ fontSize: 12.5, fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 40, textAlign: 'right' }}>
                {persisted.subtitleSizePercent.toFixed(0)}%
              </span>
            </div>
          ) : (
            <div key="toolbar-strip" ref={toolbarStartRef} className="font-toolbar-pane" style={{ position: 'relative' }}>
              <ElasticButtonGroup
                actions={[
                  {
                    id: 'editor-menu',
                    label: t('subtitle.menu', undefined, '文本菜单'),
                    icon: 'more_vert',
                    iconOnly: true,
                    onClick: () => {
                      const rect = toolbarStartRef.current?.getBoundingClientRect();
                      if (rect) {
                        const menuW = 224;
                        const menuH = 310;
                        const top =
                          rect.bottom + 4 + menuH <= window.innerHeight - 12
                            ? rect.bottom + 4
                            : Math.max(12, window.innerHeight - menuH - 12);
                        const left = Math.min(window.innerWidth - menuW - 12, Math.max(8, rect.left));
                        setMenuPos({ top: Math.round(top), left: Math.round(left) });
                      }
                      setMenuOpen((o) => !o);
                    },
                  },
                  {
                    id: 'editor-flip',
                    label: t('subtitle.flip', undefined, '翻转字幕'),
                    icon: 'swap_vert',
                    iconOnly: true,
                    active: subtitleFlipped,
                    onClick: () => setSubtitleFlipped((f) => !f),
                  },
                  {
                    id: 'editor-listen',
                    label:
                      listening && !voiceInputActive
                        ? t('listening.stop', undefined, '停止聆听')
                        : captionsVisible
                          ? t('listening.close', undefined, '关闭聆听')
                          : t('listening.start', undefined, '开始聆听'),
                    icon: listening && !voiceInputActive ? 'graphic_eq' : 'hearing',
                    active: listening && !voiceInputActive,
                    onClick: () => {
                      // Match native AppViewModel.kt toggleCaptionPanel(): when caption listening
                      // or captions panel is already open, stop & dismiss instead of restarting.
                      if ((listening && !voiceInputActive) || captionsVisible) {
                        stopListening();
                        setCaptionsVisible(false);
                        return;
                      }
                      toggleListening('captions');
                    },
                    onLongPress: onOpenListeningSettings,
                  },
                  ...(ledEnabled
                    ? [
                        {
                          id: 'editor-led-style',
                          label: t('subtitle.led_short', undefined, '灯牌'),
                          icon: 'tune',
                          iconOnly: true,
                          onClick: () => setLedDialog(true),
                        },
                      ]
                    : []),
                ]}
              />

              {/* Dropdown Menu (EditorToolbar.kt) rendered via portal with enter + exit animation */}
              <PopupMenu
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                testId="subtitle-overflow-menu"
                zIndex={900}
                style={{
                  top: menuPos.top,
                  left: menuPos.left,
                  transformOrigin: 'top left',
                  maxHeight: '70dvh',
                  overflowY: 'auto',
                }}
              >
                {!contentOpen && (
                  <button
                    type="button"
                    className="popup-menu-item"
                    disabled={!subtitleText.trim()}
                    onClick={() => {
                      setMenuOpen(false);
                      handleAddToQuickText();
                    }}
                  >
                    <SymbolIcon name="add" size={20} />
                    <span>{t('quick.add_from_text', undefined, '添加到快捷文本')}</span>
                  </button>
                )}

                {activeMedia?.type === 'MEDIA' && (
                  <>
                    {(['FIT', 'FILL', 'ORIGINAL'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="popup-menu-item"
                        onClick={() => {
                          setMediaScale(m);
                          setMenuOpen(false);
                        }}
                      >
                        <SymbolIcon name={mediaScale === m ? 'check' : 'aspect_ratio'} size={20} />
                        <span>
                          {m === 'FIT'
                            ? t('subtitle.media.fit', undefined, '适应')
                            : m === 'FILL'
                              ? t('subtitle.media.fill', undefined, '填充')
                              : t('subtitle.media.original', undefined, '原始比例')}
                        </span>
                      </button>
                    ))}
                  </>
                )}

                <button
                  type="button"
                  className="popup-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setSubtitleFullscreen((f) => !f);
                  }}
                >
                  <SymbolIcon name={subtitleFullscreen ? 'fullscreen_exit' : 'fullscreen'} size={20} />
                  <span>{subtitleFullscreen ? t('subtitle.exit_fullscreen', undefined, '退出全屏') : t('subtitle.show_fullscreen', undefined, '全屏显示字幕')}</span>
                </button>

                {!ink && !contentOpen && (
                  <button
                    type="button"
                    className="popup-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setLed((prev) => ({ ...prev, enabled: !prev.enabled }));
                    }}
                  >
                    <SymbolIcon name="blur_on" size={20} />
                    <span>{t('subtitle.led_mode', undefined, 'LED 灯牌模式')}</span>
                    {persisted.led.enabled && (
                      <span className="popup-menu-item-trailing">
                        <SymbolIcon name="check" size={18} />
                      </span>
                    )}
                  </button>
                )}

                {ledEnabled && (
                  <button
                    type="button"
                    className="popup-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setLedDialog(true);
                    }}
                  >
                    <SymbolIcon name="tune" size={20} />
                    <span>{t('subtitle.led_style', undefined, 'LED 灯牌样式…')}</span>
                  </button>
                )}

                <button
                  type="button"
                  className="popup-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setWeightDialog(true);
                  }}
                >
                  <SymbolIcon name="tune" size={20} />
                  <span>{t('subtitle.adjust_weight', undefined, '调整字重')}</span>
                  <span className="popup-menu-item-trailing">{effectiveWeight}</span>
                </button>

                <button
                  type="button"
                  className="popup-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setSubtitleAppearance((prev) => ({ ...prev, bold: !prev.bold }));
                  }}
                >
                  <SymbolIcon name="format_bold" size={20} />
                  <span>{t(appearance.bold ? 'subtitle.bold_off' : 'subtitle.bold_on', undefined, '打开粗体')}</span>
                  {appearance.bold && (
                    <span className="popup-menu-item-trailing">
                      <SymbolIcon name="check" size={18} />
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="popup-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setAlignDialog(true);
                  }}
                >
                  <SymbolIcon name="format_align_center" size={20} />
                  <span>{t('subtitle.align', undefined, '文本对齐')}</span>
                  <span className="popup-menu-item-trailing">{t(alignMeta.labelKey, undefined, alignMeta.label)}</span>
                </button>
              </PopupMenu>
            </div>
          )}
        </div>

        {/* Right toolbar actions */}
        <ElasticButtonGroup
          actions={[
            ...(subtitleFullscreen || ledEnabled
              ? [
                  {
                    id: 'editor-fullscreen',
                    label: subtitleFullscreen
                      ? t('subtitle.exit_fullscreen', undefined, '退出全屏')
                      : t('subtitle.fullscreen', undefined, '全屏'),
                    icon: subtitleFullscreen ? 'fullscreen_exit' : 'fullscreen',
                    iconOnly: true,
                    active: subtitleFullscreen,
                    onClick: () => setSubtitleFullscreen((f) => !f),
                  },
                ]
              : []),
            ...(!contentOpen
              ? [
                  {
                    id: 'editor-font',
                    label: t('subtitle.adjust_font', undefined, '调整字号'),
                    icon: fontBar ? 'check' : 'zoom_in',
                    iconOnly: true,
                    active: fontBar,
                    onClick: () => setFontBar((v) => !v),
                  },
                ]
              : []),
          ]}
        />
      </div>

      {/* Main Subtitle / Media Viewport (SubtitleBody.kt + SubtitleInput.kt + SubtitleDisplay.kt) */}
      <div
        ref={(node) => {
          bodyRef.current = node;
          pinchZoom.targetRef.current = node;
        }}
        className={`subtitle-body-wrap ${subtitleFlipped && !editing ? 'is-flipped' : ''} ${editing ? 'is-editing' : ''}`}
        data-allow-multitouch="true"
        data-no-drag-scroll={persisted.quickActions.gesturesEnabled && !editing && !contentOpen ? 'true' : undefined}
        onContextMenu={(e) => {
          if (!editing && !contentOpen) {
            e.preventDefault();
            // Android Chrome/Edge often fires `contextmenu` right around ~380-400ms; treat it as
            // an immediate long-press fullscreen commit when a single finger is still holding down.
            if (longPressOriginRef.current && !pinchZoom.isPinchingRef.current && !longPressTriggeredRef.current) {
              triggerLongPressFullscreen();
            }
          }
        }}
        onTouchStart={(e) => {
          if (e.touches.length > 1) {
            cancelLongPress();
            return;
          }
          if (!editing && !contentOpen && e.touches.length === 1) {
            const touch = e.touches[0];
            startLongPressWatch(touch.identifier, 'touch', touch.clientX, touch.clientY);
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length > 1) {
            cancelLongPress();
            return;
          }
          const origin = longPressOriginRef.current;
          if (origin && origin.kind === 'touch') {
            for (let i = 0; i < e.touches.length; i++) {
              const t = e.touches[i];
              if (t.identifier === origin.id) {
                if (Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 18) {
                  cancelLongPress();
                }
                break;
              }
            }
          }
        }}
        onTouchEnd={() => {
          cancelLongPress();
          if (longPressTriggeredRef.current) {
            suppressLongPressClickUntilRef.current = performance.now() + 650;
            longPressTriggeredRef.current = false;
          }
        }}
        onTouchCancel={() => {
          cancelLongPress();
        }}
        onClick={() => {
          if (contentOpen) return;
          const now = performance.now();
          if (
            longPressTriggeredRef.current ||
            now < pinchZoom.suppressClickUntilRef.current ||
            now < suppressLongPressClickUntilRef.current
          ) {
            longPressTriggeredRef.current = false;
            return;
          }
          if (!editing) {
            // Unhide and focus the ALREADY-MOUNTED standby <textarea> synchronously BEFORE layout changes
            // so iOS Safari / Standalone PWA sees an opacity:1 focusable control and reliably opens the keyboard.
            editingEnteredAtRef.current = now;
            kbOpenedInSessionRef.current = false;
            const ta = textareaRef.current;
            if (ta) {
              ta.classList.remove('is-standby');
              ta.classList.add('is-editing');
              ta.focus({ preventScroll: true });
              const len = ta.value.length;
              try {
                ta.setSelectionRange(len, len);
              } catch {
                // ignore
              }
              hadFocusInSessionRef.current = document.activeElement === ta;
            }
            flushSync(() => setEditing(true));
            if (textareaRef.current && document.activeElement !== textareaRef.current) {
              textareaRef.current.focus({ preventScroll: true });
            }
          } else {
            textareaRef.current?.focus({ preventScroll: true });
          }
        }}
        onPointerDown={(e) => {
          if (e.isPrimary) {
            activePointersRef.current.clear();
          }
          activePointersRef.current.add(e.pointerId);
          if (activePointersRef.current.size > 1 || pinchZoom.isPinchingRef.current) {
            cancelLongPress();
            gestureActiveRef.current = false;
            setGesturePath([]);
            return;
          }

          if (!editing && !contentOpen && e.pointerType === 'mouse' && e.button === 0) {
            startLongPressWatch(e.pointerId, 'mouse', e.clientX, e.clientY);
          }

          if (!persisted.quickActions.gesturesEnabled || editing || contentOpen) return;
          const rect = e.currentTarget.getBoundingClientRect();
          gestureActiveRef.current = true;
          setGesturePath([{ x: e.clientX - rect.left, y: e.clientY - rect.top }]);
        }}
        onPointerMove={(e) => {
          const origin = longPressOriginRef.current;
          if (
            origin &&
            origin.kind === 'mouse' &&
            origin.id === e.pointerId &&
            Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 14
          ) {
            cancelLongPress();
          }
          if (pinchZoom.isPinchingRef.current || !gestureActiveRef.current) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setGesturePath((prev) => [...prev, { x: e.clientX - rect.left, y: e.clientY - rect.top }]);
        }}
        onPointerUp={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (e.pointerType === 'mouse') {
            cancelLongPress();
          }
          if (longPressTriggeredRef.current) {
            suppressLongPressClickUntilRef.current = performance.now() + 650;
            longPressTriggeredRef.current = false;
          }
          if (!gestureActiveRef.current) return;
          gestureActiveRef.current = false;
          const shape = detectGestureShape(gesturePath);
          setGesturePath([]);
          if (shape) {
            const phraseId = persisted.quickActions.gestureBindings[shape];
            const phrase = persisted.phrases.find((p) => p.id === phraseId);
            if (phrase) {
              triggerPhrase(phrase);
              showToast(
                t(
                  'subtitle.gesture_triggered',
                  { name: phrase.title || phrase.text.slice(0, 12) },
                  `手势触发：${phrase.title || phrase.text.slice(0, 12)}`,
                ),
              );
            }
          }
        }}
        onPointerCancel={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (e.pointerType === 'mouse') {
            cancelLongPress();
          }
          gestureActiveRef.current = false;
          setGesturePath([]);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') {
            activePointersRef.current.delete(e.pointerId);
            cancelLongPress();
          }
        }}
      >
        {/* Gesture preview trail */}
        {gesturePath.length > 1 && (
          <svg
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 8 }}
          >
            <polyline
              fill="none"
              stroke="var(--md-sys-color-primary)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={gesturePath.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          </svg>
        )}

        {/* Active Multimedia Card Display */}
        {activeMedia && activeMedia.type === 'MEDIA' && mediaUrl ? (
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              borderRadius: 12,
            }}
          >
            {activeMedia.title.match(/\.(mp4|webm|mov)$/i) ? (
              <video
                src={mediaUrl}
                controls
                autoPlay={activeMedia.autoPlay}
                loop
                playsInline
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: mediaScale === 'FILL' ? 'cover' : 'contain',
                  width: mediaScale === 'FILL' ? '100%' : 'auto',
                  height: mediaScale === 'FILL' ? '100%' : 'auto',
                }}
              />
            ) : (
              <img
                src={mediaUrl}
                alt={activeMedia.title}
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: mediaScale === 'FILL' ? 'cover' : 'contain',
                  width: mediaScale === 'FILL' ? '100%' : 'auto',
                  height: mediaScale === 'FILL' ? '100%' : 'auto',
                  borderRadius: 8,
                }}
              />
            )}
          </div>
        ) : activeMedia && activeMedia.type === 'PAGE' ? (
          <iframe
            title={activeMedia.title || 'Web Card'}
            src={activeMedia.webUrl || undefined}
            srcDoc={!activeMedia.webUrl ? activeMedia.webHtml || `<p>${t('subtitle.empty_page', undefined, '空页面')}</p>` : undefined}
            sandbox="allow-scripts allow-forms allow-popups"
            style={{
              width: '100%',
              height: '100%',
              border: 'none',
              borderRadius: 12,
              background: '#ffffff',
            }}
          />
        ) : (
          <div
            className="subtitle-viewport-inner"
            style={{
              justifyContent: alignMeta.justify,
              alignItems: alignMeta.align,
            }}
          >
            {/* Placeholder Layer matching SubtitleInput.kt & SubtitleDisplay.kt:
                onSurfaceVariant at opacity 1.0 when idle, fading to 0.28 while editing,
                sliding up & fading out as soon as text is typed. */}
            {!ledEnabled && placeholderText.length > 0 && (
              <div
                aria-hidden="true"
                className={[
                  'subtitle-placeholder-layer',
                  editing ? 'is-editing' : '',
                  subtitleText.length > 0 ? 'is-hidden' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  justifyContent: alignMeta.justify,
                  alignItems: alignMeta.align,
                  textAlign: alignMeta.textAlign,
                  fontSize: `${fittedPlaceholderSize}px`,
                  fontWeight: effectiveWeight,
                }}
              >
                <span style={{ width: '100%', textAlign: alignMeta.textAlign }}>{placeholderText}</span>
              </div>
            )}

            {/* Keep <textarea> permanently mounted (standby when !editing) so iOS WebKit
                always receives synchronous focus on an existing element inside the tap gesture. */}
            <textarea
              ref={textareaRef}
              rows={1}
              enterKeyHint="send"
              tabIndex={editing ? 0 : -1}
              aria-hidden={!editing}
              aria-label={t('subtitle.input', undefined, '输入字幕')}
              className={`subtitle-editor-input ${editing ? 'is-editing' : 'is-standby'}`}
              value={subtitleText}
              onCompositionStart={(e) => {
                composingRef.current = true;
                setCompositionText(e.currentTarget.value);
              }}
              onCompositionUpdate={(e) => {
                composingRef.current = true;
                setCompositionText(e.currentTarget.value);
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                setCompositionText(null);
                setSubtitleText(e.currentTarget.value);
                setSubtitleHtml('');
              }}
              onChange={(e) => {
                const native = e.nativeEvent as InputEvent;
                const inputType = native?.inputType;
                const nextVal = e.target.value;
                if (
                  !composingRef.current &&
                  !native?.isComposing &&
                  (inputType === 'insertLineBreak' || inputType === 'insertParagraph')
                ) {
                  if (shiftEnterPendingRef.current) {
                    shiftEnterPendingRef.current = false;
                  } else {
                    // Android IME fallback: if the IME ignored beforeinput.preventDefault() and
                    // injected a newline, strip the injected newline at the caret and speak instead.
                    const pos = e.target.selectionStart ?? nextVal.length;
                    const cleaned =
                      pos > 0 && nextVal[pos - 1] === '\n'
                        ? nextVal.slice(0, pos - 1) + nextVal.slice(pos)
                        : nextVal.replace(/\n$/, '');
                    e.target.value = cleaned;
                    try {
                      const nextCaret = Math.max(0, Math.min(cleaned.length, pos - 1));
                      e.target.setSelectionRange(nextCaret, nextCaret);
                    } catch {
                      // ignore
                    }
                    setSubtitleText(cleaned);
                    setSubtitleHtml('');
                    triggerEnterSpeak();
                    return;
                  }
                }
                shiftEnterPendingRef.current = false;
                setSubtitleText(nextVal);
                setSubtitleHtml('');
                if (composingRef.current) {
                  setCompositionText(nextVal);
                }
              }}
              onFocus={() => {
                hadFocusInSessionRef.current = true;
                if (document.documentElement.dataset.keyboardOpen === 'true') {
                  kbOpenedInSessionRef.current = true;
                }
              }}
              onKeyDown={(e) => {
                if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
                  if (e.shiftKey) {
                    shiftEnterPendingRef.current = true;
                    return;
                  }
                  shiftEnterPendingRef.current = false;
                  e.preventDefault();
                  e.stopPropagation();
                  triggerEnterSpeak();
                }
              }}
              onBlur={(e) => {
                // On iOS, tapping the keyboard accessory "✓" button blurs the textarea directly.
                // Never bounce out of editing mode unless the keyboard actually opened in this
                // session (or focus explicitly moved outside the subtitle card).
                if (!editing || document.documentElement.dataset.ios !== 'true') return;
                if (pinchZoom.isPinchingRef.current) return;
                if (performance.now() - editingEnteredAtRef.current < 550) return;
                if (!hadFocusInSessionRef.current) return;
                if (fontBar || menuOpen || weightDialog || alignDialog || ledDialog) return;
                const next = e.relatedTarget as Element | null;
                if (next?.closest('.subtitle-card')) return;
                const explicitExternalFocus = Boolean(next && !next.closest('.subtitle-card'));
                if (
                  !explicitExternalFocus &&
                  !kbOpenedInSessionRef.current &&
                  document.documentElement.dataset.keyboardOpen !== 'true'
                ) {
                  return;
                }
                window.setTimeout(() => {
                  if (performance.now() - editingEnteredAtRef.current < 550) return;
                  const active = document.activeElement;
                  if (active?.closest('.subtitle-card') || active?.closest('.modal-card')) return;
                  setEditing(false);
                }, 140);
              }}
              style={
                editing
                  ? {
                      fontSize: `${fittedTextSize}px`,
                      fontWeight: effectiveWeight,
                      textAlign: alignMeta.textAlign,
                    }
                  : undefined
              }
            />

            {!editing && subtitleText.length > 0 && !ledEnabled && (
              <div
                key={subtitleText}
                role="textbox"
                aria-readonly="true"
                data-no-haptic="true"
                tabIndex={0}
                aria-label={t('subtitle.input', undefined, '输入字幕')}
                className="subtitle-display-text"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setEditing(true);
                }}
                style={{
                  textAlign: alignMeta.textAlign,
                  fontSize: `${fittedTextSize}px`,
                  fontWeight: effectiveWeight,
                }}
              >
                {subtitleText}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audio Card Inline Player */}
      {activeMedia && activeMedia.type === 'AUDIO' && mediaUrl && (
        <div style={{ position: 'relative', zIndex: 4, padding: '0 14px 6px' }}>
          <audio
            src={mediaUrl}
            controls
            autoPlay={activeMedia.autoPlay}
            style={{ width: '100%', height: 38 }}
          />
        </div>
      )}

      {/* Bottom Editor Footer (TextEditor.kt) */}
      <div className="subtitle-footer" onMouseDown={keepEditorFocusOnDown}>
        <ElasticButtonGroup
          actions={[
            {
              id: 'editor-clear',
              label: contentOpen
                ? t('action.close', undefined, '关闭')
                : t('action.clear', undefined, '清空'),
              icon: contentOpen ? 'close' : 'delete_sweep',
              onClick: () => {
                if (contentOpen) {
                  setActiveMedia(null);
                } else {
                  setSubtitleText('');
                  setSubtitleHtml('');
                  stopSpeaking();
                }
              },
            },
          ]}
        />

        {/* Relative CursorTrack Touch Strip when editing (CursorTrack.kt: no slider, no thumb) */}
        {editing ? (
          <div
            role="application"
            aria-label={t('accessibility.cursor', undefined, '移动光标')}
            title={t('subtitle.cursor_drag_hint', undefined, '左右滑动微调光标位置')}
            className="cursor-track-strip"
            onPointerDown={(e) => {
              e.preventDefault(); // keep focus inside textarea
              const el = e.currentTarget as HTMLElement;
              el.setPointerCapture(e.pointerId);
              const rect = el.getBoundingClientRect();
              setCursorActive(true);
              cursorDragRef.current = {
                lastX: e.clientX,
                remainder: 0,
                maxTravel: rect.width * 0.3,
              };
            }}
            onPointerMove={(e) => {
              const dr = cursorDragRef.current;
              if (!dr) return;
              const delta = e.clientX - dr.lastX;
              dr.lastX = e.clientX;
              dr.remainder += delta;
              const steps = Math.trunc(dr.remainder / 12);
              if (steps !== 0) {
                moveSubtitleCursor(steps);
                dr.remainder -= steps * 12;
              }
              setCursorDragOffset((prev) =>
                Math.max(-dr.maxTravel, Math.min(dr.maxTravel, prev + delta)),
              );
            }}
            onPointerUp={() => {
              cursorDragRef.current = null;
              setCursorActive(false);
              setCursorDragOffset(0);
            }}
            onPointerCancel={() => {
              cursorDragRef.current = null;
              setCursorActive(false);
              setCursorDragOffset(0);
            }}
          >
            <span
              className={`cursor-track-indicator ${cursorActive ? 'is-active' : ''}`}
              style={{ transform: `translateX(${cursorDragOffset}px)` }}
            />
          </div>
        ) : (
          <div style={{ flex: 1 }} />
        )}

        <ElasticButtonGroup
          actions={[
            ...(editing
              ? [
                  {
                    id: 'editor-done',
                    label: t('action.done', undefined, '完成'),
                    icon: 'check',
                    active: true,
                    onClick: () => {
                      textareaRef.current?.blur();
                      setEditing(false);
                    },
                  },
                ]
              : []),
            ...(contentOpen
              ? [
                  {
                    id: 'editor-media-fs',
                    label: subtitleFullscreen
                      ? t('subtitle.exit_fullscreen', undefined, '退出全屏')
                      : t('subtitle.fullscreen', undefined, '全屏'),
                    icon: subtitleFullscreen ? 'fullscreen_exit' : 'fullscreen',
                    onClick: () => setSubtitleFullscreen((f) => !f),
                  },
                ]
              : [
                  {
                    id: 'editor-speak',
                    label: speaking
                      ? t('subtitle.stop', undefined, '停止')
                      : t('subtitle.read_aloud', undefined, '朗读'),
                    icon: speaking ? 'stop' : 'play_arrow',
                    active: speaking,
                    onClick: () => (speaking ? stopSpeaking() : speakText()),
                  },
                ]),
          ]}
        />
      </div>

      {/* 9-Grid Alignment Picker Dialog (SubtitleAlignmentDialog.kt) */}
      <ModalDialog
        open={alignDialog}
        title={t('subtitle.align', undefined, '对齐方式')}
        onClose={() => setAlignDialog(false)}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setAlignDialog(false)}>
            {t('action.done', undefined, '完成')}
          </button>
        }
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {ALIGNMENTS.map((a) => {
            const active = appearance.alignment === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setSubtitleAppearance((prev) => ({ ...prev, alignment: a.id }))}
                style={{
                  height: 58,
                  borderRadius: active ? 999 : 14,
                  background: active
                    ? 'var(--md-sys-color-primary)'
                    : 'var(--md-sys-color-surface-container-low)',
                  color: active
                    ? 'var(--md-sys-color-on-primary)'
                    : 'var(--md-sys-color-on-surface)',
                  fontWeight: active ? 'var(--kigtts-weight-bold)' : 'var(--kigtts-weight-medium)',
                  fontSize: 14,
                  transition: 'all 160ms ease',
                }}
              >
                {t(a.labelKey, undefined, a.label)}
              </button>
            );
          })}
        </div>
      </ModalDialog>

      {/* Font Weight Dialog (SubtitleWeightDialog.kt) */}
      <ModalDialog
        open={weightDialog}
        title={t('subtitle.adjust_weight', undefined, '调整字重')}
        onClose={() => setWeightDialog(false)}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              onClick={() => setSubtitleAppearance((prev) => ({ ...prev, customWeight: null }))}
            >
              {t('subtitle.weight_reset', undefined, '恢复主题字重')}
            </button>
            <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setWeightDialog(false)}>
              {t('action.done', undefined, '完成')}
            </button>
          </>
        }
      >
        <div
          style={{
            padding: 16,
            borderRadius: 16,
            background: 'var(--md-sys-color-surface-container-low)',
            textAlign: 'center',
            fontSize: 28,
            fontWeight: effectiveWeight,
          }}
        >
          {t('appearance.preview.font', undefined, '你好，KIGTTS')}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <DetentSlider
            min={100}
            max={900}
            step={50}
            defaultValue={persisted.theme.fontWeight}
            value={appearance.customWeight ?? persisted.theme.fontWeight}
            onChange={(v) => setSubtitleAppearance((prev) => ({ ...prev, customWeight: v }))}
          />
          <span style={{ fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 36, textAlign: 'right' }}>
            {appearance.customWeight ?? persisted.theme.fontWeight}
          </span>
        </div>
      </ModalDialog>

      {/* LED Style Settings Dialog */}
      <LedStyleDialog
        open={ledDialog}
        settings={persisted.led}
        onChange={setLed}
        onClose={() => setLedDialog(false)}
      />
    </div>
  );
});
