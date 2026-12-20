import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_THEME,
  normalizeSubtitlePlaceholder,
  saveMediaBlob,
  useApp,
} from '../../state/AppContext';
import { getDisplayFontName, getUiLanguageLabel, useI18n } from '../../i18n/i18n';
import type { ContrastLevel, CornerLevel, ThemeColorSource, ThemeMode } from '../../types/app';
import { extractSeedFromBlob } from '../../theme/colorEngine';
import {
  ColorPickerModal,
  DetentSlider,
  M3Checkbox,
  ModalDialog,
  PageScaffold,
  SegmentedChoice,
  SettingItem,
  SettingsGroup,
  ToggleSetting,
} from '../../components/M3Controls';
import { LogoWordmark, SymbolIcon } from '../../components/BrandMark';

export const AppearanceScreen: React.FC = () => {
  const {
    persisted,
    updatePersisted,
    setTheme,
    setSubtitleAppearance,
    navigate,
    navigateBack,
    backgroundUrl,
    showToast,
    quickPageKeysPromptOpen,
    answerQuickPageKeysPrompt,
  } = useApp();
  const { t } = useI18n();

  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [placeholderDialog, setPlaceholderDialog] = useState(false);
  const [placeholderDraft, setPlaceholderDraft] = useState('');
  const [skipPageKeysPrompt, setSkipPageKeysPrompt] = useState(false);

  useEffect(() => {
    if (quickPageKeysPromptOpen) setSkipPageKeysPrompt(false);
  }, [quickPageKeysPromptOpen]);

  // Draggable bottom sheet state matching AppearanceSettingsScreen.kt
  const layoutRef = useRef<HTMLDivElement | null>(null);
  const [layoutHeight, setLayoutHeight] = useState(640);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const dragRef = useRef<{ startY: number; startOffset: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = layoutRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setLayoutHeight(entry.contentRect.height);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const theme = persisted.theme;
  const sub = persisted.subtitleAppearance;
  const langLabel = getUiLanguageLabel(persisted.language, t);
  const displayFontName = getDisplayFontName(theme, t);
  const hasBackdrop = Boolean(backgroundUrl) && theme.secondaryPageBackground && !theme.inkScreen;

  const displayedPlaceholder =
    persisted.subtitlePlaceholder === null
      ? t('subtitle.placeholder', undefined, '点击输入文字')
      : persisted.subtitlePlaceholder;

  const collapsedOffset = Math.max(150, Math.min(340, Math.round(layoutHeight * 0.44)));
  const sheetOffset = dragOffset !== null ? dragOffset : sheetExpanded ? 0 : collapsedOffset;

  const handlePickBackground = async (file: File) => {
    const rec = await saveMediaBlob(file, 'IMAGE', file.name);
    const extracted = await extractSeedFromBlob(file);
    setTheme((prev) => ({
      ...prev,
      backgroundId: rec.id,
      backgroundSeed: extracted,
      colorSource: extracted ? 'BACKGROUND' : prev.colorSource,
    }));
    showToast(
      extracted
        ? t('appearance.bg_applied_extracted', { color: extracted }, `已应用背景图并取色 ${extracted}`)
        : t('appearance.bg_applied', undefined, '已应用背景图'),
    );
  };

  const openPlaceholderEditor = () => {
    setPlaceholderDraft(displayedPlaceholder);
    setPlaceholderDialog(true);
  };

  const previewCorner =
    theme.cornerLevel === 'SMALL' ? 4 : theme.cornerLevel === 'MEDIUM' ? 8 : 11;
  const previewGreeting = t('appearance.preview.greeting', undefined, '你好');

  return (
    <PageScaffold
      title={t('settings.category.appearance', undefined, '外观')}
      onBack={navigateBack}
      large={false}
      noScroll
      hasBackdrop={hasBackdrop}
    >
      <div ref={layoutRef} className="appearance-layout">
        {/* Top Fixed Miniature Portrait Home Preview (AppearanceHomePreview.kt) */}
        <div className="appearance-preview-slot">
          <div
            aria-label={t('appearance.preview.description', { sample: previewGreeting }, `主界面预览，示例文字：${previewGreeting}`)}
            style={{
              position: 'relative',
              height: '100%',
              aspectRatio: '400 / 832',
              maxWidth: '100%',
              borderRadius: 12,
              overflow: 'hidden',
              background: 'var(--md-sys-color-background)',
              border: theme.inkScreen
                ? '1.5px solid var(--md-sys-color-on-surface)'
                : '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)',
              padding: 6,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              boxShadow: theme.inkScreen ? 'none' : '0 4px 18px rgba(0,0,0,0.08)',
            }}
          >
            {backgroundUrl && !theme.inkScreen && (
              <>
                <img
                  src={backgroundUrl}
                  alt=""
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'var(--md-sys-color-background)',
                    opacity: theme.backgroundDim,
                  }}
                />
              </>
            )}

            {/* Mini header */}
            <div
              style={{
                position: 'relative',
                zIndex: 1,
                height: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 2px',
                color: 'var(--kigtts-compact-plain)',
              }}
            >
              <SymbolIcon name="volume_off" size={11} />
              <span style={{ color: 'var(--md-sys-color-on-surface)' }}>
                <LogoWordmark height={10} />
              </span>
              <SymbolIcon name="settings" size={11} />
            </div>

            {/* Mini subtitle card */}
            <div
              style={{
                position: 'relative',
                zIndex: 1,
                flex: 1.05,
                borderRadius: previewCorner,
                background: theme.inkScreen
                  ? 'var(--md-sys-color-surface)'
                  : backgroundUrl
                  ? 'color-mix(in srgb, var(--md-sys-color-surface-container-high) 88%, transparent)'
                  : 'var(--md-sys-color-surface-container-high)',
                border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                padding: 4,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span
                  style={{
                    width: 22,
                    height: 9,
                    borderRadius: 5,
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
              </div>

              <div
                style={{
                  textAlign: 'center',
                  fontSize: 22,
                  lineHeight: 1.1,
                  color: 'var(--md-sys-color-on-surface)',
                  fontWeight: sub.bold ? Math.min(900, theme.fontWeight + 300) : theme.fontWeight,
                }}
              >
                {previewGreeting}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span
                  style={{
                    width: 20,
                    height: 9,
                    borderRadius: 5,
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
                <span
                  style={{
                    width: 20,
                    height: 9,
                    borderRadius: 5,
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
              </div>
            </div>

            {/* Mini quick-text drawer with 6 cards + grip bar + 3 tabs */}
            <div
              style={{
                position: 'relative',
                zIndex: 1,
                flex: 0.95,
                borderRadius: previewCorner,
                background: theme.inkScreen
                  ? 'var(--md-sys-color-surface)'
                  : backgroundUrl
                  ? 'color-mix(in srgb, var(--md-sys-color-surface-container) 85%, transparent)'
                  : 'var(--md-sys-color-surface-container)',
                border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                padding: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 11 }}>
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
                <span
                  style={{
                    width: 24,
                    height: 2.5,
                    borderRadius: 2,
                    background: 'var(--md-sys-color-primary)',
                  }}
                />
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: theme.inkScreen ? 'transparent' : 'var(--kigtts-compact-container)',
                    border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                  }}
                />
              </div>

              <div
                style={{
                  flex: 1,
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 2.5,
                }}
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <span
                    key={i}
                    style={{
                      borderRadius: Math.max(2, Math.round(previewCorner * 0.55)),
                      background: theme.inkScreen
                        ? 'var(--md-sys-color-surface)'
                        : 'var(--md-sys-color-surface-container-lowest)',
                      border: theme.inkScreen ? '1px solid var(--md-sys-color-on-surface)' : 'none',
                    }}
                  />
                ))}
              </div>

              <div style={{ display: 'flex', gap: 2.5, height: 10 }}>
                <span
                  style={{
                    flex: 1,
                    borderRadius: 999,
                    background: theme.inkScreen
                      ? 'var(--md-sys-color-on-surface)'
                      : 'var(--md-sys-color-primary-container)',
                  }}
                />
                <span
                  style={{
                    flex: 1,
                    borderRadius: 3,
                    border: '1px solid var(--md-sys-color-outline-variant)',
                  }}
                />
                <span
                  style={{
                    flex: 1,
                    borderRadius: 3,
                    border: '1px solid var(--md-sys-color-outline-variant)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Draggable Bottom Settings Sheet (AppearanceSettingsScreen.kt) */}
        <div
          className={`appearance-sheet ${dragOffset !== null ? 'is-dragging' : ''}`}
          style={{ transform: `translateY(${sheetOffset}px)` }}
        >
          <div
            role="button"
            tabIndex={0}
            aria-label={t('appearance.resize_sheet', undefined, '展开或收起外观设置')}
            className="appearance-sheet-handle"
            onClick={() => {
              if (!dragRef.current?.moved) setSheetExpanded((e) => !e);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSheetExpanded((v) => !v);
              }
            }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              dragRef.current = { startY: e.clientY, startOffset: sheetOffset, moved: false };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.abs(dy) > 6) dragRef.current.moved = true;
              if (!dragRef.current.moved) return;
              const next = Math.max(0, Math.min(collapsedOffset, dragRef.current.startOffset + dy));
              setDragOffset(next);
            }}
            onPointerUp={() => {
              const dr = dragRef.current;
              dragRef.current = null;
              if (!dr?.moved) {
                setDragOffset(null);
                return;
              }
              const cur = dragOffset ?? sheetOffset;
              setDragOffset(null);
              setSheetExpanded(cur < collapsedOffset * 0.5);
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setDragOffset(null);
            }}
          >
            <span className="appearance-sheet-pill" />
          </div>

          <div
            className="appearance-sheet-body"
            style={{
              paddingBottom: `${sheetOffset + 32}px`,
            }}
          >
            {/* Assets: Background & Font */}
            <SettingsGroup title={t('appearance.background_fonts', undefined, '背景与字体')} hasBackdrop={hasBackdrop}>
              <SettingItem
                title={t('nav.fonts', undefined, '字体设置')}
                summary={t(
                  theme.fontBold ? 'appearance.font_summary_bold' : 'appearance.font_summary',
                  { name: displayFontName, weight: theme.fontWeight },
                  `${displayFontName} · 字重 ${theme.fontWeight}${theme.fontBold ? ' · 粗体' : ''}`,
                )}
                icon="font_download"
                position={theme.inkScreen ? 'SINGLE' : 'FIRST'}
                onClick={() => navigate({ name: 'settings-fonts' })}
                trailing={<SymbolIcon name="chevron_right" size={20} />}
              />

              {!theme.inkScreen && (
                <>
                  <SettingItem
                    title={t('appearance.background_image', undefined, '背景图')}
                    summary={theme.backgroundId ? t('appearance.selected', undefined, '已选择') : t('appearance.not_selected', undefined, '未选择')}
                    icon="image"
                    position={theme.backgroundId ? 'MIDDLE' : 'LAST'}
                    trailing={
                      <div style={{ display: 'flex', gap: 6 }}>
                        {theme.backgroundId && (
                          <button
                            type="button"
                            className="m3e-btn m3e-btn-text"
                            style={{ minHeight: 34, padding: '0 10px', fontSize: 13 }}
                            onClick={() =>
                              setTheme((prev) => ({
                                ...prev,
                                backgroundId: null,
                                backgroundSeed: null,
                                colorSource: 'CUSTOM',
                              }))
                            }
                          >
                            {t('web.clear', undefined, '清除')}
                          </button>
                        )}
                        <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 34, padding: '0 12px', fontSize: 13, cursor: 'pointer' }}>
                          <span>{t('appearance.pick_image', undefined, '选择图片')}</span>
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handlePickBackground(f);
                            }}
                          />
                        </label>
                      </div>
                    }
                  />

                  {theme.backgroundId && (
                    <>
                      <SettingItem
                        title={t('appearance.background_dim', undefined, '背景遮罩浓度')}
                        summary={`${Math.round(theme.backgroundDim * 100)}%`}
                        icon="opacity"
                        position="MIDDLE"
                      >
                        <DetentSlider
                          min={0}
                          max={0.85}
                          step={0.05}
                          defaultValue={0.35}
                          value={theme.backgroundDim}
                          onChange={(v) => setTheme((prev) => ({ ...prev, backgroundDim: v }))}
                        />
                      </SettingItem>
                      <ToggleSetting
                        title={t('appearance.other_pages', undefined, '其他页面显示背景')}
                        icon="wallpaper"
                        position="LAST"
                        checked={theme.secondaryPageBackground}
                        onChange={(v) => setTheme((prev) => ({ ...prev, secondaryPageBackground: v }))}
                      />
                    </>
                  )}
                </>
              )}
            </SettingsGroup>

            {/* Theme & Palette */}
            <SettingsGroup
              title={t(theme.inkScreen ? 'appearance.theme_mode' : 'appearance.theme_palette', undefined, '主题与配色')}
              hasBackdrop={hasBackdrop}
            >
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
                    title={t('appearance.color_source', undefined, '取色来源')}
                    icon="palette"
                    position={theme.colorSource === 'CUSTOM' ? 'MIDDLE' : 'LAST'}
                  >
                    <SegmentedChoice<ThemeColorSource>
                      value={theme.colorSource}
                      onChange={(src) => {
                        if (src === 'BACKGROUND' && !theme.backgroundId) {
                          showToast(t('appearance.background_pick_first', undefined, '请先选择背景图片'));
                          return;
                        }
                        setTheme((prev) => ({ ...prev, colorSource: src }));
                      }}
                      options={[
                        { value: 'BACKGROUND', label: t('appearance.source_bg_full', undefined, '从背景图取色') },
                        { value: 'CUSTOM', label: t('appearance.source_custom_full', undefined, '自定义主题色') },
                      ]}
                    />
                  </SettingItem>

                  {theme.colorSource === 'CUSTOM' && (
                    <SettingItem
                      title={t('appearance.custom_seed', undefined, '主题色')}
                      summary={theme.seed}
                      position="LAST"
                      onClick={() => setColorPickerOpen(true)}
                      trailing={
                        <span
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: '50%',
                            background: theme.seed,
                            border: '2px solid var(--md-sys-color-outline-variant)',
                          }}
                        />
                      }
                    />
                  )}
                </>
              )}
            </SettingsGroup>

            {/* Display & Shapes (AppearanceDisplaySettings.kt) */}
            <SettingsGroup title={t('appearance.display_shapes', undefined, '显示与形状')} hasBackdrop={hasBackdrop}>
              <ToggleSetting
                title={t('appearance.ink_screen', undefined, '墨水屏模式')}
                summary={t('appearance.ink_screen.hint', undefined, '黑白配色与线框控件，暂停背景图、灯牌与过渡动画')}
                icon="contrast"
                position="FIRST"
                checked={theme.inkScreen}
                onChange={(v) => setTheme((prev) => ({ ...prev, inkScreen: v }))}
              />

              {!theme.inkScreen && (
                <>
                  <SettingItem
                    title={t('appearance.contrast', undefined, '对比度')}
                    summary={t('appearance.contrast.hint', undefined, '让文字与控件更醒目')}
                    icon="tonality"
                    position="MIDDLE"
                  >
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
                  <ToggleSetting
                    title={t('appearance.dark', undefined, '更深黑')}
                    summary={t('appearance.dark.body', undefined, '深色模式使用更暗的背景')}
                    icon="dark_mode"
                    position="MIDDLE"
                    checked={theme.deeperDark}
                    onChange={(v) => setTheme((prev) => ({ ...prev, deeperDark: v }))}
                  />
                </>
              )}

              <SettingItem title={t('appearance.corners', undefined, '圆角')} icon="rounded_corner" position="LAST">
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

            {/* Subtitle Placeholder Setting (SubtitlePlaceholderSetting.kt) */}
            <SettingsGroup title={t('appearance.subtitle', undefined, '字幕')} hasBackdrop={hasBackdrop}>
              <SettingItem
                title={t('appearance.placeholder_setting', undefined, '空白提示')}
                summary={
                  displayedPlaceholder.trim().length > 0
                    ? displayedPlaceholder
                    : t('appearance.placeholder_hidden', undefined, '不显示')
                }
                icon="text_fields"
                position="SINGLE"
                onClick={openPlaceholderEditor}
              />
            </SettingsGroup>

            {/* Motion Settings (SubtitleMotionSettings.kt) */}
            {!theme.inkScreen && (
              <SettingsGroup title={t('appearance.subtitle_motion', undefined, '字幕动效')} hasBackdrop={hasBackdrop}>
                <ToggleSetting
                  title={t('appearance.less_motion', undefined, '减弱字幕动画')}
                  summary={t('appearance.less_motion.body', undefined, '保留清屏、快捷文本上屏和占位文字淡化')}
                  icon="motion_photos_off"
                  position="SINGLE"
                  checked={sub.reducedMotion}
                  onChange={(v) => setSubtitleAppearance((prev) => ({ ...prev, reducedMotion: v }))}
                />
              </SettingsGroup>
            )}

            {/* Language Entry */}
            <SettingsGroup title={t('language.screen', undefined, '语言')} hasBackdrop={hasBackdrop}>
              <SettingItem
                title={t('settings.category.language', undefined, '界面语言')}
                summary={langLabel}
                icon="language"
                position="SINGLE"
                onClick={() => navigate({ name: 'settings-language' })}
                trailing={<SymbolIcon name="chevron_right" size={20} />}
              />
            </SettingsGroup>

            <button
              type="button"
              className="m3e-btn m3e-btn-outlined"
              style={{ width: '100%' }}
              onClick={() => {
                setTheme(DEFAULT_THEME);
                showToast(t('appearance.reset_done', undefined, '外观设置已恢复默认'));
              }}
            >
              <SymbolIcon name="restore" size={20} />
              <span>{t('appearance.reset', undefined, '恢复默认外观')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Subtitle Placeholder Modal Dialog (SubtitlePlaceholderSetting.kt) */}
      <ModalDialog
        open={placeholderDialog}
        title={t('appearance.placeholder_setting', undefined, '空白提示')}
        onClose={() => setPlaceholderDialog(false)}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              style={{ marginRight: 'auto' }}
              onClick={() => {
                updatePersisted((prev) => ({
                  ...prev,
                  subtitlePlaceholder: null,
                  subtitlePlaceholderCustomized: false,
                }));
                setPlaceholderDialog(false);
              }}
            >
              {t('camera.reset_default', undefined, '恢复默认')}
            </button>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setPlaceholderDialog(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={() => {
                updatePersisted((prev) => ({
                  ...prev,
                  subtitlePlaceholder: normalizeSubtitlePlaceholder(placeholderDraft),
                  subtitlePlaceholderCustomized: true,
                }));
                setPlaceholderDialog(false);
              }}
            >
              {t('action.save', undefined, '保存')}
            </button>
          </>
        }
      >
        <label style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t('appearance.placeholder_text', undefined, '提示文字')}
        </label>
        <textarea
          autoFocus
          rows={3}
          className="m3e-textarea"
          value={placeholderDraft}
          onChange={(e) => setPlaceholderDraft(normalizeSubtitlePlaceholder(e.target.value))}
          placeholder={t('subtitle.placeholder', undefined, '点击输入文字')}
        />
        <span style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t('appearance.placeholder_hint', undefined, '留空则不显示提示')}
        </span>
      </ModalDialog>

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

      {/* E-Ink Recommendation Prompt for Quick Phrase Paging Controls (`QuickPageKeysPrompt.kt`) */}
      <ModalDialog
        open={quickPageKeysPromptOpen}
        title={t('feedback.page_keys.prompt', undefined, '开启快捷文本翻页键？')}
        onClose={() => answerQuickPageKeysPrompt(false, skipPageKeysPrompt)}
        maxWidth={400}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              data-testid="page-keys-prompt-dismiss"
              onClick={() => answerQuickPageKeysPrompt(false, skipPageKeysPrompt)}
            >
              {t('quick.not_now', undefined, '暂不开启')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              data-testid="page-keys-prompt-enable"
              onClick={() => answerQuickPageKeysPrompt(true, skipPageKeysPrompt)}
            >
              {t('action.enable', undefined, '开启')}
            </button>
          </>
        }
      >
        <div
          data-testid="quick-page-keys-prompt"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <p style={{ margin: 0, lineHeight: 1.55 }}>
            {t(
              'feedback.page_keys.explain',
              undefined,
              '墨水屏上点按比滑动更清晰。用上下键翻页，左右键切换分组。稍后也可以在「操作反馈」里调整',
            )}
          </p>
          <div
            role="checkbox"
            aria-checked={skipPageKeysPrompt}
            tabIndex={0}
            data-testid="page-keys-prompt-never"
            onClick={() => setSkipPageKeysPrompt((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSkipPageKeysPrompt((v) => !v);
              }
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              cursor: 'pointer',
              userSelect: 'none',
              padding: '4px 0',
            }}
          >
            <M3Checkbox
              checked={skipPageKeysPrompt}
              onChange={setSkipPageKeysPrompt}
              ariaLabel={t('theme.skip_prompt', undefined, '下次不再提醒')}
            />
            <span style={{ fontSize: 14 }}>{t('theme.skip_prompt', undefined, '下次不再提醒')}</span>
          </div>
        </div>
      </ModalDialog>
    </PageScaffold>
  );
};
