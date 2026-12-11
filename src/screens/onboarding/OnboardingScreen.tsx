import React, { useEffect, useMemo, useState } from 'react';
import { useApp, saveMediaBlob } from '../../state/AppContext';
import { buildLocalizedPresets, materializePresetSelection, UI_LANGUAGES, useI18n } from '../../i18n/i18n';
import type { ContrastLevel, CornerLevel, ThemeMode, UiLanguageCode } from '../../types/app';
import { DEFAULT_PRESET_IDS } from '../../data/presets';
import { extractSeedFromBlob } from '../../theme/colorEngine';
import {
  ColorPickerModal,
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
import { usePwaInstall } from '../../utils/pwaInstall';

export const OnboardingScreen: React.FC = () => {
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
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const pwa = usePwaInstall();

  // Support lower-edge swipe-back between onboarding steps
  useEffect(() => {
    if (step <= 0) return;
    return registerBackHandler(() => {
      setStep((s) => Math.max(0, s - 1));
      return true;
    });
  }, [step]);

  const presetGroups = useMemo(() => buildLocalizedPresets(t), [t]);
  const totalSteps = 4;

  const openLegal = async (kind: 'privacy' | 'agreement') => {
    const file = kind === 'privacy' ? './assets/legal/privacy_policy.md' : './assets/legal/user_agreement.md';
    const title = kind === 'privacy' ? t('settings.category.privacy_policy', undefined, '隐私政策') : t('settings.category.user_agreement', undefined, '用户协议');
    try {
      const res = await fetch(file);
      const text = await res.text();
      setLegalDoc({ title, content: text });
    } catch {
      setLegalDoc({ title, content: '无法读取本地协议文档。' });
    }
  };

  const finishOnboarding = () => {
    const { categories, phrases } = materializePresetSelection(selectedPresets, t, persisted.categories);
    completeOnboardingWithPresets(selectedPresets, categories, phrases);
  };

  // Skip quickly if user already had phrases
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (persisted.theme.inkScreen || persisted.subtitleAppearance.reducedMotion) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 14;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 10;
      setParallax({ x: nx, y: ny });
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [persisted.theme.inkScreen, persisted.subtitleAppearance.reducedMotion]);

  const theme = persisted.theme;

  return (
    <div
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
      {/* Decorative pastel M3E flowers matching new-01-welcome.png */}
      {!theme.inkScreen && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
          <div
            style={{
              position: 'absolute',
              top: -40,
              right: -40,
              width: 220,
              height: 220,
              borderRadius: '44% 56% 62% 38% / 48% 42% 58% 52%',
              background: 'var(--md-sys-color-primary-container)',
              opacity: 0.65,
              transform: `translate(${-parallax.x * 0.6}px, ${-parallax.y * 0.6}px)`,
              transition: 'transform 220ms ease-out',
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: '36%',
              left: -58,
              width: 170,
              height: 170,
              borderRadius: '58% 42% 45% 55% / 52% 60% 40% 48%',
              background: 'var(--md-sys-color-tertiary-container)',
              opacity: 0.55,
              transform: `translate(${parallax.x * 0.5}px, ${parallax.y * 0.5}px)`,
              transition: 'transform 220ms ease-out',
            }}
          />
          <div
            style={{
              position: 'absolute',
              bottom: -30,
              right: -24,
              width: 240,
              height: 240,
              borderRadius: '52% 48% 40% 60% / 55% 45% 55% 45%',
              background: 'var(--md-sys-color-secondary-container)',
              opacity: 0.5,
            }}
          />
        </div>
      )}

      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: '100%',
          maxWidth: 580,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          padding: '12px 22px 16px',
        }}
      >
        {/* Top Progress Header (visible on steps > 0) */}
        <div style={{ height: 48, display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
          {step > 0 ? (
            <>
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
                    transition: 'width 260ms var(--kigtts-spring)',
                  }}
                />
              </div>
              <button
                type="button"
                className="plain-icon-btn"
                aria-label="上一步"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                <SymbolIcon name="arrow_back" size={22} />
              </button>
            </>
          ) : (
            <div style={{ marginLeft: 'auto' }}>
              <button
                type="button"
                className="m3e-btn m3e-btn-text"
                onClick={finishOnboarding}
              >
                直接进入
              </button>
            </div>
          )}
        </div>

        {/* Step Content */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 0 14px' }}>
          {step === 0 && (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h1 style={{ margin: 0, fontSize: 32, fontWeight: 500, letterSpacing: -0.4 }}>
                  {t('onboarding.welcome.title', undefined, '欢迎使用')}
                </h1>
                <WelcomeWordmark />
                <p style={{ margin: 0, fontSize: 15, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {t('onboarding.welcome.body', undefined, '娃娃们的随身对白框 · 纯网页版 1.0.2')}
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
                      aria-label="界面语言"
                      value={persisted.language}
                      onChange={(e) => setLanguage(e.target.value as UiLanguageCode)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        fontSize: 14,
                        fontWeight: 500,
                        outline: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {UI_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code} style={{ color: '#111' }}>
                          {l.label}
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
                  testId="onboarding-welcome-art"
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 28, fontWeight: 500 }}>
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
                      { value: 'SYSTEM', label: '跟随系统' },
                      { value: 'LIGHT', label: '亮色' },
                      { value: 'DARK', label: '深色' },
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
                      title="背景图片"
                      summary={theme.backgroundId ? '已设置自定义背景' : '未设置'}
                      icon="image"
                      position="LAST"
                      trailing={
                        <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 34, padding: '0 12px', fontSize: 13, cursor: 'pointer' }}>
                          <span>选择</span>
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
                              showToast('已设置背景并自动提取配色');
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
                  <SettingItem title="对比度" icon="tonality" position="MIDDLE">
                    <SegmentedChoice<ContrastLevel>
                      value={theme.contrast}
                      onChange={(c) => setTheme((prev) => ({ ...prev, contrast: c }))}
                      options={[
                        { value: 'DEFAULT', label: '默认' },
                        { value: 'MEDIUM', label: '中' },
                        { value: 'HIGH', label: '高' },
                      ]}
                    />
                  </SettingItem>
                )}
                <SettingItem title="圆角大小" icon="rounded_corner" position="LAST">
                  <SegmentedChoice<CornerLevel>
                    value={theme.cornerLevel}
                    onChange={(r) => setTheme((prev) => ({ ...prev, cornerLevel: r }))}
                    options={[
                      { value: 'SMALL', label: '小' },
                      { value: 'MEDIUM', label: '中' },
                      { value: 'LARGE', label: '大' },
                    ]}
                  />
                </SettingItem>
              </SettingsGroup>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 28, fontWeight: 500 }}>
                  {t('onboarding.presets.title', undefined, '挑选常用的快捷短语')}
                </h2>
                <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  已同步原版 1.0.2 的 9 组 51 张预设卡片，按需勾选，之后随时可以编辑增删。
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
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setSelectedPresets((prev) =>
                              on ? [...prev, g.id] : prev.filter((id) => id !== g.id),
                            );
                          }}
                          style={{ width: 20, height: 20, accentColor: 'var(--md-sys-color-primary)', cursor: 'pointer' }}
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
          )}

          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 28, fontWeight: 500 }}>准备就绪</h2>
                <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  纯网页版所有快捷文本、画板、相册和名片均仅保存在本地浏览器，不会上传到任何服务器。
                </p>
              </div>

              <SettingsGroup title="网页端功能说明">
                <SettingItem
                  title="语音朗读与聆听字幕"
                  summary="调用浏览器内置语音合成与实时语音识别，使用时按需申请麦克风权限"
                  icon="hearing"
                  position="FIRST"
                />
                <SettingItem
                  title="滤镜拍立得相机"
                  summary="调用浏览器摄像头拍照、拍立得与录像；无摄像头时也可导入本地照片"
                  icon="photo_camera"
                  position="MIDDLE"
                />
                <SettingItem
                  title="仅设备级特性已精简"
                  summary="系统全局悬浮球、锁屏常驻通知、桌面小工具、蓝牙字幕与本地 APK 插件运行时在纯网页中不适用"
                  icon="info"
                  position="LAST"
                />
              </SettingsGroup>

              {!pwa.isStandalone && (
                <SettingsGroup title="添加到桌面">
                  <SettingItem
                    title="添加到主屏幕 / 桌面（推荐）"
                    summary={
                      pwa.canNativePrompt
                        ? '一键安装为独立应用，无网也能全屏打开'
                        : '按引导添加到主屏幕，支持全屏与离线使用'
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

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '6px 4px',
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                  style={{ width: 20, height: 20, accentColor: 'var(--md-sys-color-primary)' }}
                />
                <span>{t('onboarding.legal_confirm', undefined, '我已阅读并同意《用户协议》和《隐私政策》')}</span>
              </label>
            </div>
          )}
        </div>

        {/* Bottom Primary Pill CTA */}
        <div style={{ paddingTop: 10, flexShrink: 0 }}>
          <button
            type="button"
            className="m3e-btn m3e-btn-filled"
            disabled={step === 3 && !accepted}
            style={{ width: '100%', minHeight: 50, fontSize: 15.5 }}
            onClick={() => {
              if (step < totalSteps - 1) setStep((s) => s + 1);
              else finishOnboarding();
            }}
          >
            {step === 0
              ? t('onboarding.begin', undefined, '继续')
              : step === 1
              ? t('onboarding.appearance.confirm', undefined, '继续')
              : step === 2
              ? t('onboarding.presets.confirm', undefined, '继续')
              : t('onboarding.start', undefined, '开始使用 KIGTTS')}
          </button>
        </div>
      </div>

      <ColorPickerModal
        open={colorPickerOpen}
        title="选择主题色"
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
            关闭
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
