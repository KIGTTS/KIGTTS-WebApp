import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, saveMediaBlob } from '../../state/AppContext';
import { buildLocalizedPresets, getUiLanguageLabel, materializePresetSelection, UI_LANGUAGES, useI18n } from '../../i18n/i18n';
import type { ContrastLevel, CornerLevel, ThemeMode, UiLanguageCode } from '../../types/app';
import { DEFAULT_PRESET_IDS } from '../../data/presets';
import { extractSeedFromBlob } from '../../theme/colorEngine';
import {
  ColorPickerModal,
  M3Checkbox,
  ModalDialog,
  SegmentedChoice,
  SettingItem,
  SettingsGroup,
  ToggleSetting,
} from '../../components/M3Controls';
import { LogoWordmark, SymbolIcon, WelcomeWordmark } from '../../components/BrandMark';
import { InstallAppGuideDialog } from '../../components/InstallAppGuide';
import { WelcomeMascot } from '../../components/WelcomeMascot';
import { registerBackHandler } from '../../utils/backNavigation';
import { subscribeGravityTilt } from '../../utils/gravitySensor';
import { usePwaInstall } from '../../utils/pwaInstall';

export const OnboardingScreen: React.FC<{ interactive?: boolean }> = ({ interactive = true }) => {
  const {
    persisted,
    setTheme,
    setLanguage,
    completeOnboardingWithPresets,
    showToast,
  } = useApp();
  const { t } = useI18n();

  const [step, setStep] = useState(0); // 0: Welcome, 1: Appearance, 2: Presets, 3: Legal/Ready
  const [selectedPresets, setSelectedPresets] = useState<string[]>(DEFAULT_PRESET_IDS);
  const [expandedPreset, setExpandedPreset] = useState<string | null>('general');
  const [accepted, setAccepted] = useState(true);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<{ title: string; content: string } | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const pwa = usePwaInstall();

  const flowersRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);

  const theme = persisted.theme;
  const instantMotion = theme.inkScreen || persisted.subtitleAppearance.reducedMotion;
  const totalSteps = 4;

  // Support lower-edge swipe-back between onboarding steps
  useEffect(() => {
    if (!interactive || step <= 0) return;
    return registerBackHandler(() => {
      setStep((s) => Math.max(0, s - 1));
      return true;
    });
  }, [interactive, step]);

  // Keep off-screen slides inert so keyboard Tab/focus cannot scroll the clipped pager viewport
  useEffect(() => {
    if (viewportRef.current && viewportRef.current.scrollLeft !== 0) {
      viewportRef.current.scrollLeft = 0;
    }
    slideRefs.current.forEach((el, idx) => {
      if (!el) return;
      if ('inert' in el) {
        (el as HTMLElement & { inert: boolean }).inert = idx !== step;
      }
    });
  }, [step]);

  const presetGroups = useMemo(() => buildLocalizedPresets(t), [t]);

  const openLegal = async (kind: 'privacy' | 'agreement') => {
    const file = kind === 'privacy' ? './assets/legal/privacy_policy.md' : './assets/legal/user_agreement.md';
    const title = kind === 'privacy' ? t('settings.category.privacy_policy', undefined, '隐私政策') : t('settings.category.user_agreement', undefined, '用户协议');
    try {
      const res = await fetch(file);
      const text = await res.text();
      setLegalDoc({ title, content: text });
    } catch {
      setLegalDoc({ title, content: t('about.legal_read_failed', undefined, '无法读取本地协议文档。') });
    }
  };

  const finishOnboarding = () => {
    if (!interactive) return;
    const { categories, phrases } = materializePresetSelection(selectedPresets, t, persisted.categories);
    completeOnboardingWithPresets(selectedPresets, categories, phrases);
  };

  // Zero-rerender GPU parallax for decorative background flowers (desktop pointer + mobile gravity sensor)
  useEffect(() => {
    const el = flowersRef.current;
    if (!el || instantMotion || !interactive) return;
    let hasGravity = false;
    const onMove = (e: MouseEvent) => {
      if (hasGravity) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 14;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 10;
      el.style.setProperty('--ob-px', `${nx.toFixed(2)}px`);
      el.style.setProperty('--ob-py', `${ny.toFixed(2)}px`);
    };
    const unsubGravity = subscribeGravityTilt(({ flowerTilt }) => {
      hasGravity = true;
      // Match OnboardingFlowers.kt: translationX = 22dp * depth * gravity.x, translationY = 16dp * depth * gravity.y
      el.style.setProperty('--ob-px', `${(flowerTilt.x * 22).toFixed(2)}px`);
      el.style.setProperty('--ob-py', `${(flowerTilt.y * 16).toFixed(2)}px`);
    });
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      unsubGravity();
    };
  }, [instantMotion, interactive]);

  const ctaLabel =
    step === 0
      ? t('onboarding.begin', undefined, '继续')
      : step === 1
      ? t('onboarding.appearance.confirm', undefined, '继续')
      : step === 2
      ? t('onboarding.presets.confirm', undefined, '继续')
      : t('onboarding.start', undefined, '开始使用 KIGTTS');

  return (
    <div
      className={`onboarding-root ${instantMotion ? 'is-instant' : ''}`}
      data-step={step}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: 'var(--md-sys-color-background)',
        color: 'var(--md-sys-color-on-background)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        paddingTop: 'var(--kigtts-safe-top)',
        paddingBottom: 'var(--kigtts-safe-bottom)',
        paddingLeft: 'var(--kigtts-safe-left)',
        paddingRight: 'var(--kigtts-safe-right)',
      }}
    >
      {/* Decorative pastel M3E flowers matching OnboardingFlowers.kt with gentle step drift */}
      {!theme.inkScreen && (
        <div
          ref={flowersRef}
          className="onboarding-flowers"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
        >
          <div
            className="onboarding-flower"
            style={{
              top: -40,
              right: -40,
              width: 220,
              height: 220,
              borderRadius: '44% 56% 62% 38% / 48% 42% 58% 52%',
              background: 'var(--md-sys-color-primary-container)',
              opacity: 0.65,
              transform: `translate3d(calc(var(--ob-px, 0px) * -0.6 + ${-step * 14}px), calc(var(--ob-py, 0px) * -0.6 + ${step > 0 ? -10 : 0}px), 0) rotate(${step * 6}deg)`,
            }}
          />
          <div
            className="onboarding-flower"
            style={{
              top: '36%',
              left: -58,
              width: 170,
              height: 170,
              borderRadius: '58% 42% 45% 55% / 52% 60% 40% 48%',
              background: 'var(--md-sys-color-tertiary-container)',
              opacity: 0.55,
              transform: `translate3d(calc(var(--ob-px, 0px) * 0.5 + ${-step * 10}px), calc(var(--ob-py, 0px) * 0.5 + ${step === 0 ? 34 : -18}px), 0) rotate(${-step * 8}deg)`,
            }}
          />
          <div
            className="onboarding-flower"
            style={{
              bottom: -30,
              right: -24,
              width: 240,
              height: 240,
              borderRadius: '52% 48% 40% 60% / 55% 45% 55% 45%',
              background: 'var(--md-sys-color-secondary-container)',
              opacity: 0.5,
              transform: `translate3d(calc(var(--ob-px, 0px) * 0.7 + ${-step * 18}px), calc(var(--ob-py, 0px) * 0.6), 0) rotate(${step * 5}deg)`,
            }}
          />
        </div>
      )}

      <div className="onboarding-column">
        {/* Top Progress Header with 200ms crossfade matching OnboardingScreen.kt */}
        <div className="onboarding-header">
          <div className={`onboarding-header-layer ${step > 0 ? 'is-visible' : ''}`} aria-hidden={step === 0}>
            <LogoWordmark height={28} />
            <div
              style={{
                flex: 1,
                height: 5,
                borderRadius: 999,
                background: 'var(--md-sys-color-surface-container-highest)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${((step + 1) / totalSteps) * 100}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: 'var(--md-sys-color-primary)',
                  transition: instantMotion ? 'none' : 'width 320ms cubic-bezier(0.2, 0, 0, 1)',
                }}
              />
            </div>
            <button
              type="button"
              className="plain-icon-btn"
              aria-label={t('onboarding.prev_step', undefined, '上一步')}
              tabIndex={step > 0 ? 0 : -1}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              <SymbolIcon name="arrow_back" size={22} />
            </button>
          </div>

          <div
            className={`onboarding-header-layer is-end ${step === 0 ? 'is-visible' : ''}`}
            aria-hidden={step !== 0}
          >
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              tabIndex={step === 0 ? 0 : -1}
              onClick={finishOnboarding}
            >
              {t('onboarding.skip', undefined, '直接进入')}
            </button>
          </div>
        </div>

        {/* HorizontalPager Step Viewport (320ms smooth horizontal slide matching OnboardingScreen.kt) */}
        <div ref={viewportRef} className="onboarding-pager-viewport" data-testid="onboarding-pages">
          <div
            className={`onboarding-pager-track ${instantMotion ? 'is-instant' : ''}`}
            style={{ transform: `translate3d(-${step * 100}%, 0, 0)` }}
          >
            {/* Step 0: Welcome */}
            <section
              ref={(el) => {
                slideRefs.current[0] = el;
              }}
              className="onboarding-slide"
              data-testid="onboarding-welcome"
              aria-hidden={step !== 0}
            >
              <div style={{ minHeight: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h1 style={{ margin: 0, fontSize: 32, fontWeight: 'var(--kigtts-weight-medium)', letterSpacing: -0.4 }}>
                    {t('onboarding.welcome.title', undefined, '欢迎使用')}
                  </h1>
                  <WelcomeWordmark />
                  <p style={{ margin: 0, fontSize: 15, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t('onboarding.welcome.body', undefined, '娃娃们的随身对白框 · 纯网页版 1.0.0')}
                  </p>

                  {/* Language Pill */}
                  <div style={{ paddingTop: 6 }}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 14px',
                        borderRadius: 999,
                        background: 'var(--md-sys-color-secondary-container)',
                        color: 'var(--md-sys-color-on-secondary-container)',
                      }}
                    >
                      <SymbolIcon name="language" size={18} />
                      <select
                        aria-label={t('settings.category.language', undefined, '界面语言')}
                        value={persisted.language}
                        onChange={(e) => setLanguage(e.target.value as UiLanguageCode)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: 'inherit',
                          fontSize: 14,
                          fontWeight: 'var(--kigtts-weight-medium)',
                          outline: 'none',
                          cursor: 'pointer',
                        }}
                      >
                        {UI_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code} style={{ color: '#111' }}>
                            {getUiLanguageLabel(l.code, t)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 'auto',
                    display: 'flex',
                    justifyContent: 'flex-end',
                    paddingTop: 12,
                  }}
                >
                  <WelcomeMascot
                    maxWidth="min(440px, 63dvh)"
                    inkScreen={persisted.theme.inkScreen}
                    reducedMotion={persisted.subtitleAppearance.reducedMotion}
                    active={interactive && step === 0}
                    testId="onboarding-welcome-art"
                  />
                </div>
              </div>
            </section>

            {/* Step 1: Appearance */}
            <section
              ref={(el) => {
                slideRefs.current[1] = el;
              }}
              className="onboarding-slide"
              data-testid="onboarding-appearance"
              aria-hidden={step !== 1}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 28, fontWeight: 'var(--kigtts-weight-medium)' }}>
                    {t('onboarding.appearance.title', undefined, '选个喜欢的外观')}
                  </h2>
                  <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t('onboarding.appearance.body', undefined, '先选张喜欢的图当背景，配色和圆角也可以在这里试试')}
                  </p>
                </div>

                <SettingsGroup title={t('appearance.theme_palette', undefined, '主题与配色')}>
                  <SettingItem
                    title={t('appearance.theme_mode', undefined, '主题模式')}
                    icon="brightness_auto"
                    position={theme.inkScreen ? 'SINGLE' : 'FIRST'}
                  >
                    <SegmentedChoice<ThemeMode>
                      value={theme.mode}
                      onChange={(m) => setTheme((prev) => ({ ...prev, mode: m }))}
                      options={[
                        { value: 'SYSTEM', label: t('appearance.mode.system', undefined, '跟随系统') },
                        { value: 'LIGHT', label: t('appearance.mode.light', undefined, '亮色') },
                        { value: 'DARK', label: t('appearance.mode.dark', undefined, '深色') },
                      ]}
                    />
                  </SettingItem>

                  {!theme.inkScreen && (
                    <>
                      <SettingItem
                        title={t('appearance.custom_seed', undefined, '主题色')}
                        summary={theme.seed}
                        icon="palette"
                        position="MIDDLE"
                        onClick={() => setColorPickerOpen(true)}
                        trailing={
                          <span
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: '50%',
                              background: theme.seed,
                              border: '2px solid var(--md-sys-color-outline-variant)',
                            }}
                          />
                        }
                      />
                      <SettingItem
                        title={t('appearance.background_image', undefined, '背景图片')}
                        summary={
                          theme.backgroundId
                            ? t('onboarding.bg_custom', undefined, '已设置自定义背景')
                            : t('appearance.not_selected', undefined, '未设置')
                        }
                        icon="image"
                        position="LAST"
                        trailing={
                          <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 34, padding: '0 12px', fontSize: 13, cursor: 'pointer' }}>
                            <span>{t('action.select', undefined, '选择')}</span>
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={async (e) => {
                                const f = e.target.files?.[0];
                                if (!f) return;
                                const rec = await saveMediaBlob(f, 'IMAGE', f.name);
                                const seed = await extractSeedFromBlob(f);
                                setTheme((prev) => ({
                                  ...prev,
                                  backgroundId: rec.id,
                                  backgroundSeed: seed,
                                  colorSource: seed ? 'BACKGROUND' : prev.colorSource,
                                }));
                                showToast(t('onboarding.bg_extracted', undefined, '已设置背景并自动提取配色'));
                              }}
                            />
                          </label>
                        }
                      />
                    </>
                  )}
                </SettingsGroup>

                <SettingsGroup title={t('appearance.display_shapes', undefined, '显示与形状')}>
                  <ToggleSetting
                    title={t('appearance.ink_screen', undefined, '墨水屏模式')}
                    summary={t('appearance.ink_screen.hint', undefined, '纯黑白高对比线框控件，关闭界面过渡动画')}
                    icon="contrast"
                    position="FIRST"
                    checked={theme.inkScreen}
                    onChange={(v) => setTheme((prev) => ({ ...prev, inkScreen: v }))}
                  />
                  {!theme.inkScreen && (
                    <SettingItem title={t('appearance.contrast', undefined, '对比度')} icon="tonality" position="MIDDLE">
                      <SegmentedChoice<ContrastLevel>
                        value={theme.contrast}
                        onChange={(c) => setTheme((prev) => ({ ...prev, contrast: c }))}
                        options={[
                          { value: 'DEFAULT', label: t('appearance.contrast_choice.default', undefined, '默认') },
                          { value: 'MEDIUM', label: t('appearance.contrast_choice.medium', undefined, '中') },
                          { value: 'HIGH', label: t('appearance.contrast_choice.high', undefined, '高') },
                        ]}
                      />
                    </SettingItem>
                  )}
                  <SettingItem title={t('appearance.corners', undefined, '圆角大小')} icon="rounded_corner" position="LAST">
                    <SegmentedChoice<CornerLevel>
                      value={theme.cornerLevel}
                      onChange={(r) => setTheme((prev) => ({ ...prev, cornerLevel: r }))}
                      options={[
                        { value: 'SMALL', label: t('appearance.corner_choice.small', undefined, '小') },
                        { value: 'MEDIUM', label: t('appearance.corner_choice.medium', undefined, '中') },
                        { value: 'LARGE', label: t('appearance.corner_choice.large', undefined, '大') },
                      ]}
                    />
                  </SettingItem>
                </SettingsGroup>
              </div>
            </section>

            {/* Step 2: Presets */}
            <section
              ref={(el) => {
                slideRefs.current[2] = el;
              }}
              className="onboarding-slide"
              data-testid="onboarding-presets"
              aria-hidden={step !== 2}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 28, fontWeight: 'var(--kigtts-weight-medium)' }}>
                    {t('onboarding.presets.title', undefined, '挑选常用的快捷短语')}
                  </h2>
                  <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t('onboarding.presets_count_hint', undefined, '已内置 9 组 51 张预设卡片，按需勾选，之后随时可以编辑增删。')}
                  </p>
                </div>

                <SettingsGroup>
                  {presetGroups.map((g, idx) => {
                    const checked = selectedPresets.includes(g.id);
                    const isOpen = expandedPreset === g.id;
                    const pos =
                      presetGroups.length === 1
                        ? 'SINGLE'
                        : idx === 0
                        ? 'FIRST'
                        : idx === presetGroups.length - 1
                        ? 'LAST'
                        : 'MIDDLE';
                    return (
                      <SettingItem
                        key={g.id}
                        title={`${g.name} (${g.phrases.length})`}
                        summary={g.phrases.slice(0, 3).map((p) => p.title).join(' · ')}
                        icon={g.icon}
                        position={pos}
                        onClick={() => setExpandedPreset(isOpen ? null : g.id)}
                        trailing={
                          <M3Checkbox
                            checked={checked}
                            ariaLabel={g.name}
                            onChange={(on) => {
                              setSelectedPresets((prev) =>
                                on ? [...prev, g.id] : prev.filter((id) => id !== g.id),
                              );
                            }}
                          />
                        }
                      >
                        {isOpen && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {g.phrases.map((p) => (
                              <span
                                key={p.title}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: 10,
                                  background: 'var(--md-sys-color-surface-container)',
                                  fontSize: 12.5,
                                }}
                              >
                                {p.title}
                              </span>
                            ))}
                          </div>
                        )}
                      </SettingItem>
                    );
                  })}
                </SettingsGroup>
              </div>
            </section>

            {/* Step 3: Ready & Legal */}
            <section
              ref={(el) => {
                slideRefs.current[3] = el;
              }}
              className="onboarding-slide"
              data-testid="onboarding-ready"
              aria-hidden={step !== 3}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 28, fontWeight: 'var(--kigtts-weight-medium)' }}>
                    {t('onboarding.ready_title', undefined, '准备就绪')}
                  </h2>
                  <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t(
                      'onboarding.ready_body',
                      undefined,
                      '纯网页版所有快捷文本、画板、相册和名片均仅保存在本地浏览器，不会上传到任何服务器。',
                    )}
                  </p>
                </div>

                <SettingsGroup title={t('onboarding.web_notes_group', undefined, '网页端功能说明')}>
                  <SettingItem
                    title={t('onboarding.web_speech_title', undefined, '语音朗读与聆听字幕')}
                    summary={t(
                      'onboarding.web_speech_summary',
                      undefined,
                      '调用浏览器内置语音合成与实时语音识别，使用时按需申请麦克风权限',
                    )}
                    icon="hearing"
                    position="FIRST"
                  />
                  <SettingItem
                    title={t('onboarding.web_camera_title', undefined, '滤镜相机')}
                    summary={t(
                      'onboarding.web_camera_summary',
                      undefined,
                      '调用浏览器摄像头拍照与录像；无摄像头时也可导入本地照片',
                    )}
                    icon="photo_camera"
                    position="MIDDLE"
                  />
                  <SettingItem
                    title={t('onboarding.web_trimmed_title', undefined, '仅设备级特性已精简')}
                    summary={t(
                      'onboarding.web_trimmed_summary',
                      undefined,
                      '系统全局悬浮球、锁屏常驻通知、桌面小工具、蓝牙字幕与本地 APK 插件运行时在纯网页中不适用',
                    )}
                    icon="info"
                    position="LAST"
                  />
                </SettingsGroup>

                {!pwa.isStandalone && (
                  <SettingsGroup title={t('install.title', undefined, '添加到桌面')}>
                    <SettingItem
                      title={t('onboarding.install_title', undefined, '添加到主屏幕 / 桌面（推荐）')}
                      summary={
                        pwa.canNativePrompt
                          ? t('onboarding.install_summary_native', undefined, '一键安装为独立应用，无网也能全屏打开')
                          : t('onboarding.install_summary_guide', undefined, '按引导添加到主屏幕，支持全屏与离线使用')
                      }
                      icon="add_to_home_screen"
                      position="SINGLE"
                      onClick={() => setInstallGuideOpen(true)}
                      trailing={<SymbolIcon name="chevron_right" size={20} />}
                    />
                  </SettingsGroup>
                )}

                <SettingsGroup title={t('onboarding.legal_title', undefined, '协议与隐私')}>
                  <SettingItem
                    title={t('settings.category.privacy_policy', undefined, '隐私政策')}
                    icon="security"
                    position="FIRST"
                    onClick={() => openLegal('privacy')}
                    trailing={<SymbolIcon name="chevron_right" size={20} />}
                  />
                  <SettingItem
                    title={t('settings.category.user_agreement', undefined, '用户协议')}
                    icon="description"
                    position="LAST"
                    onClick={() => openLegal('agreement')}
                    trailing={<SymbolIcon name="chevron_right" size={20} />}
                  />
                </SettingsGroup>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setAccepted((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setAccepted((v) => !v);
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '6px 4px',
                    fontSize: 14,
                    cursor: 'pointer',
                  }}
                >
                  <M3Checkbox
                    checked={accepted}
                    ariaLabel={t('onboarding.legal_confirm', undefined, '我已阅读并同意《用户协议》和《隐私政策》')}
                    onChange={setAccepted}
                  />
                  <span>{t('onboarding.legal_confirm', undefined, '我已阅读并同意《用户协议》和《隐私政策》')}</span>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Bottom Primary Pill CTA with 200ms label crossfade */}
        <div className="onboarding-footer">
          <button
            type="button"
            className="m3e-btn m3e-btn-filled"
            data-testid="onboarding-next"
            disabled={step === 3 && !accepted}
            style={{ width: '100%', minHeight: 50, fontSize: 15.5 }}
            onClick={() => {
              if (!interactive) return;
              if (step < totalSteps - 1) setStep((s) => s + 1);
              else finishOnboarding();
            }}
          >
            <span key={step} className="onboarding-cta-label">
              {ctaLabel}
            </span>
          </button>
        </div>
      </div>

      <ColorPickerModal
        open={colorPickerOpen}
        title={t('appearance.choose_color', undefined, '选择主题色')}
        value={theme.seed}
        onConfirm={(hex) => {
          setTheme((prev) => ({ ...prev, seed: hex, colorSource: 'CUSTOM' }));
          setColorPickerOpen(false);
        }}
        onClose={() => setColorPickerOpen(false)}
      />

      <ModalDialog
        open={legalDoc !== null}
        title={legalDoc?.title}
        onClose={() => setLegalDoc(null)}
        maxWidth={560}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setLegalDoc(null)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13.5, margin: 0, lineHeight: 1.65 }}>
          {legalDoc?.content}
        </pre>
      </ModalDialog>
      <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
    </div>
  );
};
