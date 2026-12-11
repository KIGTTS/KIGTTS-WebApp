import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import { LogoWordmark, SymbolIcon } from '../../components/BrandMark';
import { InstallAppGuideDialog } from '../../components/InstallAppGuide';
import { ModalDialog } from '../../components/M3Controls';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';
import {
  ANDROID_APP_LINKS,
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
import { HOME_PANEL_SIZES, LANDSCAPE_PANEL_SIZES } from './panelGeometry';

export const HomeScreen: React.FC = () => {
  const {
    persisted,
    updatePersisted,
    navigate,
    subtitleFullscreen,
    setSubtitleFullscreen,
    captionsVisible,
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
  const [androidAppDialogOpen, setAndroidAppDialogOpen] = useState(false);
  const [androidAppBannerDismissed, setAndroidAppBannerDismissed] = useState(() =>
    isAndroidAppBannerDismissed(),
  );
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => isInstallBannerDismissed());
  const pwa = usePwaInstall();

  // Horizontal quick-swipe on Home -> right pulls Sketchpad (left drawer), left pulls Camera (right drawer)
  const homeRootRef = useRef<HTMLDivElement | null>(null);
  const swipeHintLeftRef = useRef<HTMLDivElement | null>(null);
  const swipeHintRightRef = useRef<HTMLDivElement | null>(null);
  const swipeStateRef = useRef({
    enabled: true,
    landscape: false,
    gesturesEnabled: false,
    instantMotion: false,
    navigate,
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
        else if (editing) setEditing(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageActive, quickTextEditing, subtitleFullscreen, editing, setSubtitleFullscreen]);

  const landscape = viewport.w > viewport.h && viewport.w >= 720;
  const expanded = editing || subtitleFullscreen;
  const hasBackdrop = Boolean(backgroundUrl) && !persisted.theme.inkScreen;
  // Android two-stage top banner: Native App Recommendation -> (dismiss) -> PWA Add-to-Home -> (dismiss) -> hidden
  const topBannerStage: 'android-app' | 'pwa' | null = expanded
    ? null
    : pwa.platform === 'android' && !androidAppBannerDismissed
      ? 'android-app'
      : !pwa.isStandalone && !installBannerDismissed
        ? 'pwa'
        : null;

  swipeStateRef.current = {
    enabled:
      pageActive &&
      !editing &&
      !quickTextEditing &&
      !subtitleFullscreen &&
      !listenSettingsOpen &&
      !installGuideOpen &&
      !androidAppDialogOpen,
    landscape,
    gesturesEnabled: persisted.quickActions.gesturesEnabled,
    instantMotion,
    navigate,
    haptic,
  };

  useEffect(() => {
    const rootEl = homeRootRef.current;
    if (!rootEl) return;

    const LOCK_X = 14;
    const COMMIT_X = 76;
    const FLICK_MIN_X = 42;
    const FLICK_VEL = 0.45; // px/ms
    const BEZEL_GUARD = 24;
    const EXCLUDED_SWIPE_SELECTOR = [
      'input',
      'textarea',
      'select',
      '[contenteditable="true"]',
      '[role="slider"]',
      '[data-no-home-swipe="true"]',
      '.m3e-slider-wrap',
      '.cursor-track-strip',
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
        target: null,
        hScrollEl,
        startScrollLeft: hScrollEl ? hScrollEl.scrollLeft : 0,
        maxScrollLeft: hScrollEl ? Math.max(0, hScrollEl.scrollWidth - hScrollEl.clientWidth) : 0,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!session || e.pointerId !== session.pointerId) return;
      if (activePointers.size > 1 || (e.pointerType === 'mouse' && e.buttons === 0)) {
        const wasLocked = session.locked;
        session = null;
        if (wasLocked) resetVisuals(true);
        return;
      }
      if (!swipeStateRef.current.enabled || document.documentElement.dataset.kigttsReordering === 'true') {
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
      if (nowCommitted && !session.committed) {
        swipeStateRef.current.haptic(12);
      }
      session.committed = nowCommitted;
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
        swipeStateRef.current.navigate({ name: target });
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

    rootEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerCancel, { passive: true });
    window.addEventListener('touchmove', onTouchMoveGuard, { passive: false });
    window.addEventListener('kigtts:drag-scroll-start', onDragScrollStart);

    return () => {
      clearResetTimer();
      clearClickSuppress();
      resetVisuals(false);
      rootEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('touchmove', onTouchMoveGuard);
      window.removeEventListener('kigtts:drag-scroll-start', onDragScrollStart);
    };
  }, [landscape]);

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
        showToast('已开始添加到桌面');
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
          <span className="install-prompt-text">推荐使用安卓客户端，完整离线与原生体验</span>
          <button
            type="button"
            className="install-prompt-cta"
            onClick={() => setAndroidAppDialogOpen(true)}
          >
            下载应用
          </button>
          <button
            type="button"
            className="install-prompt-close"
            aria-label="关闭安装应用推荐"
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
          <span className="install-prompt-text">添加到桌面，全屏秒开体验更佳</span>
          <button
            type="button"
            className="install-prompt-cta"
            onClick={handleInstallBannerAction}
          >
            {pwa.canNativePrompt ? '一键添加' : '查看引导'}
          </button>
          <button
            type="button"
            className="install-prompt-close"
            aria-label="关闭添加到桌面提示"
            onClick={handleDismissInstallBanner}
          >
            <SymbolIcon name="close" size={16} />
          </button>
        </div>
      );
    }

    return null;
  };

  const androidAppDialog = (
    <ModalDialog
      open={androidAppDialogOpen}
      title="安装 KIGTTS 安卓客户端"
      onClose={() => setAndroidAppDialogOpen(false)}
      maxWidth={420}
      actions={
        <button
          type="button"
          className="m3e-btn m3e-btn-text"
          onClick={() => setAndroidAppDialogOpen(false)}
        >
          关闭
        </button>
      }
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: 12,
          borderRadius: 18,
          background: 'var(--md-sys-color-surface-container-low)',
        }}
      >
        <img
          src="./assets/icons/apple-touch-icon.png"
          alt="KIGTTS"
          style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            flexShrink: 0,
            boxShadow: '0 2px 8px rgba(0,0,0,0.16)',
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15.5, fontWeight: 700 }}>KIGTTS for Android</div>
          <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
            支持离线本地语音、插件拓展、完整相机滤镜与系统级交互
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <a
          href={ANDROID_APP_LINKS.apk}
          target="_blank"
          rel="noopener noreferrer"
          className="m3e-btn m3e-btn-filled"
          style={{ width: '100%', minHeight: 44, fontSize: 14.5, textDecoration: 'none' }}
          onClick={() => setAndroidAppDialogOpen(false)}
        >
          <SymbolIcon name="download" size={18} />
          <span>直接下载最新 APK（GitHub）</span>
        </a>
        <a
          href={ANDROID_APP_LINKS.releases}
          target="_blank"
          rel="noopener noreferrer"
          className="m3e-btn m3e-btn-tonal"
          style={{ width: '100%', minHeight: 42, fontSize: 14, textDecoration: 'none' }}
          onClick={() => setAndroidAppDialogOpen(false)}
        >
          <SymbolIcon name="open_in_new" size={18} />
          <span>查看 GitHub 发布页</span>
        </a>
        <a
          href={ANDROID_APP_LINKS.website}
          target="_blank"
          rel="noopener noreferrer"
          className="m3e-btn m3e-btn-tonal"
          style={{ width: '100%', minHeight: 42, fontSize: 14, textDecoration: 'none' }}
          onClick={() => setAndroidAppDialogOpen(false)}
        >
          <SymbolIcon name="public" size={18} />
          <span>前往 KIGTTS 官网获取</span>
        </a>
      </div>
    </ModalDialog>
  );

  const toggleAutoPlayback = () => {
    const next = !persisted.autoPlayback;
    updatePersisted((p) => ({ ...p, autoPlayback: next }));
    showToast(
      next
        ? t('subtitle.auto_on', undefined, '已开启点击自动朗读')
        : t('subtitle.auto_off', undefined, '已关闭自动朗读'),
    );
  };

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
        <span>画板</span>
      </div>
      <div
        ref={swipeHintRightRef}
        className="home-swipe-hint is-right"
        data-testid="home-swipe-hint-camera"
        aria-hidden="true"
      >
        <SymbolIcon name="photo_camera" size={20} />
        <span>相机</span>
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
            aria-label={persisted.autoPlayback ? '关闭自动朗读' : '开启自动朗读'}
            title={persisted.autoPlayback ? '自动朗读已开启' : '自动朗读已关闭'}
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
            />
          )}
          </div>
        </div>

        <ListeningQuickSettingsDialog
          open={listenSettingsOpen}
          onClose={() => setListenSettingsOpen(false)}
        />
        <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
        {androidAppDialog}
        {swipeHints}
        {quickEditorOverlay}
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
            aria-label={persisted.autoPlayback ? '关闭自动朗读' : '开启自动朗读'}
            title={persisted.autoPlayback ? '自动朗读已开启' : '自动朗读已关闭'}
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
        />
      )}

      <ListeningQuickSettingsDialog
        open={listenSettingsOpen}
        onClose={() => setListenSettingsOpen(false)}
      />
      <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
      {androidAppDialog}
      {swipeHints}
      {quickEditorOverlay}
    </div>
  );
};
