import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp, saveMediaBlob } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { CardColorMode, CategoryItem, QuickCardType, QuickPhrase } from '../../types/app';
import { CATEGORY_ICON_CHOICES, PHRASE_CUSTOM_COLORS } from '../../data/presets';
import { hexLuminance } from '../../theme/colorEngine';
import {
  ColorPickerModal,
  ModalDialog,
  PageScaffold,
  SegmentedChoice,
  SettingItem,
  SettingsGroup,
  ToggleSetting,
} from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { useReorder } from '../../components/useReorder';
import { quickPhraseColumns } from './panelGeometry';

function editableTileCorners(
  idx: number,
  total: number,
  cols: number,
  outerPx = 20,
  innerPx = 5,
): string {
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  const hasStart = col > 0;
  const hasEnd = col < cols - 1 && idx < total - 1;
  const hasAbove = row > 0;
  const hasBelow = idx + cols < total;
  const tl = hasStart || hasAbove ? innerPx : outerPx;
  const tr = hasEnd || hasAbove ? innerPx : outerPx;
  const br = hasEnd || hasBelow ? innerPx : outerPx;
  const bl = hasStart || hasBelow ? innerPx : outerPx;
  return `${tl}px ${tr}px ${br}px ${bl}px`;
}

function editorTabCorners(
  idx: number,
  total: number,
  selected: boolean,
  hasTrailingAdd: boolean,
): string {
  if (selected) return '16px';
  const hasStart = idx > 0;
  const hasEnd = idx < total - 1 || hasTrailingAdd;
  const left = hasStart ? 5 : 16;
  const right = hasEnd ? 5 : 16;
  return `${left}px ${right}px ${right}px ${left}px`;
}

const PHRASE_TYPE_OPTIONS: { type: QuickCardType; labelKey: string; label: string; icon: string }[] = [
  { type: 'TEXT', labelKey: 'quick.type_none', label: '无', icon: 'block' },
  { type: 'AUDIO', labelKey: 'media.kind_audio', label: '音频', icon: 'audio_file' },
  { type: 'MEDIA', labelKey: 'experiments.media', label: '媒体', icon: 'perm_media' },
  { type: 'PAGE', labelKey: 'media.kind_web', label: '网页', icon: 'language' },
];

export const QuickTextEditor: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { persisted, updatePersisted, showToast, haptic } = useApp();
  const { t } = useI18n();

  const paneRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(380);
  const [catDialog, setCatDialog] = useState<{ mode: 'add' | 'edit'; originalName?: string } | null>(null);
  const [catNameDraft, setCatNameDraft] = useState('');
  const [catIconDraft, setCatIconDraft] = useState('chat');

  const [phraseDraft, setPhraseDraft] = useState<QuickPhrase | null>(null);
  const [isNewPhrase, setIsNewPhrase] = useState(false);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [deletingPhrase, setDeletingPhrase] = useState<QuickPhrase | null>(null);

  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setPaneWidth(entry.contentRect.width);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const ink = persisted.theme.inkScreen;
  const cornerOuter =
    persisted.theme.cornerLevel === 'SMALL' ? 8 : persisted.theme.cornerLevel === 'MEDIUM' ? 14 : 20;
  const cornerInner = Math.max(4, Math.min(cornerOuter, Math.round(cornerOuter * 0.25)));

  const activeCat =
    persisted.selectedCategory || persisted.categories[0]?.name || '';
  const activeCatObj =
    persisted.categories.find((c) => c.name === activeCat) ?? persisted.categories[0];

  const catPhrases = useMemo(
    () => persisted.phrases.filter((p) => p.category === activeCat),
    [persisted.phrases, activeCat],
  );

  const columns = quickPhraseColumns(paneWidth, 2);

  const selectCategory = (name: string) => {
    updatePersisted((prev) => ({ ...prev, selectedCategory: name }));
  };

  const openAddCategory = () => {
    setCatNameDraft('');
    setCatIconDraft('chat');
    setCatDialog({ mode: 'add' });
  };

  const openEditCategory = (cat: CategoryItem) => {
    setCatNameDraft(cat.name);
    setCatIconDraft(cat.icon || 'chat');
    setCatDialog({ mode: 'edit', originalName: cat.name });
  };

  const catNameTrimmed = catNameDraft.trim();
  const catDuplicate =
    catNameTrimmed.length > 0 &&
    persisted.categories.some(
      (c) => c.name === catNameTrimmed && c.name !== catDialog?.originalName,
    );

  const saveCategory = () => {
    if (!catNameTrimmed || catDuplicate) return;
    if (catDialog?.mode === 'add') {
      updatePersisted((prev) => ({
        ...prev,
        categories: [...prev.categories, { name: catNameTrimmed, icon: catIconDraft }],
        selectedCategory: catNameTrimmed,
      }));
    } else if (catDialog?.mode === 'edit' && catDialog.originalName) {
      const oldName = catDialog.originalName;
      updatePersisted((prev) => ({
        ...prev,
        categories: prev.categories.map((c) =>
          c.name === oldName ? { name: catNameTrimmed, icon: catIconDraft } : c,
        ),
        phrases: prev.phrases.map((p) =>
          p.category === oldName ? { ...p, category: catNameTrimmed } : p,
        ),
        selectedCategory: prev.selectedCategory === oldName ? catNameTrimmed : prev.selectedCategory,
      }));
    }
    setCatDialog(null);
  };

  const deleteCategory = (name: string) => {
    if (persisted.categories.length <= 1) {
      showToast(t('quick.keep_one_group', undefined, '请至少保留一个分组'));
      return;
    }
    const nextCats = persisted.categories.filter((c) => c.name !== name);
    updatePersisted((prev) => ({
      ...prev,
      categories: nextCats,
      phrases: prev.phrases.filter((p) => p.category !== name),
      selectedCategory: nextCats[0]?.name || '',
    }));
    setCatDialog(null);
  };

  const reorderPhrase = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    updatePersisted((prev) => {
      const fromIdx = prev.phrases.findIndex((p) => p.id === fromId);
      const toIdx = prev.phrases.findIndex((p) => p.id === toId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const next = [...prev.phrases];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, phrases: next };
    });
    haptic(8);
  };

  const reorderCategory = (fromName: string, toName: string) => {
    if (fromName === toName) return;
    updatePersisted((prev) => {
      const fromIdx = prev.categories.findIndex((c) => c.name === fromName);
      const toIdx = prev.categories.findIndex((c) => c.name === toName);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const next = [...prev.categories];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, categories: next };
    });
    haptic(8);
  };

  // Native-grade lifted card overlay + FLIP neighbor gliding + 180ms smooth drop landing
  const phraseKeys = useMemo(() => catPhrases.map((p) => p.id), [catPhrases]);
  const phraseReorder = useReorder({
    keys: phraseKeys,
    onMove: reorderPhrase,
    scrollContainerRef: paneRef,
    inkScreen: ink,
    onStep: () => haptic(8),
  });

  const catKeys = useMemo(() => persisted.categories.map((c) => c.name), [persisted.categories]);
  const catReorder = useReorder({
    keys: catKeys,
    onMove: reorderCategory,
    horizontalOnly: true,
    scrollContainerRef: tabsRef,
    inkScreen: ink,
    onStep: () => haptic(8),
  });

  const openAddPhrase = () => {
    setIsNewPhrase(true);
    setGroupMenuOpen(false);
    setPhraseDraft({
      id: `phrase_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      category: activeCat || persisted.categories[0]?.name || t('quick_presets.general.name', undefined, '常用'),
      title: '',
      text: '',
      type: 'TEXT',
      mediaId: null,
      webUrl: '',
      webHtml: '',
      colorMode: 'DEFAULT',
      color: '#038387',
      autoPlay: true,
    });
  };

  const openEditPhrase = (p: QuickPhrase) => {
    setIsNewPhrase(false);
    setGroupMenuOpen(false);
    setPhraseDraft({ ...p });
  };

  const phraseValid = Boolean(
    phraseDraft &&
      (phraseDraft.type === 'TEXT'
        ? phraseDraft.text.trim().length > 0
        : phraseDraft.type === 'PAGE'
        ? Boolean(phraseDraft.webUrl?.trim() || phraseDraft.webHtml?.trim() || phraseDraft.text.trim())
        : Boolean(phraseDraft.mediaId || phraseDraft.text.trim())),
  );

  const savePhrase = () => {
    if (!phraseDraft || !phraseValid) return;
    const normalized: QuickPhrase = {
      ...phraseDraft,
      title: phraseDraft.title.trim(),
      text: phraseDraft.text.trim() || phraseDraft.title.trim() || t('quick.untitled_card', undefined, '未命名卡片'),
    };
    updatePersisted((prev) => ({
      ...prev,
      phrases: isNewPhrase
        ? [...prev.phrases, normalized]
        : prev.phrases.map((p) => (p.id === normalized.id ? normalized : p)),
      selectedCategory: normalized.category,
    }));
    setPhraseDraft(null);
    showToast(
      isNewPhrase
        ? t('quick.added', undefined, '已添加快捷文本')
        : t('quick.saved', undefined, '已保存修改'),
    );
  };

  const handleUploadMedia = async (file: File, kind: 'MEDIA' | 'AUDIO') => {
    if (!phraseDraft) return;
    const isVideo = file.type.startsWith('video/');
    const mediaKind = kind === 'AUDIO' ? 'AUDIO' : isVideo ? 'VIDEO' : 'IMAGE';
    const rec = await saveMediaBlob(file, mediaKind, file.name);
    setPhraseDraft((prev) =>
      prev
        ? {
            ...prev,
            mediaId: rec.id,
            title: prev.title || file.name.replace(/\.[^.]+$/, ''),
          }
        : null,
    );
    showToast(t('quick.file_imported', { name: file.name }, `已导入：${file.name}`));
  };

  // Exact 1.0.2 PhraseEditorScreen.kt + PhraseDetailsForm.kt (full PageScaffold, double-layer SettingsGroups!)
  if (phraseDraft) {
    return (
      <PageScaffold
        title={isNewPhrase ? t('nav.add_phrase', undefined, '添加快捷文本') : t('nav.edit_phrase', undefined, '编辑条目')}
        onBack={() => setPhraseDraft(null)}
        large={false}
        actions={
          <button
            type="button"
            className="plain-icon-btn"
            disabled={!phraseValid}
            aria-label={t('action.save', undefined, '保存')}
            title={t('action.save', undefined, '保存')}
            onClick={savePhrase}
          >
            <SymbolIcon name="check" size={24} />
          </button>
        }
      >
        {/* Group 1: 字幕与标题 (PhraseDetailsForm.kt:44) */}
        <SettingsGroup title={t('quick.section_text', undefined, '字幕与标题')}>
          <SettingItem title={t('editor.content', undefined, '文本内容')} position="FIRST">
            <textarea
              autoFocus={isNewPhrase}
              className="m3e-textarea"
              rows={3}
              placeholder={t('quick.content_placeholder', undefined, '点击卡片后显示与朗读的文本内容')}
              value={phraseDraft.text}
              onChange={(e) => setPhraseDraft({ ...phraseDraft, text: e.target.value })}
            />
          </SettingItem>

          <SettingItem title={t('quick.short_title', undefined, '简短标题（可选）')} position="MIDDLE">
            <input
              className="m3e-input"
              placeholder={t('quick.title_placeholder', undefined, '留空则直接显示正文')}
              value={phraseDraft.title}
              onChange={(e) =>
                setPhraseDraft({ ...phraseDraft, title: e.target.value.replace(/\n/g, ' ') })
              }
            />
          </SettingItem>

          <SettingItem
            title={t('quick.group', undefined, '分组')}
            summary={phraseDraft.category}
            icon="folder"
            position="LAST"
            onClick={() => setGroupMenuOpen((v) => !v)}
            trailing={<SymbolIcon name="chevron_right" size={20} />}
          >
            {groupMenuOpen && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 2 }}>
                {persisted.categories.map((c) => {
                  const selected = c.name === phraseDraft.category;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      className={`cat-tab-btn ${selected ? 'is-active' : ''}`}
                      style={{ borderRadius: 16 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPhraseDraft({ ...phraseDraft, category: c.name });
                        setGroupMenuOpen(false);
                      }}
                    >
                      <SymbolIcon name={c.icon || 'chat'} size={16} variant="symbol" filled={selected} />
                      <span>{c.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </SettingItem>
        </SettingsGroup>

        {/* Group 2: 卡片外观 (PhraseAppearanceSettings.kt) */}
        {!ink && (
          <SettingsGroup title={t('quick.section_appearance', undefined, '卡片外观')}>
            <SettingItem
              title={t('quick.card_color', undefined, '卡片颜色')}
              position={phraseDraft.colorMode === 'CUSTOM' ? 'FIRST' : 'SINGLE'}
            >
              <SegmentedChoice<CardColorMode>
                ariaLabel={t('quick.card_color', undefined, '卡片颜色')}
                value={phraseDraft.colorMode}
                onChange={(m) => {
                  setPhraseDraft({ ...phraseDraft, colorMode: m });
                  if (m === 'CUSTOM') setColorPickerOpen(true);
                }}
                options={[
                  { value: 'DEFAULT', label: t('appearance.contrast_choice.default', undefined, '默认') },
                  { value: 'CUSTOM', label: t('appearance.source.custom', undefined, '自定义') },
                ]}
              />
            </SettingItem>

            {phraseDraft.colorMode === 'CUSTOM' && (
              <SettingItem
                title={t('quick.choose_color', undefined, '选择颜色')}
                summary={phraseDraft.color}
                position="LAST"
                onClick={() => setColorPickerOpen(true)}
                trailing={
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 8,
                      background: phraseDraft.color,
                      border: '2px solid var(--md-sys-color-outline-variant)',
                    }}
                  />
                }
              />
            )}
          </SettingsGroup>
        )}

        {/* Group 3: 附加内容 + PhraseTypeTabs.kt */}
        <SettingsGroup title={t('quick.section_attachment', undefined, '附加内容')}>
          <SettingItem
            title=""
            position={phraseDraft.type === 'TEXT' ? 'SINGLE' : 'FIRST'}
          >
            <div className="phrase-type-tabs" role="tablist">
              {PHRASE_TYPE_OPTIONS.map((opt) => {
                const active = phraseDraft.type === opt.type;
                return (
                  <button
                    key={opt.type}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`phrase-type-tab ${active ? 'is-active' : ''}`}
                    onClick={() => setPhraseDraft({ ...phraseDraft, type: opt.type })}
                  >
                    <SymbolIcon name={opt.icon} size={22} />
                    <span>{t(opt.labelKey, undefined, opt.label)}</span>
                  </button>
                );
              })}
            </div>
          </SettingItem>

          {phraseDraft.type === 'AUDIO' && (
            <>
              <SettingItem
                title={t('quick.audio_file', undefined, '音频文件')}
                summary={
                  phraseDraft.mediaId
                    ? t('quick.audio_selected', undefined, '已选择音频文件')
                    : t('quick.audio_hint', undefined, '选择本地音频 / 语音包音效')
                }
                icon="audio_file"
                position="MIDDLE"
                trailing={
                  <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 36, padding: '0 14px', fontSize: 13, cursor: 'pointer' }}>
                    <span>
                      {phraseDraft.mediaId
                        ? t('quick.replace', undefined, '更换')
                        : t('action.select', undefined, '选择')}
                    </span>
                    <input
                      type="file"
                      accept="audio/*"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadMedia(f, 'AUDIO');
                      }}
                    />
                  </label>
                }
              />
              <ToggleSetting
                title={t('quick.autoplay_hint', undefined, '打开卡片时自动播放')}
                icon="play_circle"
                position="LAST"
                checked={phraseDraft.autoPlay}
                onChange={(v) => setPhraseDraft({ ...phraseDraft, autoPlay: v })}
              />
            </>
          )}

          {phraseDraft.type === 'MEDIA' && (
            <SettingItem
              title={t('quick.media_title', undefined, '图片 / GIF / 视频')}
              summary={
                phraseDraft.mediaId
                  ? t('quick.media_selected', undefined, '已选择媒体文件')
                  : t('quick.media_hint', undefined, '点击卡片后在大字幕区全幅显示')
              }
              icon="perm_media"
              position="LAST"
              trailing={
                <label className="m3e-btn m3e-btn-tonal" style={{ minHeight: 36, padding: '0 14px', fontSize: 13, cursor: 'pointer' }}>
                  <span>
                    {phraseDraft.mediaId
                      ? t('quick.replace', undefined, '更换')
                      : t('action.select', undefined, '选择')}
                  </span>
                  <input
                    type="file"
                    accept="image/*,video/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadMedia(f, 'MEDIA');
                    }}
                  />
                </label>
              }
            />
          )}

          {phraseDraft.type === 'PAGE' && (
            <SettingItem title={t('quick.web_title', undefined, '网页链接或内嵌 HTML')} icon="language" position="LAST">
              <input
                className="m3e-input"
                placeholder={t('quick.web_url_placeholder', undefined, 'HTTPS 网址（可选，留空则渲染下方 HTML）')}
                value={phraseDraft.webUrl || ''}
                onChange={(e) => setPhraseDraft({ ...phraseDraft, webUrl: e.target.value })}
              />
              <textarea
                className="m3e-textarea"
                rows={4}
                placeholder={t('quick.web_html_placeholder', undefined, '自定义内嵌 HTML 代码（例如动画灯牌、互动表情页）')}
                value={phraseDraft.webHtml || ''}
                onChange={(e) => setPhraseDraft({ ...phraseDraft, webHtml: e.target.value })}
              />
            </SettingItem>
          )}
        </SettingsGroup>

        <ColorPickerModal
          open={colorPickerOpen}
          title={t('quick.card_color', undefined, '卡片颜色')}
          value={phraseDraft.color}
          swatches={PHRASE_CUSTOM_COLORS}
          onConfirm={(hex) => {
            setPhraseDraft({ ...phraseDraft, colorMode: 'CUSTOM', color: hex });
            setColorPickerOpen(false);
          }}
          onClose={() => setColorPickerOpen(false)}
        />
      </PageScaffold>
    );
  }

  // Exact 1.0.2 QuickTextEditor.kt: full-bleed surfaceContainer card with 48px chrome,
  // 2-col connected EditablePhraseGrid, and bottom editing CategoryTabs!
  return (
    <div className="quick-editor-shell">
      <div className="quick-editor-surface">
        {/* Top 48px Chrome Bar (QuickTextEditor.kt:50-66) */}
        <div className="quick-editor-topbar">
          <button
            type="button"
            className="dock-circle-btn"
            style={{ width: 32, height: 32 }}
            aria-label={t('quick.edit_done', undefined, '完成编辑')}
            title={t('quick.edit_done', undefined, '完成编辑')}
            onClick={onClose}
          >
            <SymbolIcon name="check" size={18} />
          </button>

          <div style={{ flex: 1, minWidth: 0, padding: '0 4px', display: 'flex', alignItems: 'center' }}>
            <button
              type="button"
              className="quick-editor-group-btn"
              title={t('quick.edit_group', undefined, '编辑分组')}
              onClick={() => activeCatObj && openEditCategory(activeCatObj)}
            >
              <SymbolIcon
                name={activeCatObj?.icon || 'chat'}
                size={20}
                variant="symbol"
              />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {activeCat}
              </span>
              <SymbolIcon name="edit" size={16} />
            </button>
          </div>

          <button
            type="button"
            className="dock-circle-btn"
            style={{ width: 32, height: 32 }}
            aria-label={t('quick.add_phrase', undefined, '添加快捷文本')}
            title={t('quick.add_phrase', undefined, '添加快捷文本')}
            onClick={openAddPhrase}
          >
            <SymbolIcon name="add" size={20} />
          </button>
        </div>

        {/* Editable 2..6 Column Connected Card Grid (EditablePhraseGrid.kt + EditablePhraseCard.kt + PhraseDragOverlay.kt) */}
        <div ref={paneRef} className="quick-editor-grid-scroll">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: 4,
            }}
          >
            {catPhrases.map((phrase, idx) => {
              const customBg = !ink && phrase.colorMode === 'CUSTOM' ? phrase.color : undefined;
              const customFg = customBg
                ? hexLuminance(customBg) > 0.42
                  ? '#1A1C1C'
                  : '#FFFFFF'
                : undefined;
              const titleTrim = phrase.title.trim();
              const textTrim = phrase.text.trim();
              const showTwoLines =
                titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;
              const hiddenSlot = phraseReorder.isHiddenSlot(phrase.id);

              return (
                <div
                  key={phrase.id}
                  ref={phraseReorder.registerItem(phrase.id)}
                  role="button"
                  tabIndex={0}
                  onPointerDown={(e) => phraseReorder.startLongPressDrag(phrase.id, e, 320)}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => {
                    if (phraseReorder.shouldSuppressClick()) return;
                    openEditPhrase(phrase);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openEditPhrase(phrase);
                    }
                  }}
                  className="editable-phrase-card"
                  style={{
                    borderRadius: editableTileCorners(
                      idx,
                      catPhrases.length,
                      columns,
                      cornerOuter,
                      cornerInner,
                    ),
                    background: customBg,
                    color: customFg,
                    visibility: hiddenSlot ? 'hidden' : 'visible',
                    pointerEvents: hiddenSlot ? 'none' : undefined,
                  }}
                >
                  <span
                    className="editable-phrase-grip"
                    title={t('accessibility.drag_reorder', undefined, '拖动排序')}
                    onPointerDown={(e) => phraseReorder.startHandleDrag(phrase.id, e)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <SymbolIcon name="drag_indicator" size={20} />
                  </span>

                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      gap: 3,
                    }}
                  >
                    <div
                      className="phrase-tile-title"
                      style={{ WebkitLineClamp: showTwoLines ? 1 : 2 }}
                    >
                      {titleTrim || textTrim}
                    </div>
                    {showTwoLines && <div className="phrase-tile-sub">{textTrim}</div>}
                  </div>

                  <button
                    type="button"
                    className="editable-phrase-delete"
                    aria-label={t('action.delete', undefined, '删除')}
                    title={t('action.delete', undefined, '删除')}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeletingPhrase(phrase);
                    }}
                  >
                    <SymbolIcon name="close" size={16} />
                  </button>
                </div>
              );
            })}

            {/* Trailing inline "+ 添加快捷文本" button (EditablePhraseGrid.kt:79-85) */}
            <button
              type="button"
              className="editable-add-tile"
              onClick={openAddPhrase}
            >
              <SymbolIcon name="add" size={18} />
              <span>{t('nav.add_phrase', undefined, '添加快捷文本')}</span>
            </button>
          </div>
        </div>

        {/* Bottom Category Tabs Bar in Editing Mode (CategoryTabs.kt:92-106) */}
        <div ref={tabsRef} className="cat-tabs-bar" data-no-home-swipe="true">
          {persisted.categories.map((cat, idx) => {
            const selected = cat.name === activeCat;
            const hiddenTab = catReorder.isHiddenSlot(cat.name);
            return (
              <button
                key={cat.name}
                ref={catReorder.registerItem(cat.name)}
                type="button"
                className={`cat-tab-btn ${selected ? 'is-active' : ''}`}
                style={{
                  borderRadius: editorTabCorners(idx, persisted.categories.length, selected, true),
                  visibility: hiddenTab ? 'hidden' : 'visible',
                  pointerEvents: hiddenTab ? 'none' : undefined,
                }}
                onPointerDown={(e) => catReorder.startLongPressDrag(cat.name, e, 280)}
                onContextMenu={(e) => e.preventDefault()}
                onClick={() => {
                  if (catReorder.shouldSuppressClick()) return;
                  if (selected) openEditCategory(cat);
                  else selectCategory(cat.name);
                }}
              >
                <SymbolIcon name={cat.icon || 'chat'} size={16} variant="symbol" filled={selected} />
                <span>{cat.name}</span>
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', touchAction: 'none' }}
                  onPointerDown={
                    selected ? undefined : (e) => catReorder.startHandleDrag(cat.name, e)
                  }
                >
                  <SymbolIcon
                    name={selected ? 'edit' : 'drag_indicator'}
                    size={15}
                    style={{ opacity: selected ? 0.9 : 0.65 }}
                  />
                </span>
              </button>
            );
          })}

          <button
            type="button"
            className="cat-tab-btn"
            style={{
              borderRadius: persisted.categories.length > 0 ? '5px 16px 16px 5px' : '16px',
            }}
            onClick={openAddCategory}
          >
            <SymbolIcon name="add" size={16} />
            <span>{t('quick.add_group', undefined, '添加分组')}</span>
          </button>
        </div>
      </div>

      {/* Floating Lifted Phrase Card Overlay (PhraseDragOverlay.kt, portaled to body for exact 0px drop parity) */}
      {phraseReorder.overlay &&
        (() => {
          const ov = phraseReorder.overlay;
          const idx = catPhrases.findIndex((p) => p.id === ov.key);
          const phrase = catPhrases[idx];
          if (!phrase) return null;
          const customBg = !ink && phrase.colorMode === 'CUSTOM' ? phrase.color : undefined;
          const customFg = customBg
            ? hexLuminance(customBg) > 0.42
              ? '#1A1C1C'
              : '#FFFFFF'
            : undefined;
          const titleTrim = phrase.title.trim();
          const textTrim = phrase.text.trim();
          const showTwoLines =
            titleTrim.length > 0 && textTrim.length > 0 && titleTrim !== textTrim;
          const scale = !ink && !ov.settling ? 1.02 : 1;
          return createPortal(
            <div
              className={`reorder-floating-overlay ${ov.settling ? 'is-settling' : ''}`}
              style={{
                width: ov.width,
                height: ov.height,
                transform: `translate3d(${ov.x}px, ${ov.y}px, 0) scale(${scale})`,
              }}
            >
              <div
                className="editable-phrase-card"
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: editableTileCorners(
                    Math.max(0, idx),
                    catPhrases.length,
                    columns,
                    cornerOuter,
                    cornerInner,
                  ),
                  background: customBg,
                  color: customFg,
                }}
              >
                <span className="editable-phrase-grip">
                  <SymbolIcon name="drag_indicator" size={20} />
                </span>
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: 3,
                  }}
                >
                  <div
                    className="phrase-tile-title"
                    style={{ WebkitLineClamp: showTwoLines ? 1 : 2 }}
                  >
                    {titleTrim || textTrim}
                  </div>
                  {showTwoLines && <div className="phrase-tile-sub">{textTrim}</div>}
                </div>
                <span className="editable-phrase-delete">
                  <SymbolIcon name="close" size={16} />
                </span>
              </div>
            </div>,
            document.body,
          );
        })()}

      {/* Floating Lifted Category Tab Overlay (portaled to body for exact 0px drop parity) */}
      {catReorder.overlay &&
        (() => {
          const ov = catReorder.overlay;
          const idx = persisted.categories.findIndex((c) => c.name === ov.key);
          const cat = persisted.categories[idx];
          if (!cat) return null;
          const selected = cat.name === activeCat;
          return createPortal(
            <div
              className={`reorder-floating-overlay ${ov.settling ? 'is-settling' : ''}`}
              style={{
                width: ov.width,
                height: ov.height,
                transform: `translate3d(${ov.x}px, ${ov.y}px, 0) scale(${!ink && !ov.settling ? 1.04 : 1})`,
              }}
            >
              <div
                className={`cat-tab-btn ${selected ? 'is-active' : ''}`}
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: ov.settling
                    ? editorTabCorners(Math.max(0, idx), persisted.categories.length, selected, true)
                    : 16,
                  background: selected
                    ? 'var(--md-sys-color-primary-container)'
                    : 'var(--md-sys-color-surface-container-lowest)',
                  borderColor: 'transparent',
                }}
              >
                <SymbolIcon name={cat.icon || 'chat'} size={16} variant="symbol" filled={selected} />
                <span>{cat.name}</span>
                <SymbolIcon name={selected ? 'edit' : 'drag_indicator'} size={15} />
              </div>
            </div>,
            document.body,
          );
        })()}

      {/* Confirm Delete Phrase Dialog (QuickTextEditor.kt:86-92) */}
      <ModalDialog
        open={deletingPhrase !== null}
        title={t('quick.delete_entry', undefined, '删除条目')}
        onClose={() => setDeletingPhrase(null)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setDeletingPhrase(null)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={() => {
                if (!deletingPhrase) return;
                const id = deletingPhrase.id;
                updatePersisted((prev) => ({
                  ...prev,
                  phrases: prev.phrases.filter((p) => p.id !== id),
                }));
                setDeletingPhrase(null);
              }}
            >
              {t('action.delete', undefined, '删除')}
            </button>
          </>
        }
      >
        <span>{deletingPhrase?.text || deletingPhrase?.title}</span>
      </ModalDialog>

      {/* Add / Edit Category Dialog (AddCategoryDialog.kt) */}
      <ModalDialog
        open={catDialog !== null}
        title={
          catDialog?.mode === 'add'
            ? t('quick.add_group', undefined, '添加分组')
            : t('quick.edit_group', undefined, '编辑分组')
        }
        onClose={() => setCatDialog(null)}
        actions={
          <>
            {catDialog?.mode === 'edit' && catDialog.originalName && (
              <button
                type="button"
                className="m3e-btn m3e-btn-text"
                style={{ color: 'var(--md-sys-color-error)', marginRight: 'auto' }}
                onClick={() => deleteCategory(catDialog.originalName!)}
              >
                {t('quick.delete_group_action', undefined, '删除分组')}
              </button>
            )}
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setCatDialog(null)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              disabled={!catNameTrimmed || catDuplicate}
              onClick={saveCategory}
            >
              {catDialog?.mode === 'add' ? t('common.add', undefined, '添加') : t('action.save', undefined, '保存')}
            </button>
          </>
        }
      >
        <input
          autoFocus
          className="m3e-input"
          placeholder={t('quick.group_name', undefined, '分组名称')}
          value={catNameDraft}
          onChange={(e) => setCatNameDraft(e.target.value)}
        />
        {catDuplicate && (
          <span style={{ fontSize: 12, color: 'var(--md-sys-color-error)' }}>
            {t('quick.group_duplicate', undefined, '分组名称已存在')}
          </span>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 2 }}>
          <SymbolIcon name={catIconDraft} size={22} variant="symbol" />
          <span style={{ fontSize: 14, fontWeight: 'var(--kigtts-weight-semibold)' }}>{t('quick.group_icon', undefined, '分组图标')}</span>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(46px, 1fr))',
            gap: 6,
            maxHeight: 224,
            overflowY: 'auto',
          }}
        >
          {CATEGORY_ICON_CHOICES.map((ic) => {
            const active = catIconDraft === ic;
            return (
              <button
                key={ic}
                type="button"
                onClick={() => setCatIconDraft(ic)}
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: active
                    ? 'var(--md-sys-color-primary-container)'
                    : 'var(--md-sys-color-surface-container)',
                  color: active
                    ? 'var(--md-sys-color-on-primary-container)'
                    : 'var(--md-sys-color-on-surface-variant)',
                }}
              >
                <SymbolIcon name={ic} size={21} variant="symbol" filled={active} />
              </button>
            );
          })}
        </div>
      </ModalDialog>
    </div>
  );
};
