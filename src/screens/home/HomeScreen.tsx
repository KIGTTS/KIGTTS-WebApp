import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import { LogoWordmark, SymbolIcon } from '../../components/BrandMark';
import { InstallAppGuideDialog } from '../../components/InstallAppGuide';
import { registerBackHandler } from '../../utils/backNavigation';
import { usePageActive } from '../../utils/pageNavigationMotion';
import { dismissInstallBanner, isInstallBannerDismissed, usePwaInstall } from '../../utils/pwaInstall';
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
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => isInstallBannerDismissed());
  const pwa = usePwaInstall();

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
  const showInstallBanner = !pwa.isStandalone && !installBannerDismissed && !expanded;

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

  const handleDismissInstallBanner = () => {
    dismissInstallBanner();
    setInstallBannerDismissed(true);
  };

  const renderInstallBanner = () =>
    showInstallBanner ? (
      <div className="install-prompt-bar" data-testid="install-prompt-bar">
        <img src="./assets/icons/apple-touch-icon.png" alt="" className="install-prompt-icon" />
        <span className="install-prompt-text">添加到桌面，支持全屏与离线使用</span>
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
    ) : null;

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
      <div className="home-root is-landscape">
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
        {quickEditorOverlay}
      </div>
    );
  }

  // PORTRAIT LAYOUT (HomeScreen.kt)
  const maxCapH = Math.max(112, Math.min(viewport.h * 0.4, 300));

  return (
    <div className="home-root">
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
      {quickEditorOverlay}
    </div>
  );
};
