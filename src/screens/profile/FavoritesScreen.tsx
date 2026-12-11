import React, { useMemo, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { ContactLink, PersonalProfile } from '../../types/app';
import { importAnyProfileFile } from '../../storage/profileCodec';
import { ModalDialog, PageScaffold } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { ContactDetailDialog, PersonalCardHero, ProfileTileBoardView } from './PersonalCardScreen';

const SOURCE_LABELS: Record<'mhtml' | 'png-kigt' | 'graycode' | 'json', string> = {
  mhtml: '离线名片',
  'png-kigt': '长图源数据',
  graycode: '长图还原码',
  json: 'JSON',
};

export const FavoritesScreen: React.FC = () => {
  const { persisted, updatePersisted, navigate, navigateBack, showToast } = useApp();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [addDialog, setAddDialog] = useState(false);
  const [nick, setNick] = useState('');
  const [bio, setBio] = useState('');
  const [qq, setQq] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return persisted.favorites;
    return persisted.favorites.filter(
      (f) =>
        f.nickname.toLowerCase().includes(q) ||
        f.bio.toLowerCase().includes(q) ||
        f.tags.some((tg) => tg.toLowerCase().includes(q)) ||
        f.contacts.some((c) => c.value.toLowerCase().includes(q) || c.label.toLowerCase().includes(q)),
    );
  }, [persisted.favorites, query]);

  const handleImportProfile = async (file: File) => {
    try {
      const { profile, sourceKind } = await importAnyProfileFile(file);
      const card: PersonalProfile = {
        ...profile,
        id: profile.id || `fav_${Date.now()}`,
      };
      updatePersisted((p) => ({
        ...p,
        favorites: [card, ...p.favorites.filter((x) => x.id !== card.id)],
      }));
      showToast(`已解析并收藏「${card.nickname || '未命名名片'}」（${SOURCE_LABELS[sourceKind]}）`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法解析名片文件');
    }
  };

  return (
    <PageScaffold
      title={t('nav.favorites', undefined, '扩列收藏夹')}
      onBack={navigateBack}
      actions={
        <>
          <label
            className="plain-icon-btn"
            title="导入同好名片 (.png / .jpg / .mhtml / .json)"
            style={{ cursor: 'pointer' }}
          >
            <SymbolIcon name="upload_file" size={22} />
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.mhtml,.mht,.json,image/*,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) handleImportProfile(f);
              }}
            />
          </label>
          <button
            type="button"
            className="plain-icon-btn"
            title="手动添加同好名片"
            onClick={() => setAddDialog(true)}
          >
            <SymbolIcon name="person_add" size={22} />
          </button>
        </>
      }
    >
      <input
        className="m3e-input"
        placeholder="搜索昵称、标签或联系方式…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {filtered.length === 0 ? (
        <div
          style={{
            padding: 36,
            borderRadius: 'var(--kigtts-corner)',
            background: 'var(--md-sys-color-surface-container)',
            textAlign: 'center',
            color: 'var(--md-sys-color-on-surface-variant)',
          }}
        >
          {query
            ? '没有找到匹配的名片'
            : t('profile.empty.hint', undefined, '打开 KIGTTS 导出的离线网页或长图，即可把名片添加到这里')}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
          {filtered.map((fav) => (
            <PersonalCardHero
              key={fav.id}
              profile={fav}
              onOpen={() => navigate({ name: 'favorite-detail', id: fav.id })}
            />
          ))}
        </div>
      )}

      <ModalDialog
        open={addDialog}
        title="添加同好名片"
        onClose={() => setAddDialog(false)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setAddDialog(false)}>
              取消
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={() => {
                if (!nick.trim()) return;
                const card: PersonalProfile = {
                  id: `fav_${Date.now()}`,
                  nickname: nick.trim(),
                  bio: bio.trim(),
                  avatarId: null,
                  avatarFrame: 'circle',
                  backgroundId: null,
                  backgroundColor: '#245E63',
                  useSolidBackground: false,
                  tags: [],
                  contacts: qq.trim() ? [{ id: 'c1', label: 'QQ', value: qq.trim() }] : [],
                  tiles: [],
                  updatedAt: Date.now(),
                };
                updatePersisted((p) => ({ ...p, favorites: [card, ...p.favorites] }));
                setNick('');
                setBio('');
                setQq('');
                setAddDialog(false);
                showToast('已添加到扩列收藏夹');
              }}
            >
              保存
            </button>
          </>
        }
      >
        <input className="m3e-input" placeholder="同好昵称 / CN" value={nick} onChange={(e) => setNick(e.target.value)} />
        <input className="m3e-input" placeholder="简介 / 认识场次" value={bio} onChange={(e) => setBio(e.target.value)} />
        <input className="m3e-input" placeholder="QQ / 社交账号（可选）" value={qq} onChange={(e) => setQq(e.target.value)} />
      </ModalDialog>
    </PageScaffold>
  );
};

export const FavoriteDetailScreen: React.FC<{ id: string }> = ({ id }) => {
  const { persisted, updatePersisted, navigateBack, showToast } = useApp();
  const { t } = useI18n();
  const [contact, setContact] = useState<ContactLink | null>(null);
  const fav = persisted.favorites.find((f) => f.id === id);

  if (!fav) {
    return (
      <PageScaffold title={t('nav.card_details', undefined, '名片详情')} onBack={navigateBack}>
        <div>未找到该名片</div>
      </PageScaffold>
    );
  }

  return (
    <PageScaffold
      title={fav.nickname || t('nav.card_details', undefined, '名片详情')}
      onBack={navigateBack}
      large={false}
      actions={
        <button
          type="button"
          className="plain-icon-btn"
          style={{ color: 'var(--md-sys-color-error)' }}
          title="从收藏夹移除"
          onClick={() => {
            updatePersisted((p) => ({ ...p, favorites: p.favorites.filter((x) => x.id !== fav.id) }));
            showToast('已移除名片');
            navigateBack();
          }}
        >
          <SymbolIcon name="delete_outline" size={22} />
        </button>
      }
    >
      <PersonalCardHero profile={fav} onSelectContact={setContact} />
      {fav.tags.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {fav.tags.map((tg) => (
            <span
              key={tg}
              style={{
                padding: '6px 13px',
                borderRadius: 999,
                background: 'var(--md-sys-color-secondary-container)',
                color: 'var(--md-sys-color-on-secondary-container)',
                fontSize: 13,
              }}
            >
              {tg}
            </span>
          ))}
        </div>
      )}
      <ProfileTileBoardView profile={fav} onSelectContact={setContact} />
      <ContactDetailDialog contact={contact} onClose={() => setContact(null)} />
    </PageScaffold>
  );
};
