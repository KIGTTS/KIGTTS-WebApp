import React, { useEffect, useState } from 'react';
import { ModalDialog, SegmentedChoice } from './M3Controls';
import { SymbolIcon } from './BrandMark';
import { usePwaInstall, type InstallPlatform } from '../utils/pwaInstall';
import { useApp } from '../state/AppContext';
import { useI18n, type I18nContextValue } from '../i18n/i18n';

interface StepRow {
  num: string;
  icon: string;
  title: string;
  detail: React.ReactNode;
}

const InlineGuideIcon: React.FC<{ name: string; flipX?: boolean; label: string }> = ({
  name,
  flipX = false,
  label,
}) => (
  <span
    aria-label={label}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      verticalAlign: '-3px',
      padding: '1px 5px',
      margin: '0 2px',
      borderRadius: 6,
      background: 'var(--md-sys-color-surface-container-highest)',
      color: 'var(--md-sys-color-on-surface)',
      lineHeight: 1,
    }}
  >
    <SymbolIcon name={name} size={15} style={flipX ? { transform: 'scaleX(-1)' } : undefined} />
  </span>
);

function buildSteps(tab: InstallPlatform, t: I18nContextValue['t']): StepRow[] {
  if (tab === 'ios') {
    return [
      {
        num: '1',
        icon: 'ios_share',
        title: t('install.ios_step1_title', undefined, '打开 Safari「共享」菜单'),
        detail: (
          <>
            {t('install.ios_step1_prefix', undefined, '新版 Safari（紧凑工具栏）请先轻点地址栏旁的')}
            <InlineGuideIcon
              name="segment"
              flipX
              label={t('install.ios_step1_icon', undefined, '页面菜单图标')}
            />
            {t('install.ios_step1_suffix', undefined, '再选「共享」；经典底部/顶部栏可直接轻点「共享」图标。')}
          </>
        ),
      },
      {
        num: '2',
        icon: 'add_box',
        title: t('install.ios_step2_title', undefined, '选择「添加到主屏幕」'),
        detail: t(
          'install.ios_step2_detail',
          undefined,
          '在共享列表中向上滑动找到该项（未直接显示时可轻点「更多」或底部「编辑操作」）。',
        ),
      },
      {
        num: '3',
        icon: 'check_circle',
        title: t('install.ios_step3_title', undefined, '确认「作为网页 App 打开」并「添加」'),
        detail: t(
          'install.ios_step3_detail',
          undefined,
          '保持开启「作为网页 App 打开」（默认开启），轻点右上角「添加」即可添加到桌面使用。',
        ),
      },
    ];
  }
  if (tab === 'android') {
    return [
      {
        num: '1',
        icon: 'open_in_browser',
        title: t('install.android_step1_title', undefined, '使用 Chrome / Edge 等浏览器打开'),
        detail: t(
          'install.android_step1_detail',
          undefined,
          '若在微信或 QQ 内打开，请先点右上角选择「在浏览器中打开」。',
        ),
      },
      {
        num: '2',
        icon: 'more_vert',
        title: t('install.android_step2_title', undefined, '点击右上角菜单「⋮」'),
        detail: t('install.android_step2_detail', undefined, '选择「添加到主屏幕」或「安装应用」。'),
      },
      {
        num: '3',
        icon: 'add_to_home_screen',
        title: t('install.android_step3_title', undefined, '确认安装'),
        detail: t('install.android_step3_detail', undefined, '桌面快捷方式将以独立全屏应用启动，支持离线访问。'),
      },
    ];
  }
  return [
    {
      num: '1',
      icon: 'download',
      title: 'Chrome / Edge',
      detail: t(
        'install.desktop_step1_detail',
        undefined,
        '点击地址栏右侧的安装图标，或在右上角菜单中选择「将此站点安装为应用」。',
      ),
    },
    {
      num: '2',
      icon: 'ios_share',
      title: 'macOS Safari',
      detail: t(
        'install.desktop_step2_detail',
        undefined,
        '点击顶部菜单栏「文件」→「添加到程序坞」（或点击地址栏「共享」按钮）。',
      ),
    },
    {
      num: '3',
      icon: 'laptop_mac',
      title: t('install.desktop_step3_title', undefined, '独立窗口运行'),
      detail: t('install.desktop_step3_detail', undefined, '安装后可像本地软件一样从桌面或程序坞直接启动。'),
    },
  ];
}

export const InstallAppGuideDialog: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const { showToast } = useApp();
  const { t } = useI18n();
  const pwa = usePwaInstall();
  const [tab, setTab] = useState<InstallPlatform>(pwa.platform);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(pwa.platform);
    }
  }, [open, pwa.platform]);

  const handleNativeInstall = async () => {
    setInstalling(true);
    const outcome = await pwa.promptInstall();
    setInstalling(false);
    if (outcome === 'accepted') {
      showToast(t('install.started', undefined, '已开始添加到桌面'));
      onClose();
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard?.writeText(window.location.href);
      showToast(t('install.url_copied_safari', undefined, '已复制网址，请粘贴到 Safari 打开'));
    } catch {
      showToast(t('install.url_copy_manual', undefined, '请手动复制浏览器地址栏链接'));
    }
  };

  const steps = buildSteps(tab, t);

  return (
    <ModalDialog
      open={open}
      title={t('install.title', undefined, '添加到桌面')}
      onClose={onClose}
      maxWidth={440}
      actions={
        <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
          {t('onboarding.got_it', undefined, '知道了')}
        </button>
      }
    >
      {/* Compact App Identity Preview */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: 12,
          borderRadius: 18,
          background: 'var(--md-sys-color-surface-container-low)',
        }}
      >
        <img
          src="./assets/icons/apple-touch-icon.png"
          alt="KIGTTS"
          style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            flexShrink: 0,
            boxShadow: '0 2px 8px rgba(0,0,0,0.16)',
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15.5, fontWeight: 'var(--kigtts-weight-bold)' }}>KIGTTS</div>
          <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
            {pwa.isStandalone
              ? t('install.subtitle_standalone', undefined, '当前已作为独立桌面应用运行')
              : t('install.subtitle_hint', undefined, '添加到主屏幕后可全屏显示、支持离线打开')}
          </div>
        </div>
        {pwa.isStandalone && (
          <SymbolIcon
            name="check_circle"
            size={22}
            style={{ color: 'var(--md-sys-color-primary)', flexShrink: 0 }}
          />
        )}
      </div>

      {/* Native one-tap install button when Chromium/Edge provides beforeinstallprompt */}
      {pwa.canNativePrompt && !pwa.isStandalone && (
        <button
          type="button"
          className="m3e-btn m3e-btn-filled"
          disabled={installing}
          onClick={handleNativeInstall}
          style={{ width: '100%', minHeight: 44, fontSize: 14.5 }}
        >
          <SymbolIcon name="add_to_home_screen" size={18} />
          <span>
            {installing
              ? t('install.installing', undefined, '正在唤起安装…')
              : t('install.one_tap', undefined, '一键添加到桌面')}
          </span>
        </button>
      )}

      {/* Special hint when opened inside WeChat/QQ or non-Safari iOS browser */}
      {!pwa.isStandalone && (pwa.isInAppBrowser || (tab === 'ios' && pwa.isIosNonSafari)) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 14,
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          <SymbolIcon name="open_in_browser" size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            {tab === 'ios'
              ? t(
                  'install.ios_safari_banner',
                  undefined,
                  '当前并非 Safari 浏览器：请先点击菜单选择「在 Safari 中打开」，再按下方步骤添加到主屏幕。',
                )
              : t(
                  'install.inapp_banner',
                  undefined,
                  '检测到当前处于内置浏览器中，请先点击右上角「···」选择「在系统浏览器中打开」。',
                )}
          </span>
        </div>
      )}

      {/* Platform Switcher */}
      <SegmentedChoice<InstallPlatform>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'ios', label: 'iPhone / iPad' },
          { value: 'android', label: 'Android' },
          { value: 'desktop', label: t('install.tab_desktop', undefined, '电脑桌面') },
        ]}
      />

      {/* Numbered 3-Step Visual Guide */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {steps.map((st) => (
          <div
            key={st.num}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 12,
              padding: '10px 12px',
              borderRadius: 16,
              background: 'var(--md-sys-color-surface-container-low)',
            }}
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 12,
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <SymbolIcon name={st.icon} size={19} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 'var(--kigtts-weight-semibold)' }}>
                {st.num}. {st.title}
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--md-sys-color-on-surface-variant)',
                  marginTop: 2,
                  lineHeight: 1.45,
                }}
              >
                {st.detail}
              </div>
            </div>
          </div>
        ))}
      </div>

      {tab === 'ios' && !pwa.isStandalone && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            onClick={handleCopyUrl}
            style={{ width: '100%', minHeight: 40, fontSize: 13.5 }}
          >
            <SymbolIcon name="content_copy" size={17} />
            <span>{t('install.copy_url_safari', undefined, '复制当前网址（方便在 Safari 打开）')}</span>
          </button>
          <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.5, padding: '0 2px' }}>
            {t(
              'install.ios_note',
              undefined,
              '提示：iOS 限制网页直接一键安装，需通过 Safari「共享 → 添加到主屏幕」完成；桌面版与普通标签页数据独立，建议添加后再配置或用「备份与还原」迁移。',
            )}
          </div>
        </div>
      )}
    </ModalDialog>
  );
};
