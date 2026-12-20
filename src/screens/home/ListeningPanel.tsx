import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import { DetentSlider, ElasticButtonGroup, ModalDialog, ToggleSetting } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';
import { usePinchFontZoom } from '../../utils/usePinchFontZoom';

export const ListeningPanel: React.FC<{
  horizontal: boolean;
  extent: number;
  minExtent: number;
  maxExtent: number;
  onResize: (next: number) => void;
  hasBackdrop: boolean;
  onOpenSettings: () => void;
}> = ({ horizontal, extent, minExtent, maxExtent, onResize, hasBackdrop, onOpenSettings }) => {
  const {
    persisted,
    updatePersisted,
    transcript,
    interimTranscript,
    listening,
    toggleListening,
    clearTranscript,
    setCaptionsVisible,
    stopListening,
    setSubtitleText,
    setActiveMedia,
    showToast,
  } = useApp();
  const { t } = useI18n();
  const [fontBar, setFontBar] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ pos: number; size: number } | null>(null);

  // Two-finger pinch-to-zoom listening caption font size (`ListeningPanel.kt:65`: 14..44px)
  const pinchZoom = usePinchFontZoom<HTMLDivElement>({
    enabled: true,
    value: persisted.recognition.captionTextSize,
    min: 14,
    max: 44,
    decimals: 1,
    onChange: (next) =>
      updatePersisted((p) => ({
        ...p,
        recognition: { ...p.recognition, captionTextSize: next },
      })),
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [transcript, interimTranscript]);

  const cornerRadius = horizontal
    ? 'var(--kigtts-corner-home) var(--kigtts-corner-inner) var(--kigtts-corner-inner) var(--kigtts-corner-home)'
    : 'var(--kigtts-corner-home) var(--kigtts-corner-home) var(--kigtts-corner-inner) var(--kigtts-corner-inner)';

  const lines = transcript ? transcript.split('\n').filter(Boolean) : [];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: horizontal ? 'row' : 'column',
        flexShrink: 0,
        ...(horizontal ? { width: extent, height: '100%' } : { height: extent, width: '100%' }),
      }}
    >
      <div
        className={`listening-panel ${hasBackdrop ? 'has-backdrop' : ''}`}
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          borderRadius: cornerRadius,
        }}
      >
        {/* Scrollable recognized transcript (supports two-finger pinch font zoom) */}
        <div
          ref={(node) => {
            scrollRef.current = node;
            pinchZoom.targetRef.current = node;
          }}
          data-testid="listening-captions-body"
          data-allow-multitouch="true"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            touchAction: 'pan-y',
            padding: '8px 12px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: lines.length === 0 && !interimTranscript ? 'center' : 'flex-end',
            gap: 6,
            fontSize: `${persisted.recognition.captionTextSize}px`,
            lineHeight: 1.38,
          }}
        >
          {lines.length === 0 && !interimTranscript ? (
            <div
              style={{
                color: 'var(--md-sys-color-on-surface-variant)',
                opacity: 0.72,
                fontSize: `${persisted.recognition.captionTextSize}px`,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <SymbolIcon name={listening ? 'graphic_eq' : 'hearing'} size={20} />
              <span>
                {listening
                  ? t('listening.standby', undefined, '识别到语音后显示字幕')
                  : t('listening.tap_start_hint', undefined, '点击「开始聆听」识别对方语音')}
              </span>
            </div>
          ) : (
            <>
              {lines.map((line, i) => (
                <div
                  key={`${i}-${line.slice(0, 8)}`}
                  title={t('listening.tap_copy_subtitle', undefined, '点击复制到主字幕')}
                  onClick={() => {
                    if (performance.now() < pinchZoom.suppressClickUntilRef.current) return;
                    setActiveMedia(null);
                    setSubtitleText(line);
                    showToast(t('listening.copied_to_subtitle', undefined, '已填入主字幕'));
                  }}
                  style={{
                    cursor: 'pointer',
                    color:
                      i === lines.length - 1
                        ? 'var(--md-sys-color-on-surface)'
                        : 'var(--md-sys-color-on-surface-variant)',
                    fontWeight: i === lines.length - 1 ? 'var(--kigtts-weight-medium)' : 'var(--kigtts-font-weight)',
                  }}
                >
                  {line}
                </div>
              ))}
              {interimTranscript && !persisted.recognition.finalOnly && (
                <div style={{ color: 'var(--md-sys-color-primary)', opacity: 0.86 }}>
                  {interimTranscript}
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom mini control strip matching ResizableTopPanel.kt (8dp horizontal + 8dp bottom) */}
        <div
          style={{
            padding: '0 8px 8px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div className="font-toolbar-swap">
            {fontBar ? (
              <div key="listen-font-bar" className="font-toolbar-pane is-bar" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="elastic-btn is-icon-only is-first is-last"
                  aria-label={t('subtitle.reset_font_size', undefined, '恢复默认字号')}
                  onClick={() =>
                    updatePersisted((p) => ({
                      ...p,
                      recognition: { ...p.recognition, captionTextSize: 20 },
                    }))
                  }
                >
                  <SymbolIcon name="restart_alt" size={17} />
                </button>
                <DetentSlider
                  min={14}
                  max={44}
                  step={1}
                  defaultValue={20}
                  value={persisted.recognition.captionTextSize}
                  onChange={(v) =>
                    updatePersisted((p) => ({
                      ...p,
                      recognition: { ...p.recognition, captionTextSize: v },
                    }))
                  }
                />
                <span style={{ fontSize: 12, fontWeight: 'var(--kigtts-weight-semibold)', minWidth: 34, textAlign: 'right' }}>
                  {Math.round(persisted.recognition.captionTextSize)}
                </span>
              </div>
            ) : (
              <div key="listen-actions" className="font-toolbar-pane">
                <ElasticButtonGroup
                  actions={[
                    {
                      id: 'listen-settings',
                      label: t('listening.settings_short', undefined, '聆听设置'),
                      icon: 'tune',
                      iconOnly: true,
                      onClick: onOpenSettings,
                    },
                    {
                      id: 'listen-mic',
                      label: listening ? t('listening.pause', undefined, '暂停') : t('backup.continue', undefined, '继续'),
                      icon: listening ? 'mic' : 'mic_off',
                      iconOnly: true,
                      active: listening,
                      onClick: () => toggleListening('captions'),
                    },
                    ...(lines.length > 0
                      ? [
                          {
                            id: 'listen-clear',
                            label: t('action.clear', undefined, '清空'),
                            icon: 'delete_sweep',
                            iconOnly: true,
                            onClick: clearTranscript,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            )}
          </div>

          <div style={{ marginLeft: 'auto' }}>
            <ElasticButtonGroup
              actions={[
                {
                  id: 'listen-close',
                  label: t('listening.close', undefined, '关闭聆听'),
                  icon: 'close',
                  iconOnly: true,
                  onClick: () => {
                    stopListening();
                    setCaptionsVisible(false);
                  },
                },
                {
                  id: 'listen-font',
                  label: t('listening.adjust_font', undefined, '调整字号'),
                  icon: fontBar ? 'check' : 'zoom_in',
                  iconOnly: true,
                  active: fontBar,
                  onClick: () => setFontBar((v) => !v),
                },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Teal drag handle bar between Listening Panel and Subtitle Card */}
      <div
        className={`panel-resize-handle ${horizontal ? 'is-vertical' : ''}`}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragStartRef.current = {
            pos: horizontal ? e.clientX : e.clientY,
            size: extent,
          };
        }}
        onPointerMove={(e) => {
          if (!dragStartRef.current) return;
          const delta = (horizontal ? e.clientX : e.clientY) - dragStartRef.current.pos;
          const next = Math.max(minExtent, Math.min(maxExtent, dragStartRef.current.size + delta));
          onResize(next);
        }}
        onPointerUp={() => {
          dragStartRef.current = null;
        }}
        onPointerCancel={() => {
          dragStartRef.current = null;
        }}
      >
        <span className="panel-grip-bar" />
      </div>
    </div>
  );
};

export const ListeningQuickSettingsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const { persisted, updatePersisted } = useApp();
  const { t } = useI18n();
  const rec = persisted.recognition;

  return (
    <ModalDialog
      open={open}
      title={t('listening.quick_settings', undefined, '聆听快速设置')}
      onClose={onClose}
      actions={
        <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
          {t('action.done', undefined, '完成')}
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
          {t('listening.lang', undefined, '识别语言')}
        </label>
        <select
          className="m3e-select"
          value={rec.lang}
          onChange={(e) =>
            updatePersisted((p) => ({
              ...p,
              recognition: { ...p.recognition, lang: e.target.value },
            }))
          }
        >
          <option value="zh-CN">中文（简体）</option>
          <option value="zh-TW">中文（繁體）</option>
          <option value="ja-JP">日本語</option>
          <option value="ko-KR">한국어</option>
          <option value="en-US">English (US)</option>
        </select>
      </div>
      <ToggleSetting
        title={t('listening.final_only', undefined, '仅显示定稿结果')}
        summary={t('listening.final_only_hint', undefined, '隐藏识别中的临时文字跳动')}
        icon="check_circle"
        position="FIRST"
        checked={rec.finalOnly}
        onChange={(v) =>
          updatePersisted((p) => ({
            ...p,
            recognition: { ...p.recognition, finalOnly: v },
          }))
        }
      />
      <ToggleSetting
        title={t('listening.continuous_title', undefined, '连续聆听')}
        summary={t('listening.continuous_hint', undefined, '说完一句后自动保持监听状态')}
        icon="all_inclusive"
        position="LAST"
        checked={rec.continuous}
        onChange={(v) =>
          updatePersisted((p) => ({
            ...p,
            recognition: { ...p.recognition, continuous: v },
          }))
        }
      />
    </ModalDialog>
  );
};
