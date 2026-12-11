import React, { useEffect, useState } from 'react';
import { AppProvider, useApp } from './state/AppContext';
import { installIosViewportFix } from './utils/iosViewportFix';
import { installMouseDragScroll } from './utils/mouseDragScroll';
import { I18nProvider, materializePresetSelection, useI18n } from './i18n/i18n';
import { DEFAULT_PRESET_IDS } from './data/presets';
import { LogoHorizontal } from './components/BrandMark';
import { EdgeSwipeBack } from './components/EdgeSwipeBack';
import { ModalDialog } from './components/M3Controls';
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
    backgroundUrl,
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
    !persisted.theme.inkScreen &&
    (!isSecondaryPage || persisted.theme.secondaryPageBackground) &&
    destination.name !== 'camera' &&
    destination.name !== 'sketch';

  // Exact AppearanceBackdrop.kt (`appearanceBackgroundDim`):
  // Home uses sharp NONE (0px) + raw dim; secondary pages use PAGE (3px) + 0.2 + 0.8 * dim.
  const clampedDim = Math.max(0, Math.min(1, persisted.theme.backgroundDim));
  const bgScrimOpacity = isSecondaryPage ? 1 - 0.8 * (1 - clampedDim) : clampedDim;

  const renderScreen = () => {
    if (!persisted.onboardingDone) {
      return <OnboardingScreen />;
    }
    switch (destination.name) {
      case 'home':
        return <HomeScreen />;
      case 'sketch':
        return <SketchScreen />;
      case 'camera':
        return <CameraScreen initialMode={destination.initialMode} />;
      case 'album':
        return <AlbumScreen initialPhotoId={destination.initialPhotoId} />;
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
      case 'settings-backup':
        return <BackupRestoreScreen />;
      case 'settings-about':
        return <AboutScreen />;
      case 'personal-card':
        return <PersonalCardScreen />;
      case 'favorites':
        return <FavoritesScreen />;
      case 'favorite-detail':
        return <FavoriteDetailScreen id={destination.id} />;
    }
  };

  return (
    <div className="app-shell">
      <div
        className={`ios-status-bar-shield ${
          (showBg && backgroundUrl) || destination.name === 'camera' ? 'is-minimal' : ''
        }`}
        aria-hidden="true"
      />
      {showBg && backgroundUrl && (
        <div className={`app-bg-layer ${isSecondaryPage ? 'is-secondary' : ''}`}>
          <img src={backgroundUrl} alt="" className="app-bg-img" />
          <div className="app-bg-scrim" style={{ opacity: bgScrimOpacity }} />
        </div>
      )}

      {renderScreen()}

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
