import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveMediaBlob, useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { AlbumPhoto } from '../../types/app';
import { LogoWordmark, SymbolIcon } from '../../components/BrandMark';
import { InstallAppGuideDialog } from '../../components/InstallAppGuide';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';
import { launchSystemCameraDirect } from '../../utils/systemCamera';
import { triggerLocalFileDownload } from '../../utils/photoEffects';
import {
  ANDROID_APP_WEBSITE,
  dismissAndroidAppBanner,
  dismissInstallBanner,
  isAndroidAppBannerDismissed,
  isInstallBannerDismissed,
  usePwaInstall,
} from '../../utils/pwaInstall';
import { SubtitleCard } from './SubtitleCard';
import { ListeningPanel, ListeningQuickSettingsDialog } from './ListeningPanel';
import { QuickTextSheet } from './QuickTextSheet';
import { QuickTextEditor } from './QuickTextEditor';
import { VoiceInputOverlay, type VoiceHoldAnchor } from './VoiceInputOverlay';
import { HOME_PANEL_SIZES, LANDSCAPE_PANEL_SIZES } from './panelGeometry';

export const HomeScreen: React.FC = () => {
  const {
    persisted,
    updatePersisted,
    navigate,
    subtitleFullscreen,
    setSubtitleFullscreen,
    captionsVisible,
    voiceInputActive,
    startVoiceInput,
    ledDarkOverride,
    backgroundUrl,
    showToast,
    haptic,
  } = useApp();
  const { t } = useI18n();

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  const [editing, setEditing] = useState(false);
  const [quickTextEditing, setQuickTextEditing] = useState(false);
  const [quickEditorMounted, setQuickEditorMounted] = useState(false);
  const [quickEditorVisible, setQuickEditorVisible] = useState(false);
  const pageActive = usePageActive();
  const instantMotion = persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion;

  // Two-phase enter/exit animation for QuickTextEditor overlay while keeping Home mounted underneath
  useEffect(() => {
    if (quickTextEditing) {
      setQuickEditorMounted(true);
      if (instantMotion) {
        setQuickEditorVisible(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setQuickEditorVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setQuickEditorVisible(false);
    if (instantMotion) {
      setQuickEditorMounted(false);
      return;
    }
    const timer = window.setTimeout(() => setQuickEditorMounted(false), 230);
    return () => window.clearTimeout(timer);
  }, [quickTextEditing, instantMotion]);
  // Match AppState.kt: panel starts collapsed (null), showing [Draw] [快捷文本] [Camera] dock
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState<number>(
    () => persisted.lastExpandedPanelHeight ?? HOME_PANEL_SIZES.PEEK,
  );
  const [sheetColumns, setSheetColumns] = useState<number>(() => persisted.panelColumns ?? 1);
  const [captionHeight, setCaptionHeight] = useState(128);
  const [captionWidth, setCaptionWidth] = useState(160);
  const [listenSettingsOpen, setListenSettingsOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [voiceHoldAnchor, setVoiceHoldAnchor] = useState<VoiceHoldAnchor | null>(null);
  const handleStartVoiceInputHold = useCallback(
    (anchor: VoiceHoldAnchor) => {
      if (startVoiceInput()) {
        setVoiceHoldAnchor(anchor);
      }
    },
    [startVoiceInput],
  );
  const clearVoiceHoldAnchor = useCallback(() => setVoiceHoldAnchor(null), []);
  const systemCameraInputRef = useRef<HTMLInputElement | null>(null);
  const [androidAppBannerDismissed, setAndroidAppBannerDismissed] = useState(() =>
    isAndroidAppBannerDismissed(),
  );
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => isInstallBannerDismissed());
  const pwa = usePwaInstall();

  // Horizontal quick-swipe on Home -> right pulls Sketchpad (left drawer), left pulls Camera (right drawer)
  const homeRootRef = useRef<HTMLDivElement | null>(null);
  const swipeHintLeftRef = useRef<HTMLDivElement | null>(null);
  const swipeHintRightRef = useRef<HTMLDivElement | null>(null);
  const clearSwipePointersRef = useRef<(() => void) | null>(null);
  const swipeStateRef = useRef({
    enabled: true,
    landscape: false,
    gesturesEnabled: false,
    instantMotion: false,
    navigate,
    openCamera: (_longPress: boolean) => {},
    haptic,
  });

  // Support lower-edge swipe-back for QuickTextEditor, Subtitle Editing & Fullscreen subtitle (only when Home is active)
  useEffect(() => {
    if (!pageActive || (!quickTextEditing && !editing && !subtitleFullscreen)) return;
    return registerBackHandler(() => {
      if (quickTextEditing) {
        setQuickTextEditing(false);
        return true;
      }
      if (editing) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        setEditing(false);
        return true;
      }
      if (subtitleFullscreen) {
        setSubtitleFullscreen(false);
        return true;
      }
      return false;
    });
  }, [pageActive, quickTextEditing, editing, subtitleFullscreen, setSubtitleFullscreen]);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ESC exits fullscreen or editing (only when Home is active)
  useEffect(() => {
    if (!pageActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (quickTextEditing) setQuickTextEditing(false);
        else if (subtitleFullscreen) setSubtitleFullscreen(false);
        else if (editing) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          setEditing(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageActive, quickTextEditing, subtitleFullscreen, editing, setSubtitleFullscreen]);

  const landscape = viewport.w > viewport.h && viewport.w >= 720;
  const expanded = editing || subtitleFullscreen;
  const hasBackdrop = Boolean(backgroundUrl) && !persisted.theme.inkScreen && !ledDarkOverride;
  // Android two-stage top banner: Native App Recommendation -> (dismiss) -> PWA Add-to-Home -> (dismiss) -> hidden
  const topBannerStage: 'android-app' | 'pwa' | null = expanded
    ? null
    : pwa.platform === 'android' && !androidAppBannerDismissed
      ? 'android-app'
      : !pwa.isStandalone && !installBannerDismissed
        ? 'pwa'
        : null;

  const triggerSystemCameraNow = useCallback(() => {
    launchSystemCameraDirect({
      captureInput: systemCameraInputRef.current,
      iosShortcutName: persisted.camera.iosCameraShortcutName,
      onNotice: (msg) => showToast(msg),
      onUnsupported: () => {
        showToast(
          t('camera.desktop_system_unsupported', undefined, '桌面设备暂不支持直接打开系统相机，已打开 KIGTTS 相机'),
        );
        navigate({ name: 'camera' });
      },
    });
  }, [persisted.camera.iosCameraShortcutName, navigate, showToast, t]);

  // Direct camera launch: tap opens KIGTTS Camera by default (or System Camera if preferred in Settings);
  // long-press opens the alternate camera (including iOS Shortcuts direct Camera.app launch).
  const handleHomeCameraAction = useCallback(
    (longPress: boolean) => {
      const openKigtts = persisted.camera.preferSystemCamera === longPress;
      if (openKigtts) {
        navigate({ name: 'camera' });
      } else {
        triggerSystemCameraNow();
      }
    },
    [persisted.camera.preferSystemCamera, navigate, triggerSystemCameraNow],
  );

  const handleSystemCameraFile = useCallback(
    async (file: File) => {
      const media = await saveMediaBlob(file, 'IMAGE', file.name || `photo-${Date.now()}.jpg`);
      const photo: AlbumPhoto = {
        id: `alb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'IMAGE',
        mediaId: media.id,
        createdAt: Date.now(),
        caption: '',
        polaroidFormat: null,
        polaroidFrame: 'classic',
        filter: 'ORIGINAL',
        filterStrength: 1,
        watermark: persisted.camera.watermark,
        stickers: [],
      };
      updatePersisted((prev) => ({ ...prev, albumPhotos: [photo, ...prev.albumPhotos] }));
      if (persisted.camera.autoSaveToDevice) {
        triggerLocalFileDownload(file, file.name || `KIGTTS-${Date.now()}.jpg`);
        showToast(t('camera.photo_saved_and_exported', undefined, '照片已存入相册并保存到本地'));
      } else {
        showToast(t('camera.photo_saved_to_album', undefined, '照片已存入相册'));
      }
    },
    [persisted.camera.watermark, persisted.camera.autoSaveToDevice, updatePersisted, showToast, t],
  );

  swipeStateRef.current = {
    enabled:
      pageActive &&
      !editing &&
      !quickTextEditing &&
      !subtitleFullscreen &&
      !voiceInputActive &&
      !listenSettingsOpen &&
      !installGuideOpen,
    landscape,
    gesturesEnabled: persisted.quickActions.gesturesEnabled,
    instantMotion,
    navigate,
    openCamera: handleHomeCameraAction,
    haptic,
  };

  useEffect(() => {
    const rootEl = homeRootRef.current;
    if (!rootEl) return;

    const LOCK_X = 22;
    const COMMIT_X = 76;
    const FLICK_MIN_X = 42;
    const FLICK_VEL = 0.45; // px/ms
    const BEZEL_GUARD = 24;
    const EXCLUDED_SWIPE_SELECTOR = [
      'input',
      'textarea:not(.is-standby)',
      'select',
      '[contenteditable="true"]',
      '[role="slider"]',
      '[data-no-home-swipe="true"]',
      '.m3e-slider-wrap',
      '.cursor-track-strip',
      '.quick-drag-zone',
      '.dock-main-pill',
      '.sheet-handle',
      '.panel-drag-handle',
      '.listening-handle',
      '.listening-resize-handle',
    ].join(',');

    const activePointers = new Set<number>();
    let resetTimer: number | null = null;
    let clickSuppressCleanup: (() => void) | null = null;

    let session: {
      pointerId: number;
      startX: number;
      startY: number;
      lastX: number;
      lastTime: number;
      velocity: number;
      locked: boolean;
      committed: boolean;
      bottomedOut: boolean;
      target: 'sketch' | 'camera' | null;
      hScrollEl: HTMLElement | null;
      startScrollLeft: number;
      maxScrollLeft: number;
    } | null = null;

    const clearResetTimer = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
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
        // Only suppress trailing clicks targeting Home (never block taps on newly opened Sketchpad/Camera)
        if (ev.target instanceof Node && homeRootRef.current?.contains(ev.target)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        clearClickSuppress();
      };
      const tid = window.setTimeout(clearClickSuppress, 180);
      window.addEventListener('click', block, { capture: true });
      clickSuppressCleanup = () => {
        window.clearTimeout(tid);
        window.removeEventListener('click', block, { capture: true });
      };
    };

    const hideHints = () => {
      for (const el of [swipeHintLeftRef.current, swipeHintRightRef.current]) {
        if (!el) continue;
        el.style.opacity = '0';
        el.style.transform = '';
        el.classList.remove('is-visible', 'is-ready');
      }
    };

    const resetVisuals = (animateBack: boolean) => {
      clearResetTimer();
      hideHints();
      const el = homeRootRef.current;
      if (!el) return;
      if (animateBack && !swipeStateRef.current.instantMotion && el.style.transform) {
        el.style.transition = 'transform 220ms var(--kigtts-spring)';
        el.style.transform = 'translate3d(0, 0, 0)';
        resetTimer = window.setTimeout(() => {
          if (homeRootRef.current) {
            homeRootRef.current.style.transition = '';
            homeRootRef.current.style.transform = '';
            homeRootRef.current.style.willChange = '';
          }
          resetTimer = null;
        }, 235);
      } else {
        el.style.transition = '';
        el.style.transform = '';
        el.style.willChange = '';
      }
    };

    const findHorizontalScroller = (target: Element): HTMLElement | null => {
      let cur: Element | null = target;
      while (cur && cur !== rootEl) {
        if (cur instanceof HTMLElement) {
          const cs = window.getComputedStyle(cur);
          if (
            (cs.overflowX === 'auto' || cs.overflowX === 'scroll' || cs.overflowX === 'overlay') &&
            cur.scrollWidth > cur.clientWidth + 2
          ) {
            return cur;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const paintDrag = (dx: number, committed: boolean) => {
      const target: 'sketch' | 'camera' | null = dx > 0 ? 'sketch' : dx < 0 ? 'camera' : null;
      const absDx = Math.abs(dx);
      const progress = Math.min(1, absDx / COMMIT_X);

      if (!swipeStateRef.current.instantMotion && homeRootRef.current) {
        const shift = Math.sign(dx) * Math.min(28, Math.pow(absDx, 0.78) * 0.92);
        homeRootRef.current.style.willChange = 'transform';
        homeRootRef.current.style.transition = 'none';
        homeRootRef.current.style.transform = `translate3d(${shift.toFixed(2)}px, 0, 0)`;
      }

      const activeHint = target === 'sketch' ? swipeHintLeftRef.current : target === 'camera' ? swipeHintRightRef.current : null;
      const otherHint = target === 'sketch' ? swipeHintRightRef.current : swipeHintLeftRef.current;

      if (otherHint) {
        otherHint.style.opacity = '0';
        otherHint.style.transform = '';
        otherHint.classList.remove('is-visible', 'is-ready');
      }
      if (activeHint && target) {
        const slideIn = Math.min(18, 4 + progress * 14);
        const dir = target === 'sketch' ? 1 : -1;
        const scale = committed ? 1.05 : 0.88 + progress * 0.12;
        activeHint.classList.add('is-visible');
        activeHint.classList.toggle('is-ready', committed);
        activeHint.style.opacity = Math.min(1, progress * 1.45).toFixed(3);
        activeHint.style.transform = `translate3d(${(dir * slideIn).toFixed(1)}px, -50%, 0) scale(${scale.toFixed(3)})`;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      // By W3C Pointer Events spec, a new `isPrimary` pointerdown cannot coexist with an older
      // primary pointer — clear any stale IDs dropped during keyboard focus/unmount transitions!
      if (e.isPrimary) {
        activePointers.clear();
        if (session) {
          const wasLocked = session.locked;
          session = null;
          if (wasLocked) resetVisuals(true);
        }
      }
      activePointers.add(e.pointerId);
      if (activePointers.size > 1) {
        if (session) {
          const wasLocked = session.locked;
          session = null;
          if (wasLocked) resetVisuals(true);
        }
        return;
      }

      const st = swipeStateRef.current;
      if (!st.enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (document.documentElement.dataset.kigttsReordering === 'true') return;
      if (document.documentElement.dataset.kigttsPinching === 'true') return;
      if (document.querySelector('.modal-backdrop')) return;
      if (!(e.target instanceof Element)) return;

      // Leave outer touch bezels to EdgeSwipeBack & iOS Safari edge navigation
      if (e.pointerType === 'touch') {
        const vw = window.innerWidth;
        if (e.clientX < BEZEL_GUARD || e.clientX > vw - BEZEL_GUARD) return;
      }

      if (e.target.closest(EXCLUDED_SWIPE_SELECTOR)) return;
      if (st.gesturesEnabled && e.target.closest('.subtitle-body-wrap')) return;
      if (st.landscape && e.target.closest('.quick-sheet-landscape.is-open')) return;

      const hScrollEl = findHorizontalScroller(e.target);
      clearResetTimer();
      session = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastTime: performance.now(),
        velocity: 0,
        locked: false,
        committed: false,
        bottomedOut: false,
        target: null,
        hScrollEl,
        startScrollLeft: hScrollEl ? hScrollEl.scrollLeft : 0,
        maxScrollLeft: hScrollEl ? Math.max(0, hScrollEl.scrollWidth - hScrollEl.clientWidth) : 0,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!session || e.pointerId !== session.pointerId) return;
      if (
        document.documentElement.dataset.kigttsReordering === 'true' ||
        activePointers.size > 1 ||
        (e.pointerType === 'mouse' && e.buttons === 0)
      ) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(true);
        return;
      }
      if (
        !swipeStateRef.current.enabled ||
        document.documentElement.dataset.kigttsReordering === 'true' ||
        document.documentElement.dataset.kigttsPinching === 'true'
      ) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(true);
        return;
      }

      const dx = e.clientX - session.startX;
      const dy = e.clientY - session.startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!session.locked) {
        if (absY >= 14 && absY > absX * 1.15) {
          session = null;
          return;
        }
        if (absX < LOCK_X || absX <= absY * 1.35) {
          return;
        }
        // Respect nested horizontal scrollers unless already scrolled to the edge in the swipe direction
        if (session.hScrollEl) {
          const canScrollRightContent = dx > 0 && session.startScrollLeft > 2;
          const canScrollLeftContent = dx < 0 && session.startScrollLeft < session.maxScrollLeft - 2;
          if (canScrollRightContent || canScrollLeftContent) {
            session = null;
            return;
          }
        }
        session.locked = true;
        window.getSelection()?.removeAllRanges();
      }

      const now = performance.now();
      const dt = Math.max(1, now - session.lastTime);
      const stepV = (e.clientX - session.lastX) / dt;
      session.velocity = session.velocity * 0.4 + stepV * 0.6;
      session.lastX = e.clientX;
      session.lastTime = now;

      const target: 'sketch' | 'camera' | null = dx > 0 ? 'sketch' : dx < 0 ? 'camera' : null;
      const nowCommitted = absX >= COMMIT_X;
      const nowBottomedOut = absX >= COMMIT_X * 1.45;
      if (nowCommitted && !session.committed) {
        swipeStateRef.current.haptic(14);
      } else if (nowBottomedOut && !session.bottomedOut) {
        swipeStateRef.current.haptic(18);
      }
      session.committed = nowCommitted;
      session.bottomedOut = nowBottomedOut;
      session.target = target;
      paintDrag(dx, nowCommitted);
    };

    const finishSwipe = (e: PointerEvent, cancelled: boolean) => {
      activePointers.delete(e.pointerId);
      if (!session || e.pointerId !== session.pointerId) return;
      const cur = session;
      session = null;
      if (!cur.locked) return;

      armClickSuppress();
      const dx = e.clientX - cur.startX;
      const absX = Math.abs(dx);
      const target: 'sketch' | 'camera' | null = dx > 0 ? 'sketch' : dx < 0 ? 'camera' : cur.target;
      const flickCommit =
        absX >= FLICK_MIN_X &&
        Math.abs(cur.velocity) >= FLICK_VEL &&
        Math.sign(cur.velocity) === Math.sign(dx);
      const shouldCommit = !cancelled && target !== null && (absX >= COMMIT_X || flickCommit);

      if (shouldCommit && target) {
        resetVisuals(false);
        if (target === 'camera') {
          swipeStateRef.current.openCamera(false);
        } else {
          swipeStateRef.current.navigate({ name: target });
        }
      } else {
        resetVisuals(true);
      }
    };

    const onPointerUp = (e: PointerEvent) => finishSwipe(e, false);
    const onPointerCancel = (e: PointerEvent) => finishSwipe(e, true);

    const onTouchMoveGuard = (e: TouchEvent) => {
      if (!session) return;
      if (e.touches.length > 1) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(true);
        return;
      }
      if (session.locked && e.cancelable) {
        e.preventDefault();
      }
    };

    const onDragScrollStart = () => {
      if (session && !session.locked) {
        session = null;
      }
    };

    const onPinchStart = () => {
      if (session) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(true);
      }
    };

    const clearAllPointers = () => {
      activePointers.clear();
      if (session) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(false);
      }
    };
    clearSwipePointersRef.current = clearAllPointers;

    const onTouchEndSync = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        activePointers.clear();
      }
    };

    const onVisibilityOrBlur = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        clearAllPointers();
      }
    };

    rootEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true, capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { passive: true, capture: true });
    window.addEventListener('touchend', onTouchEndSync, { passive: true, capture: true });
    window.addEventListener('touchcancel', onTouchEndSync, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMoveGuard, { passive: false });
    window.addEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    window.addEventListener('kigtts:pinch-start', onPinchStart);
    window.addEventListener('kigtts:keyboard-closed', clearAllPointers);
    window.addEventListener('blur', clearAllPointers);
    document.addEventListener('visibilitychange', onVisibilityOrBlur);

    return () => {
      clearSwipePointersRef.current = null;
      clearResetTimer();
      clearClickSuppress();
      resetVisuals(false);
      rootEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('touchend', onTouchEndSync, true);
      window.removeEventListener('touchcancel', onTouchEndSync, true);
      window.removeEventListener('touchmove', onTouchMoveGuard);
      window.removeEventListener('kigtts:drag-scroll-start', onDragScrollStart);
      window.removeEventListener('kigtts:pinch-start', onPinchStart);
      window.removeEventListener('kigtts:keyboard-closed', clearAllPointers);
      window.removeEventListener('blur', clearAllPointers);
      document.removeEventListener('visibilitychange', onVisibilityOrBlur);
    };
  }, [landscape]);

  // Always reset stale pointer/swipe state whenever entering or exiting subtitle editing / fullscreen
  useEffect(() => {
    clearSwipePointersRef.current?.();
  }, [editing, quickTextEditing, subtitleFullscreen, pageActive]);

  const openListenSettings = useCallback(() => setListenSettingsOpen(true), []);
  const openQuickTextEditor = useCallback(() => setQuickTextEditing(true), []);
  const landscapeNeighbors = useMemo(
    () => ({ start: captionsVisible && !expanded, end: sheetOpen && !expanded }),
    [captionsVisible, expanded, sheetOpen],
  );
  const portraitNeighbors = useMemo(
    () => ({ above: captionsVisible && !expanded, below: sheetOpen && !expanded }),
    [captionsVisible, expanded, sheetOpen],
  );

  const handleInstallBannerAction = async () => {
    if (pwa.canNativePrompt) {
      const res = await pwa.promptInstall();
      if (res === 'accepted') {
        dismissInstallBanner();
        setInstallBannerDismissed(true);
        showToast(t('install.started', undefined, '已开始添加到桌面'));
        return;
      }
    }
    setInstallGuideOpen(true);
  };

  const handleDismissAndroidAppBanner = () => {
    dismissAndroidAppBanner();
    setAndroidAppBannerDismissed(true);
  };

  const handleDismissInstallBanner = () => {
    dismissInstallBanner();
    setInstallBannerDismissed(true);
  };

  const renderInstallBanner = () => {
    if (topBannerStage === 'android-app') {
      return (
        <div
          key="android-app"
          className="install-prompt-bar"
          data-testid="install-prompt-bar"
          data-banner-stage="android-app"
        >
          <img src="./assets/icons/apple-touch-icon.png" alt="" className="install-prompt-icon" />
          <span className="install-prompt-text">
            {t('install.banner_android', undefined, '推荐使用安卓客户端，完整离线与原生体验')}
          </span>
          <a
            href={ANDROID_APP_WEBSITE}
            target="_blank"
            rel="noopener noreferrer"
            className="install-prompt-cta"
          >
            {t('install.banner_android_cta', undefined, '前往下载')}
          </a>
          <button
            type="button"
            className="install-prompt-close"
            aria-label={t('install.banner_android_close', undefined, '关闭安装应用推荐')}
            onClick={handleDismissAndroidAppBanner}
          >
            <SymbolIcon name="close" size={16} />
          </button>
        </div>
      );
    }

    if (topBannerStage === 'pwa') {
      return (
        <div
          key="pwa"
          className="install-prompt-bar"
          data-testid="install-prompt-bar"
          data-banner-stage="pwa"
        >
          <img src="./assets/icons/apple-touch-icon.png" alt="" className="install-prompt-icon" />
          <span className="install-prompt-text">
            {t('install.banner_pwa', undefined, '添加到桌面，全屏秒开体验更佳')}
          </span>
          <button
            type="button"
            className="install-prompt-cta"
            onClick={handleInstallBannerAction}
          >
            {pwa.canNativePrompt
              ? t('install.banner_pwa_native', undefined, '一键添加')
              : t('install.banner_pwa_guide', undefined, '查看引导')}
          </button>
          <button
            type="button"
            className="install-prompt-close"
            aria-label={t('install.banner_pwa_close', undefined, '关闭添加到桌面提示')}
            onClick={handleDismissInstallBanner}
          >
            <SymbolIcon name="close" size={16} />
          </button>
        </div>
      );
    }

    return null;
  };

  const toggleAutoPlayback = () => {
    const next = !persisted.autoPlayback;
    updatePersisted((p) => ({ ...p, autoPlayback: next }));
    showToast(
      next
        ? t('subtitle.auto_on', undefined, '已开启点击自动朗读')
        : t('subtitle.auto_off', undefined, '已关闭自动朗读'),
    );
  };

  const systemCameraInputAndDialog = (
    <input
      ref={systemCameraInputRef}
      type="file"
      accept="image/*"
      capture="environment"
      tabIndex={-1}
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: '-9999px',
        top: 0,
        width: 1,
        height: 1,
        opacity: 0,
        pointerEvents: 'none',
      }}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void handleSystemCameraFile(file);
      }}
    />
  );

  const quickEditorOverlay = quickEditorMounted ? (
    <div
      className={`quick-editor-overlay ${quickEditorVisible ? 'is-open' : ''}`}
      aria-hidden={!quickEditorVisible}
    >
      <QuickTextEditor onClose={() => setQuickTextEditing(false)} />
    </div>
  ) : null;

  const swipeHints = createPortal(
    <>
      <div
        ref={swipeHintLeftRef}
        className="home-swipe-hint is-left"
        data-testid="home-swipe-hint-sketch"
        aria-hidden="true"
      >
        <SymbolIcon name="draw" size={20} />
        <span>{t('quick.sketch', undefined, '画板')}</span>
      </div>
      <div
        ref={swipeHintRightRef}
        className="home-swipe-hint is-right"
        data-testid="home-swipe-hint-camera"
        aria-hidden="true"
      >
        <SymbolIcon name="photo_camera" size={20} />
        <span>{t('quick.camera', undefined, '相机')}</span>
      </div>
    </>,
    document.body,
  );

  // LANDSCAPE LAYOUT (LandscapeHomeScreen.kt)
  if (landscape) {
    const bodyWidth = viewport.w - LANDSCAPE_PANEL_SIZES.RAIL - 24;
    const listeningReserve = captionsVisible && !expanded ? 112 + 16 : 0;
    const availableLandscapeW = Math.max(
      184,
      bodyWidth - LANDSCAPE_PANEL_SIZES.MAIN_MINIMUM - listeningReserve - 8,
    );
    const maxCapW = Math.min(240, Math.max(112, bodyWidth * 0.25));

    return (
      <div ref={homeRootRef} className="home-root is-landscape">
        {/* Left 64px Vertical App Rail */}
        <aside className={`landscape-rail ${expanded ? 'is-hidden' : ''}`}>
          <button
            type="button"
            className="plain-icon-btn"
            aria-label={t('nav.open_settings', undefined, '打开设置')}
            title={t('nav.settings', undefined, '设置')}
            onClick={() => navigate({ name: 'settings' })}
          >
            <SymbolIcon name="settings" size={24} />
          </button>

          <div className="landscape-rail-logo-wrap">
            <LogoWordmark height={32} className="landscape-rail-logo" />
          </div>

          <button
            type="button"
            className="plain-icon-btn"
            aria-label={t(persisted.autoPlayback ? 'subtitle.auto_off' : 'subtitle.auto_on', undefined, persisted.autoPlayback ? '关闭自动朗读' : '开启自动朗读')}
            title={t(persisted.autoPlayback ? 'subtitle.auto_on_status' : 'subtitle.auto_off_status', undefined, persisted.autoPlayback ? '自动朗读已开启' : '自动朗读已关闭')}
            onClick={toggleAutoPlayback}
          >
            <SymbolIcon name={persisted.autoPlayback ? 'volume_up' : 'volume_off'} size={24} />
          </button>
        </aside>

        {/* Main Column: Optional Dismissible Install Bar + Listening/Subtitle/QuickText Row */}
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {renderInstallBanner()}
          <div className={`home-body-landscape ${expanded ? 'is-expanded' : ''}`}>
          {captionsVisible && !expanded && (
            <ListeningPanel
              horizontal
              extent={Math.min(captionWidth, maxCapW)}
              minExtent={140}
              maxExtent={maxCapW}
              onResize={setCaptionWidth}
              hasBackdrop={hasBackdrop}
              onOpenSettings={() => setListenSettingsOpen(true)}
            />
          )}

          <SubtitleCard
            neighbors={landscapeNeighbors}
            editing={editing}
            setEditing={setEditing}
            hasBackdrop={hasBackdrop}
            onOpenListeningSettings={openListenSettings}
          />

          {!expanded && (
            <QuickTextSheet
              landscape
              open={sheetOpen}
              setOpen={setSheetOpen}
              height={sheetHeight}
              setHeight={setSheetHeight}
              columns={sheetColumns}
              setColumns={setSheetColumns}
              availablePortraitHeight={viewport.h}
              availableLandscapeWidth={availableLandscapeW}
              hasBackdrop={hasBackdrop}
              onEditQuickTexts={openQuickTextEditor}
              onCameraAction={handleHomeCameraAction}
              onStartVoiceInputHold={handleStartVoiceInputHold}
            />
          )}
          </div>
        </div>

        <ListeningQuickSettingsDialog
          open={listenSettingsOpen}
          onClose={() => setListenSettingsOpen(false)}
        />
        <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
        {systemCameraInputAndDialog}
        {swipeHints}
        {quickEditorOverlay}
        <VoiceInputOverlay holdAnchor={voiceHoldAnchor} onClearHoldAnchor={clearVoiceHoldAnchor} />
      </div>
    );
  }

  // PORTRAIT LAYOUT (HomeScreen.kt)
  const maxCapH = Math.max(112, Math.min(viewport.h * 0.4, 300));

  return (
    <div ref={homeRootRef} className="home-root">
      {/* Top 64px App Header */}
      <header className={`home-header ${expanded ? 'is-hidden' : ''}`}>
        <div className="home-header-side">
          <button
            type="button"
            className="plain-icon-btn"
            aria-label={t(persisted.autoPlayback ? 'subtitle.auto_off' : 'subtitle.auto_on', undefined, persisted.autoPlayback ? '关闭自动朗读' : '开启自动朗读')}
            title={t(persisted.autoPlayback ? 'subtitle.auto_on_status' : 'subtitle.auto_off_status', undefined, persisted.autoPlayback ? '自动朗读已开启' : '自动朗读已关闭')}
            onClick={toggleAutoPlayback}
          >
            <SymbolIcon name={persisted.autoPlayback ? 'volume_up' : 'volume_off'} size={24} />
          </button>
        </div>

        <div className="home-header-brand">
          <LogoWordmark height={32} />
        </div>

        <div className="home-header-side is-end">
          <button
            type="button"
            className="plain-icon-btn"
            aria-label={t('nav.open_settings', undefined, '打开设置')}
            title={t('nav.settings', undefined, '设置')}
            onClick={() => navigate({ name: 'settings' })}
          >
            <SymbolIcon name="settings" size={24} />
          </button>
        </div>
      </header>

      {renderInstallBanner()}

      {/* Middle Area: Optional Listening Panel + Subtitle Card */}
      <div className={`home-body-portrait ${expanded ? 'is-expanded' : ''}`}>
        {captionsVisible && !expanded && (
          <ListeningPanel
            horizontal={false}
            extent={Math.min(captionHeight, maxCapH)}
            minExtent={110}
            maxExtent={maxCapH}
            onResize={setCaptionHeight}
            hasBackdrop={hasBackdrop}
            onOpenSettings={() => setListenSettingsOpen(true)}
          />
        )}

        <SubtitleCard
          neighbors={portraitNeighbors}
          editing={editing}
          setEditing={setEditing}
          hasBackdrop={hasBackdrop}
          onOpenListeningSettings={openListenSettings}
        />
      </div>

      {/* Bottom Morphing Quick Text Dock / Sheet */}
      {!expanded && (
        <QuickTextSheet
          landscape={false}
          open={sheetOpen}
          setOpen={setSheetOpen}
          height={sheetHeight}
          setHeight={setSheetHeight}
          columns={sheetColumns}
          setColumns={setSheetColumns}
          availablePortraitHeight={viewport.h}
          availableLandscapeWidth={400}
          hasBackdrop={hasBackdrop}
          onEditQuickTexts={openQuickTextEditor}
          onCameraAction={handleHomeCameraAction}
          onStartVoiceInputHold={handleStartVoiceInputHold}
        />
      )}

      <ListeningQuickSettingsDialog
        open={listenSettingsOpen}
        onClose={() => setListenSettingsOpen(false)}
      />
      <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
      {systemCameraInputAndDialog}
      {swipeHints}
      {quickEditorOverlay}
      <VoiceInputOverlay holdAnchor={voiceHoldAnchor} onClearHoldAnchor={clearVoiceHoldAnchor} />
    </div>
  );
};
