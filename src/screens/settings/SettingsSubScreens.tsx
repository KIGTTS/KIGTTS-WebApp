import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveMediaBlob, useApp } from '../../state/AppContext';
import { buildLocalizedPresets, getUiLanguageLabel, materializePresetSelection, UI_LANGUAGES, useI18n } from '../../i18n/i18n';
import type { CameraAspect, CategoryItem, GestureShapeId, PhotoFilterId, QuickPhrase, WatermarkStyle } from '../../types/app';
import { hexLuminance } from '../../theme/colorEngine';
import { PHOTO_FILTERS } from '../../data/presets';
import {
  DetentSlider,
  M3Checkbox,
  ModalDialog,
  PageScaffold,
  SegmentedChoice,
  SettingItem,
  SettingsGroup,
  ToggleSetting,
} from '../../components/M3Controls';
import { LogoHorizontal, SymbolIcon } from '../../components/BrandMark';
import { WelcomeMascot } from '../../components/WelcomeMascot';
import { WatermarkPickerContent, watermarkStyleLabel } from '../../components/WatermarkPickerContent';
import { isIosDevice } from '../../utils/iosViewportFix';
import { usePageActive } from '../../utils/pageNavigationMotion';
import {
  exportQuickCardsZip,
  inspectQuickCardsZipBytes,
  isZipBytes,
  materializeQuickCardsImport,
  nativeIconToSymbol,
  type InspectedQuickCardsArchive,
} from '../../storage/quickCardsCodec';

export const LanguageScreen: React.FC = () => {
  const { persisted, setLanguage, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;

  return (
    <PageScaffold title={t('settings.category.language', undefined, '界面语言')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup title={t('language.select_group', undefined, '选择显示语言')} hasBackdrop={hasBackdrop}>
        {UI_LANGUAGES.map((opt, idx) => {
          const active = persisted.language === opt.code;
          const pos = idx === 0 ? 'FIRST' : idx === UI_LANGUAGES.length - 1 ? 'LAST' : 'MIDDLE';
          const titleText = getUiLanguageLabel(opt.code, t);
          return (
            <SettingItem
              key={opt.code}
              title={titleText}
              summary={opt.code === 'system' ? undefined : opt.nativeLabel !== titleText ? opt.nativeLabel : undefined}
              position={pos}
              onClick={() => setLanguage(opt.code)}
              trailing={
                active ? (
                  <SymbolIcon name="check_circle" size={22} filled style={{ color: 'var(--md-sys-color-primary)' }} />
                ) : null
              }
            />
          );
        })}
      </SettingsGroup>
    </PageScaffold>
  );
};

export const FontSettingsScreen: React.FC = () => {
  const { persisted, setTheme, updatePersisted, navigateBack, backgroundUrl, showToast } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const theme = persisted.theme;

  const handleImportFont = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const familyName = `KigFont_${Date.now()}`;
      const face = new FontFace(familyName, buf);
      await face.load();
      document.fonts.add(face);
      const rec = await saveMediaBlob(file, 'HTML', file.name);
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const id = `font_${Date.now()}`;
      updatePersisted((prev) => ({
        ...prev,
        customFonts: [...prev.customFonts, { id, name: cleanName, family: familyName, mediaId: rec.id }],
        theme: { ...prev.theme, fontFamily: id, fontName: cleanName },
      }));
      showToast(t('fonts.imported_toast', { name: cleanName }, `已导入并应用字体「${cleanName}」`));
    } catch {
      showToast(t('font.import_failed', undefined, '字体解析失败，请使用标准 TTF / OTF / WOFF2 文件'));
    }
  };

  return (
    <PageScaffold
      title={t('nav.fonts', undefined, '字体设置')}
      onBack={navigateBack}
      hasBackdrop={hasBackdrop}
      actions={
        <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 38, padding: '0 14px', cursor: 'pointer' }}>
          <SymbolIcon name="upload_file" size={18} />
          <span>{t('fonts.import', undefined, '导入字体')}</span>
          <input
            type="file"
            accept=".ttf,.otf,.woff,.woff2"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportFont(f);
            }}
          />
        </label>
      }
    >
      {/* Live Font Preview Card */}
      <div
        style={{
          padding: 20,
          borderRadius: 'var(--kigtts-corner)',
          background: 'var(--md-sys-color-surface-container-high)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ fontSize: 28, fontWeight: theme.fontBold ? Math.min(900, theme.fontWeight + 250) : theme.fontWeight }}>
          {t('fonts.preview_sample', undefined, '你好，一起合个影吧！')}
        </div>
        <div style={{ fontSize: 15, color: 'var(--md-sys-color-on-surface-variant)' }}>
          KIGTTS 1.0.0 · 0123456789 · AaBbCc
        </div>
      </div>

      <SettingsGroup title={t('fonts.weight_group', undefined, '界面字重')} hasBackdrop={hasBackdrop}>
        <SettingItem
          title={t('fonts.default_weight', undefined, '默认字重')}
          summary={t('fonts.current_weight', { weight: theme.fontWeight }, `当前：${theme.fontWeight}`)}
          icon="line_weight"
          position="FIRST"
        >
          <DetentSlider
            min={100}
            max={900}
            step={50}
            defaultValue={400}
            value={theme.fontWeight}
            onChange={(v) => setTheme((prev) => ({ ...prev, fontWeight: v }))}
          />
        </SettingItem>
        <ToggleSetting
          title={t('fonts.extra_bold', undefined, '界面文字额外加粗')}
          summary={t('fonts.extra_bold_hint', undefined, '标题和按钮在当前字重上进一步加粗')}
          icon="format_bold"
          position="LAST"
          checked={theme.fontBold}
          onChange={(v) => setTheme((prev) => ({ ...prev, fontBold: v }))}
        />
      </SettingsGroup>

      <SettingsGroup title={t('fonts.available_group', undefined, '可用字体')} hasBackdrop={hasBackdrop}>
        <SettingItem
          title={t('appearance.system_font', undefined, '系统默认')}
          summary={t('fonts.system_summary', undefined, '跟随浏览器与操作系统默认字体')}
          icon="text_fields"
          position={persisted.customFonts.length === 0 ? 'SINGLE' : 'FIRST'}
          onClick={() => setTheme((prev) => ({ ...prev, fontFamily: 'system', fontName: t('appearance.system_font', undefined, '系统默认') }))}
          trailing={
            theme.fontFamily === 'system' ? (
              <SymbolIcon name="check_circle" size={22} filled style={{ color: 'var(--md-sys-color-primary)' }} />
            ) : null
          }
        />
        {persisted.customFonts.map((f, idx) => (
          <SettingItem
            key={f.id}
            title={f.name}
            summary={t('fonts.local_imported', undefined, '本地导入字体')}
            icon="font_download"
            position={idx === persisted.customFonts.length - 1 ? 'LAST' : 'MIDDLE'}
            onClick={() => setTheme((prev) => ({ ...prev, fontFamily: f.id, fontName: f.name }))}
            trailing={
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {theme.fontFamily === f.id && (
                  <SymbolIcon name="check_circle" size={22} filled style={{ color: 'var(--md-sys-color-primary)' }} />
                )}
                <button
                  type="button"
                  className="plain-icon-btn"
                  style={{ width: 34, height: 34, color: 'var(--md-sys-color-error)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    updatePersisted((prev) => ({
                      ...prev,
                      customFonts: prev.customFonts.filter((x) => x.id !== f.id),
                      theme:
                        prev.theme.fontFamily === f.id
                          ? { ...prev.theme, fontFamily: 'system', fontName: t('appearance.system_font', undefined, '系统默认') }
                          : prev.theme,
                    }));
                  }}
                >
                  <SymbolIcon name="delete_outline" size={18} />
                </button>
              </div>
            }
          />
        ))}
      </SettingsGroup>
    </PageScaffold>
  );
};

export const SpeechSettingsScreen: React.FC = () => {
  const { persisted, updatePersisted, voices, speakText, stopSpeaking, speaking, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const sp = persisted.speech;

  return (
    <PageScaffold title={t('settings.speech_title', undefined, '语音朗读 (TTS)')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup title={t('subtitle.read_aloud', undefined, '朗读')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('speech.auto_read_card', undefined, '点击卡片自动朗读')}
          icon="volume_up"
          position="FIRST"
          checked={persisted.autoPlayback}
          onChange={(v) => updatePersisted((prev) => ({ ...prev, autoPlayback: v }))}
        />

        <SettingItem title={t('speech.voice', undefined, '发音人')} icon="record_voice_over" position="LAST">
          <select
            className="m3e-select"
            value={sp.voiceURI}
            onChange={(e) => {
              const uri = e.target.value;
              const matched = voices.find((v) => v.voiceURI === uri);
              updatePersisted((prev) => ({
                ...prev,
                speech: {
                  ...prev.speech,
                  voiceURI: uri,
                  lang: matched?.lang || prev.speech.lang,
                },
              }));
            }}
          >
            <option value="">{t('speech.voice_auto', undefined, '自动选择系统默认语音')}</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        </SettingItem>
      </SettingsGroup>

      <SettingsGroup title={t('speech.params_group', undefined, '语音参数')} hasBackdrop={hasBackdrop}>
        <SettingItem title={t('speech.rate', undefined, '朗读语速')} summary={`${sp.rate.toFixed(2)}×`} icon="speed" position="FIRST">
          <DetentSlider
            min={0.5}
            max={2.0}
            step={0.05}
            defaultValue={1.0}
            value={sp.rate}
            onChange={(v) => updatePersisted((p) => ({ ...p, speech: { ...p.speech, rate: v } }))}
          />
        </SettingItem>
        <SettingItem title={t('speech.pitch', undefined, '音调')} summary={`${sp.pitch.toFixed(2)}`} icon="graphic_eq" position="MIDDLE">
          <DetentSlider
            min={0.5}
            max={2.0}
            step={0.05}
            defaultValue={1.0}
            value={sp.pitch}
            onChange={(v) => updatePersisted((p) => ({ ...p, speech: { ...p.speech, pitch: v } }))}
          />
        </SettingItem>
        <SettingItem title={t('speech.volume', undefined, '朗读音量')} summary={`${Math.round(sp.volume * 100)}%`} icon="volume_down" position="LAST">
          <DetentSlider
            min={0.1}
            max={1.0}
            step={0.05}
            defaultValue={1.0}
            value={sp.volume}
            onChange={(v) => updatePersisted((p) => ({ ...p, speech: { ...p.speech, volume: v } }))}
          />
        </SettingItem>
      </SettingsGroup>

      <button
        type="button"
        className="m3e-btn m3e-btn-filled"
        onClick={() =>
          speaking ? stopSpeaking() : speakText(t('speech.test_sample', undefined, '你好呀，我是 KIGTTS 随身对白框，一起合个影吧！'))
        }
      >
        <SymbolIcon name={speaking ? 'stop' : 'play_arrow'} size={20} />
        <span>
          {speaking
            ? t('speech.test_stop', undefined, '停止试听')
            : t('speech.test_start', undefined, '试听当前语音设置')}
        </span>
      </button>
    </PageScaffold>
  );
};

export const RecognitionSettingsScreen: React.FC = () => {
  const { persisted, updatePersisted, speechRecognitionSupported, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const rec = persisted.recognition;

  return (
    <PageScaffold title={t('listening.notification_channel', undefined, '语音识别')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup
        title={t('recognition.group', undefined, '聆听')}
        subtitle={speechRecognitionSupported ? undefined : t('recognition.unsupported_short', undefined, '当前浏览器不支持语音识别')}
        hasBackdrop={hasBackdrop}
      >
        <SettingItem title={t('listening.lang', undefined, '识别语言')} icon="translate" position="FIRST">
          <select
            className="m3e-select"
            value={rec.lang}
            onChange={(e) => updatePersisted((p) => ({ ...p, recognition: { ...p.recognition, lang: e.target.value } }))}
          >
            <option value="zh-CN">中文（简体）</option>
            <option value="zh-TW">中文（繁體）</option>
            <option value="ja-JP">日本語</option>
            <option value="ko-KR">한국어</option>
            <option value="en-US">English (US)</option>
          </select>
        </SettingItem>
        <ToggleSetting
          title={t('listening.continuous_title', undefined, '连续聆听')}
          icon="all_inclusive"
          position="MIDDLE"
          checked={rec.continuous}
          onChange={(v) => updatePersisted((p) => ({ ...p, recognition: { ...p.recognition, continuous: v } }))}
        />
        <ToggleSetting
          title={t('listening.final_only', undefined, '仅显示定稿结果')}
          icon="check_circle"
          position="MIDDLE"
          checked={rec.finalOnly}
          onChange={(v) => updatePersisted((p) => ({ ...p, recognition: { ...p.recognition, finalOnly: v } }))}
        />
        <SettingItem title={t('listening.font_size', undefined, '聆听字号')} summary={`${Math.round(rec.captionTextSize)}px`} icon="format_size" position="LAST">
          <DetentSlider
            min={14}
            max={44}
            step={1}
            defaultValue={20}
            value={rec.captionTextSize}
            onChange={(v) => updatePersisted((p) => ({ ...p, recognition: { ...p.recognition, captionTextSize: v } }))}
          />
        </SettingItem>
      </SettingsGroup>
    </PageScaffold>
  );
};

export const FeedbackSettingsScreen: React.FC = () => {
  const { persisted, updatePersisted, setQuickPageKeys, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;

  return (
    <PageScaffold
      title={t('settings.category.feedback', undefined, '操作反馈')}
      onBack={navigateBack}
      hasBackdrop={hasBackdrop}
    >
      <SettingsGroup title={t('feedback.section', undefined, '交互反馈')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('feedback.haptic', undefined, '触感反馈')}
          icon="vibration"
          position="FIRST"
          checked={persisted.feedback.hapticsEnabled}
          onChange={(v) =>
            updatePersisted((p) => ({ ...p, feedback: { ...p.feedback, hapticsEnabled: v } }))
          }
        />
        <ToggleSetting
          title={t('feedback.edge_back', undefined, '边缘滑动返回')}
          summary={t('feedback.edge_back_hint', undefined, '在屏幕下方左右边缘向内滑动返回')}
          icon="swipe"
          position="LAST"
          checked={persisted.feedback.edgeSwipeBack}
          onChange={(v) =>
            updatePersisted((p) => ({ ...p, feedback: { ...p.feedback, edgeSwipeBack: v } }))
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('feedback.quick_phrases', undefined, '快捷文本')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('feedback.page_keys', undefined, '快捷文本翻页键')}
          summary={t('feedback.page_keys.hint', undefined, '上下翻页，左右切换分组')}
          icon="unfold_more"
          position="FIRST"
          checked={Boolean(persisted.feedback.quickPageKeys)}
          onChange={setQuickPageKeys}
        />
        <SettingItem title={t('feedback.media_collapse', undefined, '展示媒体时快捷栏')} icon="view_agenda" position="LAST">
          <SegmentedChoice<'KEEP' | 'PEEK' | 'COLLAPSE'>
            value={persisted.feedback.mediaQuickTextCollapse}
            onChange={(m) =>
              updatePersisted((p) => ({ ...p, feedback: { ...p.feedback, mediaQuickTextCollapse: m } }))
            }
            options={[
              { value: 'KEEP', label: t('feedback.media_collapse.keep', undefined, '不折叠') },
              { value: 'PEEK', label: t('feedback.media_collapse.single_row', undefined, '单行') },
              { value: 'COLLAPSE', label: t('feedback.media_collapse.collapse', undefined, '折叠') },
            ]}
          />
        </SettingItem>
      </SettingsGroup>
    </PageScaffold>
  );
};

const GESTURE_SHAPES: {
  id: GestureShapeId;
  labelKey: string;
  label: string;
  /** Normalized [0..1] polyline vertices from native `SubtitleGestures.kt` */
  vertices: readonly [number, number][];
}[] = [
  {
    id: 'm_shape',
    labelKey: 'quick_actions.gesture.m_shape',
    label: 'M 形',
    vertices: [
      [0, 1],
      [0, 0],
      [0.5, 0.6],
      [1, 0],
      [1, 1],
    ],
  },
  {
    id: 'w_shape',
    labelKey: 'quick_actions.gesture.w_shape',
    label: 'W 形',
    vertices: [
      [0, 0],
      [0, 1],
      [0.5, 0.25],
      [1, 1],
      [1, 0],
    ],
  },
  {
    id: 'z_shape',
    labelKey: 'quick_actions.gesture.z_shape',
    label: 'Z 形',
    vertices: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
  },
  {
    id: 'lightning',
    labelKey: 'quick_actions.gesture.lightning',
    label: '闪电',
    vertices: [
      [1, 0],
      [0.2, 0.45],
      [0.8, 0.45],
      [0, 1],
    ],
  },
];

/**
 * Exact 1:1 port of native Android `GesturePreview` in `QuickActionsSettings.kt`:
 * 24×24dp canvas, 3dp inset, 1.5dp rounded primary stroke, and a 2dp start-point dot.
 */
const GesturePreviewIcon: React.FC<{ vertices: readonly [number, number][] }> = ({ vertices }) => {
  const inset = 3;
  const span = 24 - inset * 2;
  const mapped = vertices.map(([x, y]) => [inset + x * span, inset + y * span] as const);
  const pointsAttr = mapped.map(([x, y]) => `${x},${y}`).join(' ');
  const [startX, startY] = mapped[0];

  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="gesture-preview-icon"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <polyline
        points={pointsAttr}
        fill="none"
        stroke="var(--md-sys-color-primary)"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={startX} cy={startY} r={2} fill="var(--md-sys-color-primary)" />
    </svg>
  );
};

/**
 * Custom self-drawn Quick Text Selector Dialog matching native KIGTTS 1.0.2
 * `QuickTextSelectorDialog.kt` + `QuickTextSelectorContent.kt`.
 */
const QuickTextSelectorDialog: React.FC<{
  open: boolean;
  title: string;
  categories: CategoryItem[];
  phrases: QuickPhrase[];
  selectedId: string;
  ink: boolean;
  onSelect: (phraseId: string) => void;
  onClose: () => void;
}> = ({ open, title, categories, phrases, selectedId, ink, onSelect, onClose }) => {
  const { t } = useI18n();
  const groups = useMemo(() => {
    const names = Array.from(
      new Set([...categories.map((c) => c.name), ...phrases.map((p) => p.category)]),
    ).filter(Boolean);
    return names.length > 0 ? names : [''];
  }, [categories, phrases]);

  const iconMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      map.set(c.name, nativeIconToSymbol(c.icon));
    }
    return map;
  }, [categories]);

  const [draftId, setDraftId] = useState(selectedId);
  const [activeGroup, setActiveGroup] = useState(groups[0] || '');
  const swipeRef = useRef<{ startX: number; startY: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraftId(selectedId);
    const matched = phrases.find((p) => p.id === selectedId);
    setActiveGroup(matched?.category || groups[0] || '');
  }, [open, selectedId, phrases, groups]);

  const visibleItems = useMemo(
    () => phrases.filter((p) => (activeGroup ? p.category === activeGroup : true)),
    [phrases, activeGroup],
  );

  const stepGroup = (delta: number) => {
    const idx = groups.indexOf(activeGroup);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < groups.length) {
      setActiveGroup(groups[nextIdx]);
    }
  };

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={onClose}
      actions={
        <>
          {selectedId && (
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              style={{ marginRight: 'auto', color: 'var(--md-sys-color-error)' }}
              onClick={() => {
                onSelect('');
                onClose();
              }}
            >
              {t('quick_actions.unbind', undefined, '取消绑定')}
            </button>
          )}
          <button type="button" className="m3e-btn m3e-btn-text" onClick={onClose}>
            {t('action.cancel', undefined, '取消')}
          </button>
          <button
            type="button"
            className="m3e-btn m3e-btn-filled"
            disabled={!draftId}
            onClick={() => {
              onSelect(draftId);
              onClose();
            }}
          >
            {t('action.select', undefined, '选择')}
          </button>
        </>
      }
    >
      <div
        data-testid="quick-text-selector-dialog"
        style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 260, maxHeight: '56dvh' }}
      >
        {/* Horizontal elastic category tabs */}
        {groups.some(Boolean) && (
          <div
            data-testid="selector-tabs"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              overflowX: 'auto',
              scrollbarWidth: 'none',
              paddingBottom: 2,
              flexShrink: 0,
            }}
          >
            {groups.map((group, idx) => {
              const active = group === activeGroup;
              const isFirst = idx === 0;
              const isLast = idx === groups.length - 1;
              return (
                <button
                  key={group}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveGroup(group)}
                  className={`cat-tab-btn ${active ? 'is-active' : ''}`}
                  style={{
                    borderRadius: active
                      ? '999px'
                      : `${isFirst ? 14 : 6}px ${isLast ? 14 : 6}px ${isLast ? 14 : 6}px ${isFirst ? 14 : 6}px`,
                    flexShrink: 0,
                  }}
                >
                  <SymbolIcon name={iconMap.get(group) || 'folder'} size={15} />
                  <span>{group}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 2-Column selectable phrase card grid (supports horizontal swipe between groups) */}
        <div
          data-testid="selector-grid"
          onTouchStart={(e) => {
            if (e.touches.length !== 1) return;
            swipeRef.current = { startX: e.touches[0].clientX, startY: e.touches[0].clientY };
          }}
          onTouchEnd={(e) => {
            const st = swipeRef.current;
            swipeRef.current = null;
            if (!st || e.changedTouches.length === 0) return;
            const dx = e.changedTouches[0].clientX - st.startX;
            const dy = e.changedTouches[0].clientY - st.startY;
            if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              stepGroup(dx < 0 ? 1 : -1);
            }
          }}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            paddingRight: 2,
          }}
        >
          {visibleItems.length === 0 ? (
            <div
              style={{
                height: 180,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                color: 'var(--md-sys-color-on-surface-variant)',
                fontSize: 13.5,
              }}
            >
              <SymbolIcon name="text_fields" size={28} />
              <span>
                {activeGroup
                  ? t('quick.group_empty', undefined, '此分组暂无快捷文本')
                  : t('quick.empty', undefined, '还没有快捷文本')}
              </span>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 6,
                paddingBottom: 4,
              }}
            >
              {visibleItems.map((ph) => {
                const selected = draftId === ph.id;
                const customBg = !ink && ph.colorMode === 'CUSTOM' ? ph.color : undefined;
                const customFg = customBg
                  ? hexLuminance(customBg) > 0.42
                    ? '#1A1C1C'
                    : '#FFFFFF'
                  : undefined;
                const titleTrim = ph.title.trim();
                const textTrim = ph.text.trim();
                const showTwo = titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;
                return (
                  <button
                    key={ph.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`selector-phrase-${ph.id}`}
                    onClick={() => setDraftId(ph.id)}
                    style={{
                      position: 'relative',
                      minHeight: 78,
                      padding: '10px 30px 10px 12px',
                      borderRadius: 'var(--kigtts-corner-small)',
                      background: customBg || 'var(--md-sys-color-surface-container-low)',
                      color: customFg || 'var(--md-sys-color-on-surface)',
                      border: selected
                        ? '2px solid var(--md-sys-color-primary)'
                        : ink
                          ? '1.5px solid var(--md-sys-color-on-surface)'
                          : '1.5px solid transparent',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      alignItems: 'flex-start',
                      textAlign: 'left',
                      gap: 3,
                      overflow: 'hidden',
                      transition: 'border-color 140ms ease, transform 120ms ease',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 'var(--kigtts-weight-semibold)',
                        lineHeight: 1.28,
                        width: '100%',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: '-webkit-box',
                        WebkitLineClamp: showTwo ? 1 : 2,
                        WebkitBoxOrient: 'vertical',
                        wordBreak: 'break-word',
                      }}
                    >
                      {titleTrim || textTrim || t('quick.empty_card', undefined, '空卡片')}
                    </div>
                    {showTwo && (
                      <div
                        style={{
                          fontSize: 12,
                          opacity: 0.72,
                          lineHeight: 1.25,
                          width: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {textTrim}
                      </div>
                    )}
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: selected
                          ? 'none'
                          : '1.5px solid color-mix(in srgb, currentColor 42%, transparent)',
                        background: selected ? 'var(--md-sys-color-primary)' : 'transparent',
                        color: selected ? 'var(--md-sys-color-on-primary)' : 'currentColor',
                      }}
                    >
                      {selected && <SymbolIcon name="check" size={14} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
};

export const QuickActionsScreen: React.FC = () => {
  const { persisted, updatePersisted, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const qa = persisted.quickActions;
  const [pickingGesture, setPickingGesture] = useState<GestureShapeId | null>(null);

  const activeGestureMeta = GESTURE_SHAPES.find((g) => g.id === pickingGesture) ?? null;

  return (
    <PageScaffold title={t('settings.category.quick_actions', undefined, '快捷操作')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup title={t('quick_actions.subtitle_gestures', undefined, '字幕手势')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('quick_actions.gesture_enable', undefined, '启用字幕手势')}
          icon="gesture"
          position={qa.gesturesEnabled ? 'FIRST' : 'SINGLE'}
          checked={qa.gesturesEnabled}
          onChange={(v) =>
            updatePersisted((p) => ({ ...p, quickActions: { ...p.quickActions, gesturesEnabled: v } }))
          }
        />
        {qa.gesturesEnabled &&
          GESTURE_SHAPES.map((g, idx) => {
            const boundId = qa.gestureBindings[g.id] || '';
            const boundPhrase = persisted.phrases.find((ph) => ph.id === boundId);
            const summary = boundPhrase
              ? `[${boundPhrase.category}] ${boundPhrase.title || boundPhrase.text.slice(0, 18)}`
              : t('quick_actions.unbound', undefined, '未绑定（点击选择快捷文本）');
            return (
              <SettingItem
                key={g.id}
                title={t(g.labelKey, undefined, g.label)}
                summary={summary}
                leading={<GesturePreviewIcon vertices={g.vertices} />}
                position={idx === GESTURE_SHAPES.length - 1 ? 'LAST' : 'MIDDLE'}
                onClick={() => setPickingGesture(g.id)}
                trailing={<SymbolIcon name="chevron_right" size={20} />}
              />
            );
          })}
      </SettingsGroup>

      <SettingsGroup title={t('quick_actions.keyboard_group', undefined, '快捷键')} hasBackdrop={hasBackdrop}>
        <SettingItem title={t('quick_actions.key_shutter', undefined, '相机快门')} summary="Space" icon="keyboard" position="FIRST" />
        <SettingItem title={t('quick_actions.key_escape', undefined, '退出全屏 / 编辑')} summary="Esc" icon="keyboard_return" position="LAST" />
      </SettingsGroup>

      <QuickTextSelectorDialog
        open={pickingGesture !== null}
        title={
          activeGestureMeta
            ? t(
                'quick_actions.choose_for_gesture',
                { gesture: t(activeGestureMeta.labelKey, undefined, activeGestureMeta.label) },
                `为「${activeGestureMeta.label}」选择快捷文本`,
              )
            : t('quick_actions.gesture_choose', undefined, '选择快捷文本')
        }
        categories={persisted.categories}
        phrases={persisted.phrases}
        selectedId={pickingGesture ? qa.gestureBindings[pickingGesture] || '' : ''}
        ink={persisted.theme.inkScreen}
        onSelect={(phraseId) => {
          if (!pickingGesture) return;
          updatePersisted((p) => ({
            ...p,
            quickActions: {
              ...p.quickActions,
              gestureBindings: { ...p.quickActions.gestureBindings, [pickingGesture]: phraseId },
            },
          }));
        }}
        onClose={() => setPickingGesture(null)}
      />
    </PageScaffold>
  );
};

export const CameraSettingsScreen: React.FC = () => {
  const { persisted, updatePersisted, navigate, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const cam = persisted.camera;
  const isIos = isIosDevice();

  return (
    <PageScaffold title={t('camera.settings', undefined, '相机设置')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup title={t('camera.entry_and_save', undefined, '相机入口与保存')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('camera.prefer_system', undefined, '优先使用系统相机')}
          summary={
            isIos
              ? t(
                  'camera.prefer_system_hint_ios',
                  undefined,
                  '点主页相机键唤起系统拍摄（下方绑定快捷指令可直跳独立「相机」App）；长按打开 KIGTTS 相机',
                )
              : t(
                  'camera.prefer_system_hint',
                  undefined,
                  '点主页相机键唤起系统拍摄（受浏览器沙盒限制无法直跳独立相机 App）；长按打开 KIGTTS 相机',
                )
          }
          icon="photo_camera"
          position="FIRST"
          checked={cam.preferSystemCamera}
          onChange={(v) =>
            updatePersisted((p) => ({
              ...p,
              camera: { ...p.camera, preferSystemCamera: v, cameraChoicePrompted: true },
            }))
          }
        />
        {isIos && (
          <SettingItem
            title={t('camera.ios_shortcut_title', undefined, 'iOS 快捷指令直跳系统相机 App')}
            summary={t(
              'camera.ios_shortcut_summary',
              undefined,
              '苹果网页无法直接跳相机 App。在「快捷指令」建 1 步指令「打开 App → 相机」（如命名「打开相机」）并填在此处，即可真正直跳独立相机 App',
            )}
            icon="shortcut"
            position="MIDDLE"
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="text"
                className="m3e-input"
                style={{ flex: 1, minWidth: 0 }}
                placeholder={t('camera.ios_shortcut_placeholder', undefined, '例：打开相机（留空则唤起原生拍摄界面）')}
                value={cam.iosCameraShortcutName ?? ''}
                onChange={(e) =>
                  updatePersisted((p) => ({
                    ...p,
                    camera: { ...p.camera, iosCameraShortcutName: e.target.value },
                  }))
                }
              />
              {cam.iosCameraShortcutName?.trim() && (
                <button
                  type="button"
                  className="m3e-btn m3e-btn-tonal"
                  style={{ minHeight: 38, padding: '0 14px', fontSize: 13, flexShrink: 0 }}
                  onClick={() => {
                    window.location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(
                      (cam.iosCameraShortcutName ?? '').trim(),
                    )}`;
                  }}
                >
                  {t('camera.ios_shortcut_test', undefined, '测试跳转')}
                </button>
              )}
            </div>
          </SettingItem>
        )}
        <ToggleSetting
          title={t('camera.auto_save_title', undefined, '拍照自动保存到本地')}
          summary={
            isIos
              ? t(
                  'camera.auto_save_hint_ios',
                  undefined,
                  'iOS 端默认关闭，避免拍照频繁弹出下载确认；开启后在 KIGTTS 相机拍照会自动下载保存到本地',
                )
              : t('camera.auto_save_hint', undefined, '在 KIGTTS 相机拍照后自动下载保存一份到设备本地')
          }
          icon="download"
          position="LAST"
          checked={cam.autoSaveToDevice}
          onChange={(v) =>
            updatePersisted((p) => ({
              ...p,
              camera: {
                ...p.camera,
                autoSaveToDevice: v,
                autoSaveToDeviceCustomized: true,
              },
            }))
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('nav.camera', undefined, '拍摄')} hasBackdrop={hasBackdrop}>
        <ToggleSetting
          title={t('camera.shutter_sound', undefined, '快门声音')}
          icon="volume_up"
          position="FIRST"
          checked={cam.shutterSound}
          onChange={(v) => updatePersisted((p) => ({ ...p, camera: { ...p.camera, shutterSound: v } }))}
        />
        <ToggleSetting
          title={t('camera.grid', undefined, '辅助线')}
          icon="grid_on"
          position="MIDDLE"
          checked={cam.showGrid}
          onChange={(v) => updatePersisted((p) => ({ ...p, camera: { ...p.camera, showGrid: v } }))}
        />
        <ToggleSetting
          title={t('camera.mirror_front', undefined, '前置镜像')}
          icon="flip"
          position="LAST"
          checked={cam.mirrorFront}
          onChange={(v) => updatePersisted((p) => ({ ...p, camera: { ...p.camera, mirrorFront: v } }))}
        />
      </SettingsGroup>

      <SettingsGroup title={t('camera.defaults_group', undefined, '默认拍摄参数')} hasBackdrop={hasBackdrop}>
        <SettingItem title={t('camera.default_aspect', undefined, '默认画幅')} icon="aspect_ratio" position="FIRST">
          <SegmentedChoice<CameraAspect>
            value={cam.aspect}
            onChange={(a) => updatePersisted((p) => ({ ...p, camera: { ...p.camera, aspect: a } }))}
            options={[
              { value: '3:4', label: '3:4' },
              { value: '4:3', label: '4:3' },
              { value: '1:1', label: '1:1' },
              { value: '16:9', label: '16:9' },
              { value: 'FULL', label: t('camera.aspect.full', undefined, '全屏') },
            ]}
          />
        </SettingItem>
        <SettingItem title={t('camera.default_filter', undefined, '默认滤镜')} icon="auto_fix_high" position="MIDDLE">
          <select
            className="m3e-select"
            value={cam.defaultFilter === 'CUSTOM' && cam.customLutId ? `CUSTOM:${cam.customLutId}` : cam.defaultFilter}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.startsWith('CUSTOM:')) {
                const lutId = raw.slice('CUSTOM:'.length);
                updatePersisted((p) => ({
                  ...p,
                  camera: { ...p.camera, defaultFilter: 'CUSTOM', customLutId: lutId },
                }));
              } else {
                updatePersisted((p) => ({
                  ...p,
                  camera: { ...p.camera, defaultFilter: raw as PhotoFilterId, customLutId: null },
                }));
              }
            }}
          >
            {PHOTO_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>{t(f.i18nKey, undefined, f.fallbackName)}</option>
            ))}
            {persisted.customLuts.map((lut) => (
              <option key={lut.id} value={`CUSTOM:${lut.id}`}>{`LUT · ${lut.title}`}</option>
            ))}
          </select>
        </SettingItem>
        <SettingItem
          title={t('camera.default_watermark', undefined, '默认边框水印')}
          summary={watermarkStyleLabel(cam.watermark, t)}
          icon="filter_frames"
          position="LAST"
          onClick={() => navigate({ name: 'settings-camera-watermark' })}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
      </SettingsGroup>
    </PageScaffold>
  );
};

export const CameraWatermarkSettingsScreen: React.FC = () => {
  const { persisted, updatePersisted, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;

  return (
    <PageScaffold title={t('camera.frame_watermark', undefined, '边框水印')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup title={t('camera.watermark_pick_group', undefined, '选择边框与水印样式')} hasBackdrop={hasBackdrop}>
        <div className="setting-item pos-single">
          <WatermarkPickerContent
            layout="grid"
            value={persisted.camera.watermark}
            onChange={(w) =>
              updatePersisted((p) => ({ ...p, camera: { ...p.camera, watermark: w } }))
            }
          />
        </div>
      </SettingsGroup>
    </PageScaffold>
  );
};

export const BackupRestoreScreen: React.FC = () => {
  const { persisted, updatePersisted, exportFullBackup, importFullBackup, navigateBack, backgroundUrl, showToast } = useApp();
  const { t } = useI18n();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;

  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const presetGroups = useMemo(() => buildLocalizedPresets(t), [t]);
  const [pickedIds, setPickedIds] = useState<string[]>(['general', 'photo']);

  // Native .kigcards export selection state
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [exportSelectedCats, setExportSelectedCats] = useState<string[]>([]);
  const [exportBusy, setExportBusy] = useState(false);

  // Native .kigcards import preview state (`QuickTextBackup.kt`)
  const [pendingArchive, setPendingArchive] = useState<InspectedQuickCardsArchive | null>(null);
  const [importSelectedGroupIds, setImportSelectedGroupIds] = useState<string[]>([]);
  const [importBusy, setImportBusy] = useState(false);

  const openExportPicker = () => {
    setExportSelectedCats(persisted.categories.map((c) => c.name));
    setExportPickerOpen(true);
  };

  const handleConfirmExportKigcards = async () => {
    if (exportSelectedCats.length === 0 || exportBusy) return;
    setExportBusy(true);
    try {
      const zipBytes = await exportQuickCardsZip(
        persisted.categories,
        persisted.phrases,
        exportSelectedCats,
      );
      const blob = new Blob([zipBytes.slice().buffer as ArrayBuffer], {
        type: 'application/vnd.kigtts.quick-cards+zip',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = t('backup.quick_filename', undefined, 'KIGTTS-快捷文本.kigcard');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setExportPickerOpen(false);
      showToast(t('backup.quick_exported', undefined, '快捷文本已导出'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('backup.export_failed', undefined, '导出失败'));
    } finally {
      setExportBusy(false);
    }
  };

  const handlePickQuickCardsOrBackup = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isZipBytes(bytes) || /\.(kigcards|kigcard|zip)$/i.test(file.name)) {
        const inspected = inspectQuickCardsZipBytes(bytes);
        setPendingArchive(inspected);
        setImportSelectedGroupIds(inspected.bundle.groups.map((g) => g.id));
      } else {
        await importFullBackup(file);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('backup.parse_failed', undefined, '无法解析所选文件'));
    }
  };

  const handleConfirmImportKigcards = async () => {
    if (!pendingArchive || importSelectedGroupIds.length === 0 || importBusy) return;
    setImportBusy(true);
    try {
      const { addedCategories, addedPhrases, importedMediaCount } =
        await materializeQuickCardsImport(
          pendingArchive,
          new Set(importSelectedGroupIds),
          persisted.categories,
        );
      updatePersisted((prev) => ({
        ...prev,
        categories: [...prev.categories, ...addedCategories],
        phrases: [...prev.phrases, ...addedPhrases],
        selectedCategory: prev.selectedCategory || addedCategories[0]?.name || '',
      }));
      setPendingArchive(null);
      showToast(
        importedMediaCount > 0
          ? t(
              'backup.import_summary_media',
              { groups: addedCategories.length, cards: addedPhrases.length, media: importedMediaCount },
              `已导入 ${addedCategories.length} 个分组、${addedPhrases.length} 张卡片及 ${importedMediaCount} 个附件`,
            )
          : t(
              'backup.import_summary',
              { groups: addedCategories.length, cards: addedPhrases.length },
              `已导入 ${addedCategories.length} 个分组、${addedPhrases.length} 张卡片`,
            ),
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('backup.import_quick_failed', undefined, '导入快捷文本失败'));
    } finally {
      setImportBusy(false);
    }
  };

  const applySelectedPresets = () => {
    const { categories, phrases } = materializePresetSelection(pickedIds, t, persisted.categories);
    updatePersisted((prev) => ({
      ...prev,
      categories: [...prev.categories, ...categories],
      phrases: [...prev.phrases, ...phrases],
      selectedCategory: prev.selectedCategory || categories[0]?.name || '',
    }));
    setPresetPickerOpen(false);
    showToast(
      t(
        'backup.presets_appended',
        { groups: categories.length, cards: phrases.length },
        `已追加 ${categories.length} 个分组、${phrases.length} 张预设卡片`,
      ),
    );
  };

  return (
    <PageScaffold title={t('settings.category.backup_restore', undefined, '备份与还原')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <SettingsGroup
        title={t('settings.category.backup_restore', undefined, '备份与还原')}
        subtitle={t('backup.quick_resources', undefined, '所选分组的媒体附件会一并备份和还原；导入前可预览')}
        hasBackdrop={hasBackdrop}
      >
        <SettingItem
          title={t('backup.restore_data', undefined, '恢复备份数据')}
          summary={t('backup.web_restore_hint', undefined, '自动识别网页版配置与快捷文本归档')}
          icon="file_download"
          position="FIRST"
          trailing={
            <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 34, padding: '0 14px', fontSize: 13, cursor: 'pointer' }}>
              <span>{t('backup.choose_file', undefined, '选择文件')}</span>
              <input
                type="file"
                accept=".kigcards,.kigcard,.json,.zip,application/json,application/zip,application/octet-stream"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) handlePickQuickCardsOrBackup(f);
                }}
              />
            </label>
          }
        />
        <SettingItem
          title={t('backup.web_config_title', undefined, '备份软件配置（网页版）')}
          summary={t('backup.web_config_hint', undefined, '导出外观、字体、字幕、名片等数据（暂时与客户端版本不互通）')}
          icon="settings_backup_restore"
          position="MIDDLE"
          onClick={exportFullBackup}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
        <SettingItem
          title={t('backup.quick_export', undefined, '导出快捷文本')}
          summary={t('backup.quick_export_hint', undefined, '选择要备份的分组')}
          icon="file_upload"
          position="MIDDLE"
          onClick={openExportPicker}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
        <SettingItem
          title={t('backup.restore_presets', undefined, '恢复预设快捷文本')}
          summary={t('backup.restore_presets_hint', undefined, '追加选中的分组，同名分组会自动加编号')}
          icon="settings_backup_restore"
          position="LAST"
          onClick={() => setPresetPickerOpen(true)}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
      </SettingsGroup>

      {/* Export .kigcard group selector */}
      <ModalDialog
        open={exportPickerOpen}
        title={t('backup.pick_export', undefined, '选择要导出的分组')}
        onClose={() => setExportPickerOpen(false)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setExportPickerOpen(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              disabled={exportSelectedCats.length === 0 || exportBusy}
              onClick={handleConfirmExportKigcards}
            >
              {exportBusy
                ? t('backup.exporting', undefined, '导出中…')
                : `${t('backup.export', undefined, '导出')} (${exportSelectedCats.length})`}
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {persisted.categories.map((cat) => {
            const on = exportSelectedCats.includes(cat.name);
            const count = persisted.phrases.filter((p) => p.category === cat.name).length;
            return (
              <div
                key={cat.name}
                role="button"
                tabIndex={0}
                onClick={() =>
                  setExportSelectedCats((prev) =>
                    on ? prev.filter((x) => x !== cat.name) : [...prev, cat.name],
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setExportSelectedCats((prev) =>
                      on ? prev.filter((x) => x !== cat.name) : [...prev, cat.name],
                    );
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 14,
                  background: 'var(--md-sys-color-surface-container-low)',
                  cursor: 'pointer',
                }}
              >
                <M3Checkbox
                  checked={on}
                  ariaLabel={cat.name}
                  onChange={(next) =>
                    setExportSelectedCats((prev) =>
                      next ? [...prev, cat.name] : prev.filter((x) => x !== cat.name),
                    )
                  }
                />
                <SymbolIcon name={cat.icon} size={20} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>{cat.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t('backup.card_count', { count }, `${count} 张卡片`)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ModalDialog>

      {/* Import .kigcards group preview & selector */}
      <ModalDialog
        open={pendingArchive !== null}
        title={t('backup.pick_import_title', undefined, '选择要导入的快捷文本分组')}
        onClose={() => !importBusy && setPendingArchive(null)}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-text"
              disabled={importBusy}
              onClick={() => setPendingArchive(null)}
            >
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              disabled={importSelectedGroupIds.length === 0 || importBusy}
              onClick={handleConfirmImportKigcards}
            >
              {importBusy
                ? t('backup.importing', undefined, '导入中…')
                : t('backup.import_selected', { count: importSelectedGroupIds.length }, `导入所选 (${importSelectedGroupIds.length})`)}
            </button>
          </>
        }
      >
        {pendingArchive && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 4 }}>
              {(pendingArchive.bundle.media?.length ?? 0) > 0
                ? t(
                    'backup.detected_summary_media',
                    {
                      groups: pendingArchive.bundle.groups.length,
                      cards: pendingArchive.bundle.entries.length,
                      media: pendingArchive.bundle.media!.length,
                    },
                    `共识别到 ${pendingArchive.bundle.groups.length} 个分组、${pendingArchive.bundle.entries.length} 张卡片、${pendingArchive.bundle.media!.length} 个附件。同名分组将自动添加序号后缀。`,
                  )
                : t(
                    'backup.detected_summary',
                    {
                      groups: pendingArchive.bundle.groups.length,
                      cards: pendingArchive.bundle.entries.length,
                    },
                    `共识别到 ${pendingArchive.bundle.groups.length} 个分组、${pendingArchive.bundle.entries.length} 张卡片。同名分组将自动添加序号后缀。`,
                  )}
            </div>
            {pendingArchive.bundle.groups.map((g) => {
              const on = importSelectedGroupIds.includes(g.id);
              const count = pendingArchive.groupCounts[g.id] ?? 0;
              return (
                <div
                  key={g.id}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setImportSelectedGroupIds((prev) =>
                      on ? prev.filter((x) => x !== g.id) : [...prev, g.id],
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setImportSelectedGroupIds((prev) =>
                        on ? prev.filter((x) => x !== g.id) : [...prev, g.id],
                      );
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'var(--md-sys-color-surface-container-low)',
                    cursor: 'pointer',
                  }}
                >
                  <M3Checkbox
                    checked={on}
                    ariaLabel={g.name}
                    onChange={(next) =>
                      setImportSelectedGroupIds((prev) =>
                        next ? [...prev, g.id] : prev.filter((x) => x !== g.id),
                      )
                    }
                  />
                  <SymbolIcon name={nativeIconToSymbol(g.icon)} size={20} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>{g.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {t('backup.card_count', { count }, `${count} 张卡片`)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={presetPickerOpen}
        title={t('backup.restore_presets_title', undefined, '恢复官方快捷文本预设')}
        onClose={() => setPresetPickerOpen(false)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setPresetPickerOpen(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              disabled={pickedIds.length === 0}
              onClick={applySelectedPresets}
            >
              {t('backup.append_selected', { count: pickedIds.length }, `追加所选 (${pickedIds.length})`)}
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {presetGroups.map((g) => {
            const on = pickedIds.includes(g.id);
            return (
              <div
                key={g.id}
                role="button"
                tabIndex={0}
                onClick={() =>
                  setPickedIds((prev) =>
                    on ? prev.filter((x) => x !== g.id) : [...prev, g.id],
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPickedIds((prev) =>
                      on ? prev.filter((x) => x !== g.id) : [...prev, g.id],
                    );
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 14,
                  background: 'var(--md-sys-color-surface-container-low)',
                  cursor: 'pointer',
                }}
              >
                <M3Checkbox
                  checked={on}
                  ariaLabel={g.name}
                  onChange={(next) =>
                    setPickedIds((prev) =>
                      next ? [...prev, g.id] : prev.filter((x) => x !== g.id),
                    )
                  }
                />
                <SymbolIcon name={g.icon} size={20} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>{g.name} ({g.phrases.length})</div>
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {g.phrases.slice(0, 3).map((p) => p.title).join(' · ')}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ModalDialog>
    </PageScaffold>
  );
};

export const AboutScreen: React.FC = () => {
  const { persisted, updatePersisted, navigateBack, backgroundUrl } = useApp();
  const { t } = useI18n();
  const pageActive = usePageActive();
  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;
  const [doc, setDoc] = useState<{ title: string; content: string } | null>(null);

  const openDoc = async (title: string, path: string) => {
    try {
      const res = await fetch(path);
      setDoc({ title, content: await res.text() });
    } catch {
      setDoc({ title, content: t('about.read_failed', undefined, '暂时无法读取内容') });
    }
  };

  return (
    <PageScaffold title={t('settings.category.about', undefined, '关于')} onBack={navigateBack} hasBackdrop={hasBackdrop}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '8px 0 4px' }}>
        <div style={{ height: 112, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <LogoHorizontal height={56} />
        </div>
        <div style={{ fontSize: 14.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t('about.tagline', undefined, '娃娃们的随身对白框')}
        </div>
        <div style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-bold)', color: 'var(--md-sys-color-primary)' }}>
          1.0.0 Web Edition
        </div>
      </div>

      <SettingsGroup title={t('about.legal', undefined, '法律与许可')} hasBackdrop={hasBackdrop}>
        <SettingItem
          title={t('settings.category.user_agreement', undefined, '用户协议')}
          icon="description"
          position="FIRST"
          onClick={() => openDoc(t('settings.category.user_agreement', undefined, '用户协议'), './assets/legal/user_agreement.md')}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
        <SettingItem
          title={t('settings.category.privacy_policy', undefined, '隐私政策')}
          icon="privacy_tip"
          position="MIDDLE"
          onClick={() => openDoc(t('settings.category.privacy_policy', undefined, '隐私政策'), './assets/legal/privacy_policy.md')}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
        <SettingItem
          title={t('about.licenses', undefined, '开源许可')}
          icon="article"
          position="LAST"
          onClick={() => openDoc(t('about.license_mit', undefined, '开源许可 (MIT)'), './assets/legal/app-license.txt')}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
      </SettingsGroup>

      <SettingsGroup title={t('about.help_feedback', undefined, '帮助与反馈')} hasBackdrop={hasBackdrop}>
        <SettingItem
          title={t('about.website', undefined, '官方网站')}
          summary="kigtts.lhtstudio.com"
          icon="language"
          position="FIRST"
          onClick={() => window.open('https://kigtts.lhtstudio.com', '_blank', 'noopener')}
          trailing={<SymbolIcon name="open_in_new" size={20} />}
        />
        <SettingItem
          title={t('about.project_home', undefined, '项目主页')}
          summary="github.com/KIGTTS/KIGTTS-WebApp"
          icon="code"
          position="MIDDLE"
          onClick={() => window.open('https://github.com/KIGTTS/KIGTTS-WebApp', '_blank', 'noopener')}
          trailing={<SymbolIcon name="open_in_new" size={20} />}
        />
        <SettingItem
          title={t('about.replay_onboarding', undefined, '重新查看引导')}
          icon="replay"
          position="LAST"
          onClick={() => {
            updatePersisted((p) => ({ ...p, onboardingDone: false }));
          }}
          trailing={<SymbolIcon name="chevron_right" size={20} />}
        />
      </SettingsGroup>

      {/* Interactive Mascot Footer matching AboutMascot.kt + OnboardingWelcomeArt.kt */}
      <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 6px' }}>
        <WelcomeMascot
          maxWidth={420}
          inkScreen={persisted.theme.inkScreen}
          reducedMotion={persisted.subtitleAppearance.reducedMotion}
          active={pageActive}
          testId="about-mascot"
        />
      </div>

      <ModalDialog
        open={doc !== null}
        title={doc?.title}
        onClose={() => setDoc(null)}
        maxWidth={580}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setDoc(null)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13.5, margin: 0, lineHeight: 1.65 }}>
          {doc?.content}
        </pre>
      </ModalDialog>
    </PageScaffold>
  );
};
