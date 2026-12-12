import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { AppProvider, useApp, type ExitingStackEntry, type StackEntry } from './state/AppContext';
import { blendRgbWithScrimHex, resolvePalette, sampleTopEdgeRgb } from './theme/colorEngine';
import { installIosViewportFix } from './utils/iosViewportFix';
import { installMouseDragScroll } from './utils/mouseDragScroll';
import { I18nProvider, materializePresetSelection, useI18n } from './i18n/i18n';
import { DEFAULT_PRESET_IDS } from './data/presets';
import type { Destination } from './types/app';
import { LogoHorizontal } from './components/BrandMark';
import { EdgeSwipeBack } from './components/EdgeSwipeBack';
import { ModalDialog } from './components/M3Controls';
import { PageStackLayer, type PageLayerRole } from './components/PageStackLayer';
import { HomeScreen } from './screens/home/HomeScreen';
import { OnboardingScreen } from './screens/onboarding/OnboardingScreen';
import { SketchScreen } from './screens/sketch/SketchScreen';
import { CameraScreen } from './screens/camera/CameraScreen';
import { AlbumScreen } from './screens/camera/AlbumScreen';
import { PersonalCardScreen, PersonalCardHero } from './screens/profile/PersonalCardScreen';
import { FavoriteDetailScreen, FavoritesScreen } from './screens/profile/FavoritesScreen';
import { SettingsHomeScreen } from './screens/settings/SettingsHomeScreen';
import { AppearanceScreen } from './screens/settings/AppearanceScreen';
import {
  AboutScreen,
  BackupRestoreScreen,
  CameraSettingsScreen,
  CameraWatermarkSettingsScreen,
  FeedbackSettingsScreen,
  FontSettingsScreen,
  LanguageScreen,
  QuickActionsScreen,
  RecognitionSettingsScreen,
  SpeechSettingsScreen,
} from './screens/settings/SettingsSubScreens';

const AppRouter: React.FC = () => {
  const {
    persisted,
    updatePersisted,
    destination,
    stack,
    exitingEntries,
    retireExitingEntry,
    effectiveTheme,
    ledDarkOverride,
    backgroundUrl,
    systemDark,
    toastMessage,
    incomingSharedCard,
    dismissIncomingCard,
    saveIncomingCard,
  } = useApp();
  const { t, ready } = useI18n();
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashLeaving, setSplashLeaving] = useState(false);

  // Mobile-style mouse drag-to-scroll with kinetic inertia across scrollable containers
  useEffect(() => installMouseDragScroll(), []);
  // iOS Safari / Standalone PWA rotation safe-area reflow guard
  useEffect(() => installIosViewportFix(), []);

  // Cold startup wordmark animation -> smooth fade out (1.0.2 parity)
  useEffect(() => {
    if (!ready) return;
    if (persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion) {
      setSplashVisible(false);
      return;
    }
    const t1 = window.setTimeout(() => setSplashLeaving(true), 420);
    const t2 = window.setTimeout(() => setSplashVisible(false), 720);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [ready, persisted.theme.inkScreen, persisted.subtitleAppearance.reducedMotion]);

  // Ensure users who skipped directly or upgraded have initial default presets if completely empty after onboarding
  useEffect(() => {
    if (!ready || !persisted.onboardingDone) return;
    if (persisted.categories.length === 0) {
      const { categories, phrases } = materializePresetSelection(DEFAULT_PRESET_IDS, t);
      updatePersisted((prev) => ({
        ...prev,
        categories,
        phrases,
        selectedCategory: categories[0]?.name || '',
      }));
    }
  }, [ready, persisted.onboardingDone, persisted.categories.length, t, updatePersisted]);

  const isSecondaryPage = destination.name !== 'home';
  const showBg =
    Boolean(backgroundUrl) &&
    !effectiveTheme.inkScreen &&
    !ledDarkOverride &&
    (!isSecondaryPage || effectiveTheme.secondaryPageBackground) &&
    destination.name !== 'camera' &&
    destination.name !== 'sketch';

  const instantMotion =
    persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion;

  // Smooth Onboarding -> Home transition matching FirstRunHost.kt (fadeOut 110ms + fadeIn/slideInVertically 200ms @ 100ms delay)
  const [onboardingSettledDone, setOnboardingSettledDone] = useState(persisted.onboardingDone);
  useEffect(() => {
    if (persisted.onboardingDone) {
      if (onboardingSettledDone) return;
      if (instantMotion) {
        setOnboardingSettledDone(true);
        return;
      }
      const timer = window.setTimeout(() => setOnboardingSettledDone(true), 340);
      return () => window.clearTimeout(timer);
    }
    if (onboardingSettledDone) {
      setOnboardingSettledDone(false);
    }
  }, [persisted.onboardingDone, onboardingSettledDone, instantMotion]);

  const onboardingClosing =
    persisted.onboardingDone && !onboardingSettledDone && !instantMotion;

  // Exact AppearanceBackdrop.kt (`appearanceBackgroundDim`):
  // Home uses sharp NONE (0px) + raw dim; secondary pages use PAGE (3px) + 0.2 + 0.8 * dim.
  const clampedDim = Math.max(0, Math.min(1, effectiveTheme.backgroundDim));
  const activeScrimOpacity = isSecondaryPage ? 1 - 0.8 * (1 - clampedDim) : clampedDim;
  const [topEdgeRgb, setTopEdgeRgb] = useState<[number, number, number] | null>(null);

  // Decode & sample the raw top-edge RGB ONCE per backgroundUrl / orientation resize (never on page switches)
  useEffect(() => {
    let cancelled = false;
    if (!backgroundUrl) {
      setTopEdgeRgb(null);
      return;
    }
    const run = () => {
      sampleTopEdgeRgb(backgroundUrl).then((rgb) => {
        if (!cancelled && rgb) setTopEdgeRgb(rgb);
      });
    };
    run();
    window.addEventListener('resize', run);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', run);
    };
  }, [backgroundUrl]);

  // Synchronously sync root background, theme-color, and color-scheme for both iOS Safari/PWA
  // and Android Chrome/Edge (re-inserting meta[name="theme-color"] forces Android Edge's
  // native Activity theme-color observer to update the bottom navigation bar reliably).
  useLayoutEffect(() => {
    const root = document.documentElement;
    const palette = resolvePalette(effectiveTheme, systemDark);
    const fallbackBg = palette.colors.background || '#f6fafa';
    const isCamera = destination.name === 'camera';

    const statusHex = isCamera
      ? '#000000'
      : showBg && backgroundUrl && topEdgeRgb
        ? blendRgbWithScrimHex(topEdgeRgb, fallbackBg, activeScrimOpacity)
        : showBg && backgroundUrl && effectiveTheme.backgroundSeed && activeScrimOpacity < 0.7
          ? effectiveTheme.backgroundSeed
          : fallbackBg;
    const isDarkBar = isCamera || palette.isDark;
    const barScheme = isDarkBar ? 'dark' : 'light';

    root.classList.toggle('dark-theme', isDarkBar);
    root.style.setProperty('--kigtts-status-bg', statusHex);
    root.style.backgroundColor = statusHex;
    root.style.colorScheme = barScheme;
    document.body.style.backgroundColor = statusHex;
    document.body.style.colorScheme = barScheme;

    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) {
      metaScheme.setAttribute('content', barScheme);
    } else {
      const meta = document.createElement('meta');
      meta.name = 'color-scheme';
      meta.content = barScheme;
      document.head.appendChild(meta);
    }

    const existingMetas = document.querySelectorAll('meta[name="theme-color"]');
    if (
      existingMetas.length === 1 &&
      !existingMetas[0].hasAttribute('media') &&
      existingMetas[0].getAttribute('content') === statusHex
    ) {
      return;
    }
    existingMetas.forEach((m) => m.remove());
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = statusHex;
    document.head.appendChild(meta);
  }, [
    destination.name,
    showBg,
    backgroundUrl,
    topEdgeRgb,
    activeScrimOpacity,
    systemDark,
    effectiveTheme,
  ]);

  const renderDestination = (dest: Destination) => {
    switch (dest.name) {
      case 'home':
        return <HomeScreen />;
      case 'sketch':
        return <SketchScreen />;
      case 'camera':
        return <CameraScreen initialMode={dest.initialMode} />;
      case 'album':
        return <AlbumScreen initialPhotoId={dest.initialPhotoId} />;
      case 'settings':
        return <SettingsHomeScreen />;
      case 'settings-appearance':
        return <AppearanceScreen />;
      case 'settings-language':
        return <LanguageScreen />;
      case 'settings-fonts':
        return <FontSettingsScreen />;
      case 'settings-speech':
        return <SpeechSettingsScreen />;
      case 'settings-recognition':
        return <RecognitionSettingsScreen />;
      case 'settings-feedback':
        return <FeedbackSettingsScreen />;
      case 'settings-quick-actions':
        return <QuickActionsScreen />;
      case 'settings-camera':
        return <CameraSettingsScreen />;
      case 'settings-camera-watermark':
        return <CameraWatermarkSettingsScreen />;
      case 'settings-backup':
        return <BackupRestoreScreen />;
      case 'settings-about':
        return <AboutScreen />;
      case 'personal-card':
        return <PersonalCardScreen />;
      case 'favorites':
        return <FavoritesScreen />;
      case 'favorite-detail':
        return <FavoriteDetailScreen id={dest.id} />;
    }
  };

  // Combine active stack + exiting pages in monotonic id order so React keeps the exact
  // same component & DOM instance when a page transitions foreground <-> background or foreground -> exiting.
  const combinedLayers = useMemo(() => {
    const getSlideDir = (dest: Destination): 1 | -1 => (dest.name === 'sketch' ? -1 : 1);
    const stackTopIdx = stack.length - 1;
    const list: Array<{
      entry: StackEntry | ExitingStackEntry;
      role: PageLayerRole;
      slideDirection: 1 | -1;
      coveredByDirection: 1 | -1;
      handoff?: ExitingStackEntry['handoff'];
    }> = [];

    stack.forEach((entry, idx) => {
      const role: PageLayerRole =
        idx === stackTopIdx
          ? 'foreground'
          : idx === stackTopIdx - 1
            ? 'background'
            : 'buried';
      const coveredByDirection: 1 | -1 =
        idx < stackTopIdx ? getSlideDir(stack[idx + 1].dest) : 1;
      list.push({
        entry,
        role,
        slideDirection: getSlideDir(entry.dest),
        coveredByDirection,
      });
    });

    exitingEntries.forEach((entry) => {
      list.push({
        entry,
        role: 'exiting',
        slideDirection: getSlideDir(entry.dest),
        coveredByDirection: 1,
        handoff: entry.handoff,
      });
    });

    list.sort((a, b) => a.entry.id - b.entry.id);
    return list;
  }, [stack, exitingEntries]);

  return (
    <div className="app-shell">
      {/* Keep background bitmap decoded & pinned in GPU cache across page transitions (prevents 1-frame decode flash) */}
      {backgroundUrl && !persisted.theme.inkScreen && (
        <img
          src={backgroundUrl}
          alt=""
          aria-hidden="true"
          decoding="sync"
          style={{
            position: 'fixed',
            width: 1,
            height: 1,
            opacity: 0.001,
            pointerEvents: 'none',
            zIndex: -1,
          }}
        />
      )}
      <div
        className={`ios-status-bar-shield ${
          !persisted.onboardingDone || onboardingClosing || (showBg && backgroundUrl) || destination.name === 'camera'
            ? 'is-minimal'
            : ''
        }`}
        aria-hidden="true"
      />

      {persisted.onboardingDone && (
        <div className={`page-stack-host ${onboardingClosing ? 'onboarding-home-enter' : ''}`}>
          {combinedLayers.map(({ entry, role, slideDirection, coveredByDirection, handoff }, idx) => {
            const isLayerSecondary = entry.dest.name !== 'home';
            const layerShowBg =
              Boolean(backgroundUrl) &&
              !effectiveTheme.inkScreen &&
              !(entry.dest.name === 'home' && ledDarkOverride) &&
              (!isLayerSecondary || effectiveTheme.secondaryPageBackground) &&
              entry.dest.name !== 'camera' &&
              entry.dest.name !== 'sketch';
            const layerScrimOpacity = isLayerSecondary
              ? 1 - 0.8 * (1 - clampedDim)
              : clampedDim;

            return (
              <PageStackLayer
                key={entry.id}
                entryId={entry.id}
                dest={entry.dest}
                role={role}
                zIndex={10 + idx}
                slideDirection={slideDirection}
                coveredByDirection={coveredByDirection}
                instant={instantMotion}
                backgroundUrl={backgroundUrl}
                showBackdrop={layerShowBg}
                isSecondaryBackdrop={isLayerSecondary}
                bgScrimOpacity={layerScrimOpacity}
                handoff={handoff}
                onRetired={retireExitingEntry}
              >
                {renderDestination(entry.dest)}
              </PageStackLayer>
            );
          })}
        </div>
      )}

      {(!persisted.onboardingDone || onboardingClosing) && (
        <div
          className={`page-stack-host onboarding-host-layer ${onboardingClosing ? 'is-exiting' : ''}`}
          style={{ zIndex: 30 }}
        >
          <div className="page-layer is-foreground" style={{ zIndex: 1 }}>
            <div className="page-layer-content">
              <OnboardingScreen interactive={!onboardingClosing} />
            </div>
          </div>
        </div>
      )}

      {/* Mobile / iOS Lower Left & Right Edge Swipe-Back Gesture */}
      <EdgeSwipeBack />

      {/* Startup Wordmark Overlay */}
      {splashVisible && (
        <div className={`startup-splash ${splashLeaving ? 'is-leaving' : ''}`}>
          <div className="startup-splash-logo">
            <LogoHorizontal height={48} />
          </div>
        </div>
      )}

      {/* Incoming shared card via URL hash */}
      <ModalDialog
        open={incomingSharedCard !== null}
        title="收到一张扩列名片"
        onClose={dismissIncomingCard}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={dismissIncomingCard}>
              暂不保存
            </button>
            <button type="button" className="m3e-btn m3e-btn-filled" onClick={saveIncomingCard}>
              收进扩列收藏夹
            </button>
          </>
        }
      >
        {incomingSharedCard && <PersonalCardHero profile={incomingSharedCard} />}
      </ModalDialog>

      {/* Global Toast */}
      {toastMessage && (
        <div className="app-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

const RootWithI18n: React.FC = () => {
  const { persisted } = useApp();
  return (
    <I18nProvider language={persisted.language}>
      <AppRouter />
    </I18nProvider>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <RootWithI18n />
  </AppProvider>
);

export default App;
