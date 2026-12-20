import React, { useMemo, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { getDisplayFontName, useI18n } from '../../i18n/i18n';
import type { Destination } from '../../types/app';
import { ModalDialog, PageScaffold, SettingItem, SettingsGroup } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { InstallAppGuideDialog } from '../../components/InstallAppGuide';
import { usePwaInstall } from '../../utils/pwaInstall';
import { getGravityPermissionState, requestGravityPermission } from '../../utils/gravitySensor';
import { PersonalCardHero } from '../profile/PersonalCardScreen';

interface SettingsNavItem {
  id: string;
  title: string;
  summary: string;
  icon: string;
  dest?: Destination;
  action?: () => void;
  keywords: string;
}

export const SettingsHomeScreen: React.FC = () => {
  const { persisted, navigate, navigateBack, backgroundUrl, clearWebData } = useApp();
  const { t } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [clearConfirm, setClearConfirm] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const pwa = usePwaInstall();

  const hasBackdrop = Boolean(backgroundUrl) && persisted.theme.secondaryPageBackground && !persisted.theme.inkScreen;

  const displayFontName = getDisplayFontName(persisted.theme, t);

  const sections: { id: string; title: string; subtitle?: string; items: SettingsNavItem[] }[] = useMemo(
    () => [
      {
        id: 'sharing',
        title: t('settings.section.sharing', undefined, '分享与收藏'),
        items: [
          {
            id: 'favorites',
            title: t('nav.favorites', undefined, '扩列收藏夹'),
            summary:
              persisted.favorites.length > 0
                ? t('settings.favorites_count', { count: persisted.favorites.length }, `${persisted.favorites.length} 张名片`)
                : t('settings.favorites_empty', undefined, '暂无收藏'),
            icon: 'bookmarks',
            dest: { name: 'favorites' },
            keywords: '名片 收藏 扩列 好友 contacts favorites profile card',
          },
          {
            id: 'album',
            title: t('nav.album', undefined, '相册'),
            summary:
              persisted.albumPhotos.length > 0
                ? t('album.item_count', { count: persisted.albumPhotos.length }, `${persisted.albumPhotos.length} 项`)
                : t('settings.album_empty', undefined, '暂无照片'),
            icon: 'photo_library',
            dest: { name: 'album' },
            keywords: '相册 滤镜 照片 水印 album photo',
          },
        ],
      },
      {
        id: 'appearance',
        title: t('settings.section.appearance', undefined, '外观与交互'),
        subtitle: t('settings.section.appearance.summary', undefined, '调整显示效果和操作反馈'),
        items: [
          {
            id: 'appearance',
            title: t('settings.category.appearance', undefined, '外观'),
            summary: t('settings.appearance_summary', undefined, '主题配色、墨水屏、背景图、圆角、字体与语言'),
            icon: 'palette',
            dest: { name: 'settings-appearance' },
            keywords: '主题 颜色 暗黑 深色 墨水屏 圆角 背景 动效 字体 语言 theme ink color language',
          },
          {
            id: 'feedback',
            title: t('settings.category.feedback', undefined, '操作反馈'),
            summary: t('settings.feedback_summary', undefined, '触感振动、翻页键、边缘滑动返回与快捷栏行为'),
            icon: 'vibration',
            dest: { name: 'settings-feedback' },
            keywords: '震动 触感 反馈 翻页 翻页键 快捷文本翻页键 上一页 下一页 分组 边缘 滑动 返回 手势 haptics paging page keys swipe back edge gesture',
          },
          {
            id: 'quick-actions',
            title: t('settings.category.quick_actions', undefined, '快捷操作'),
            summary: t('settings.quick_actions_summary', undefined, '字幕手势触发与网页快捷键'),
            icon: 'bolt',
            dest: { name: 'settings-quick-actions' },
            keywords: '手势 快捷键 触发 gesture shortcut',
          },
        ],
      },
      {
        id: 'audio',
        title: t('settings.section.audio', undefined, '音频'),
        items: [
          {
            id: 'speech',
            title: t('settings.speech', undefined, '语音朗读'),
            summary: t('settings.speech_summary', { rate: persisted.speech.rate.toFixed(1) }, `语速 ${persisted.speech.rate.toFixed(1)}×`),
            icon: 'record_voice_over',
            dest: { name: 'settings-speech' },
            keywords: '朗读 语音 语速 音调 音色 tts voice speech',
          },
          {
            id: 'recognition',
            title: t('listening.notification_channel', undefined, '语音识别'),
            summary: persisted.recognition.lang,
            icon: 'hearing',
            dest: { name: 'settings-recognition' },
            keywords: '聆听 字幕 麦克风 语音识别 asr listen recognition',
          },
        ],
      },
      {
        id: 'content',
        title: t('settings.section.content', undefined, '内容'),
        items: [
          {
            id: 'fonts',
            title: t('nav.fonts', undefined, '字体设置'),
            summary: t(
              'appearance.font_summary',
              { name: displayFontName, weight: persisted.theme.fontWeight },
              `${displayFontName} · 字重 ${persisted.theme.fontWeight}`,
            ),
            icon: 'font_download',
            dest: { name: 'settings-fonts' },
            keywords: '字体 字重 粗体 导入 ttf otf font',
          },
          {
            id: 'camera',
            title: t('settings.category.camera', undefined, '相机设置'),
            summary: t('settings.camera_summary', undefined, '快门音、参考线、默认滤镜与水印'),
            icon: 'photo_camera',
            dest: { name: 'settings-camera' },
            keywords: '相机 快门 水印 镜像 滤镜 camera filter watermark',
          },
          {
            id: 'backup',
            title: t('settings.category.backup_restore', undefined, '备份与还原'),
            summary: t('settings.backup_summary', undefined, '备份、还原与预设分组'),
            icon: 'settings_backup_restore',
            dest: { name: 'settings-backup' },
            keywords: '备份 还原 导出 导入 预设 backup restore',
          },
          {
            id: 'clear-web',
            title: t('web.clear_data', undefined, '清除网页数据'),
            summary: t('settings.clear_cache_summary', undefined, '清除缓存并保留快捷文本'),
            icon: 'delete_sweep',
            action: () => setClearConfirm(true),
            keywords: '清除 缓存 数据 clear cache',
          },
        ],
      },
      {
        id: 'about',
        title: t('settings.section.about', undefined, '关于与反馈'),
        items: [
          {
            id: 'install-pwa',
            title: t('install.title', undefined, '添加到桌面'),
            summary: pwa.isStandalone
              ? t('settings.install_summary_standalone', undefined, '已作为独立桌面应用运行')
              : pwa.canNativePrompt
                ? t('settings.install_summary_native', undefined, '一键添加到桌面，离线全屏使用')
                : t('settings.install_summary_guide', undefined, '查看添加到主屏幕 / 桌面步骤'),
            icon: 'add_to_home_screen',
            action: () => {
              if (!pwa.isStandalone && pwa.canNativePrompt) {
                pwa.promptInstall().then((res) => {
                  if (res !== 'accepted') setInstallGuideOpen(true);
                });
              } else {
                setInstallGuideOpen(true);
              }
            },
            keywords: '安装 桌面 快捷方式 主屏幕 pwa ios safari 离线 install shortcut home screen',
          },
          {
            id: 'about',
            title: t('settings.category.about', undefined, '关于'),
            summary: '1.0.0',
            icon: 'info',
            dest: { name: 'settings-about' },
            keywords: '关于 版本 开源 隐私 协议 引导 about version',
          },
        ],
      },
    ],
    [
      t,
      displayFontName,
      persisted.favorites.length,
      persisted.albumPhotos.length,
      persisted.speech.rate,
      persisted.recognition.lang,
      persisted.theme.fontWeight,
      pwa.isStandalone,
      pwa.canNativePrompt,
    ],
  );

  const flatItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flatItems;
    return flatItems.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.summary.toLowerCase().includes(q) ||
        i.keywords.toLowerCase().includes(q),
    );
  }, [flatItems, query]);

  return (
    <PageScaffold
      title={t('nav.settings', undefined, '设置')}
      onBack={navigateBack}
      hasBackdrop={hasBackdrop}
      actions={
        <button
          type="button"
          className="plain-icon-btn"
          title={t('settings.search', undefined, '搜索设置')}
          onClick={() => setSearchOpen(true)}
        >
          <SymbolIcon name="search" size={24} />
        </button>
      }
    >
      {/* Top Personal Profile Banner (PersonalInformationEntry in PersonalCardsScreen.kt) */}
      {persisted.profile ? (
        <PersonalCardHero
          profile={persisted.profile}
          onOpen={() => navigate({ name: 'personal-card' })}
        />
      ) : (
        <button
          type="button"
          onClick={() => navigate({ name: 'personal-card' })}
          style={{
            width: '100%',
            padding: '18px 20px',
            borderRadius: 'var(--kigtts-corner-xl)',
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            textAlign: 'left',
          }}
        >
          <SymbolIcon name="account_circle" size={40} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16.5, fontWeight: 'var(--kigtts-weight-bold)' }}>{t('nav.profile', undefined, '个人名片')}</div>
            <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2 }}>
              {t('profile.setup_hint', undefined, '设置头像、社媒账号与专属扩列名片')}
            </div>
          </div>
          <SymbolIcon name="chevron_right" size={22} />
        </button>
      )}

      {/* Double-layer M3E Settings Groups */}
      {sections.map((sec) => (
        <SettingsGroup key={sec.id} title={sec.title} subtitle={sec.subtitle} hasBackdrop={hasBackdrop}>
          {sec.items.map((item, idx) => {
            const pos =
              sec.items.length === 1
                ? 'SINGLE'
                : idx === 0
                ? 'FIRST'
                : idx === sec.items.length - 1
                ? 'LAST'
                : 'MIDDLE';
            return (
              <SettingItem
                key={item.id}
                title={item.title}
                summary={item.summary}
                icon={item.icon}
                position={pos}
                onClick={() => {
                  if (item.dest?.name === 'settings-about' && getGravityPermissionState() === 'prompt') {
                    void requestGravityPermission();
                  }
                  if (item.action) item.action();
                  else if (item.dest) navigate(item.dest);
                }}
                trailing={<SymbolIcon name="chevron_right" size={20} style={{ opacity: 0.6 }} />}
              />
            );
          })}
        </SettingsGroup>
      ))}

      {/* Settings Search Modal */}
      <ModalDialog
        open={searchOpen}
        title={t('settings.search', undefined, '搜索设置')}
        onClose={() => setSearchOpen(false)}
        actions={
          <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setSearchOpen(false)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        <input
          autoFocus
          className="m3e-input"
          placeholder={t('settings.search_placeholder', undefined, '输入关键词，例如：墨水屏、字体、语速、备份…')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {searchResults.map((item) => (
            <button
              key={item.id}
              type="button"
              className="popup-menu-item"
              onClick={() => {
                setSearchOpen(false);
                setQuery('');
                if (item.action) item.action();
                else if (item.dest) navigate(item.dest);
              }}
            >
              <SymbolIcon name={item.icon} size={20} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 'var(--kigtts-weight-semibold)', fontSize: 14 }}>{item.title}</div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>{item.summary}</div>
              </div>
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Clear Web Data Confirm */}
      <ModalDialog
        open={clearConfirm}
        title={t('web.data_confirm', undefined, '清除网页数据？')}
        onClose={() => setClearConfirm(false)}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setClearConfirm(false)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={async () => {
                setClearConfirm(false);
                await clearWebData();
              }}
            >
              {t('settings.clear_cache_confirm', undefined, '确认清除')}
            </button>
          </>
        }
      >
        <span>
          {t(
            'settings.clear_cache_body',
            undefined,
            '将清除本地媒体缓存、背景图和临时数据，同时保留你现有的快捷文本与分组。',
          )}
        </span>
      </ModalDialog>
      <InstallAppGuideDialog open={installGuideOpen} onClose={() => setInstallGuideOpen(false)} />
    </PageScaffold>
  );
};
