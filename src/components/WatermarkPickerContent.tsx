// Native KIGTTS `CameraWatermarkPage.kt` 2nd-level Watermark & Frame picker content.
// Reused cleanly in both the In-Camera Settings 2nd-level sheet and Settings -> 相机设置 -> 默认边框水印 page.

import React from 'react';
import type { WatermarkStyle } from '../types/app';
import { SegmentedChoice } from './M3Controls';
import { LogoWordmark, SymbolIcon } from './BrandMark';
import { CAMERA_REFERENCE_PHOTO_URL } from '../utils/cameraLookThumbnails';
import { translateUi, useI18n, type I18nContextValue } from '../i18n/i18n';

export interface WatermarkMeta {
  id: Exclude<WatermarkStyle, 'NONE'>;
  labelKey: string;
  descKey: string;
  label: string;
  desc: string;
}

export const WATERMARK_STYLES: WatermarkMeta[] = [
  { id: 'STANDARD', labelKey: 'camera.watermark.standard', descKey: 'camera.watermark_desc.standard', label: '标准水印', desc: '深色品牌底栏' },
  { id: 'CLASSIC', labelKey: 'camera.watermark.classic', descKey: 'camera.watermark_desc.classic', label: '经典水印', desc: '白色画廊边框' },
  { id: 'CHECK_IN', labelKey: 'camera.watermark.check-in', descKey: 'camera.watermark_desc.check_in', label: '打卡水印', desc: '全画幅时间水印' },
];

export function watermarkStyleLabel(style: WatermarkStyle, t: I18nContextValue['t'] = translateUi): string {
  if (style === 'NONE') return t('option.off', undefined, '关闭');
  const found = WATERMARK_STYLES.find((w) => w.id === style);
  return found ? t(found.labelKey, undefined, found.label) : t('option.off', undefined, '关闭');
}

const WatermarkCardPreview: React.FC<{ styleId: Exclude<WatermarkStyle, 'NONE'> }> = ({ styleId }) => {
  if (styleId === 'CHECK_IN') {
    return (
      <div
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '4 / 3',
          borderRadius: 10,
          overflow: 'hidden',
          background: '#111',
        }}
      >
        <img
          src={CAMERA_REFERENCE_PHOTO_URL}
          alt=""
          draggable={false}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            padding: '16px 8px 6px',
            background: 'linear-gradient(transparent, rgba(0,0,0,0.72))',
            color: '#fff',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ lineHeight: 1.05 }}>
            <div style={{ fontSize: 12, fontWeight: 700 }}>14:30</div>
            <div style={{ fontSize: 8.5, opacity: 0.85 }}>2026.12.13</div>
          </div>
          <LogoWordmark height={10} style={{ color: '#fff' }} />
        </div>
      </div>
    );
  }

  const isClassic = styleId === 'CLASSIC';
  return (
    <div
      style={{
        width: '100%',
        aspectRatio: '4 / 3',
        borderRadius: 10,
        overflow: 'hidden',
        background: isClassic ? '#FFFFFF' : '#141A1B',
        padding: isClassic ? '5px 5px 0' : 0,
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
      }}
    >
      <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', borderRadius: isClassic ? 4 : 0 }}>
        <img
          src={CAMERA_REFERENCE_PHOTO_URL}
          alt=""
          draggable={false}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>
      <div
        style={{
          height: isClassic ? 22 : 19,
          flexShrink: 0,
          padding: '0 7px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          color: isClassic ? '#1A1C1C' : '#F4FAFA',
        }}
      >
        <LogoWordmark height={isClassic ? 9 : 8.5} style={{ color: isClassic ? '#1A1C1C' : '#F4FAFA' }} />
        <span style={{ fontSize: 8, opacity: 0.72 }}>2026/12/13</span>
      </div>
    </div>
  );
};

export const WatermarkPickerContent: React.FC<{
  value: WatermarkStyle;
  onChange: (next: WatermarkStyle) => void;
  layout?: 'row' | 'grid';
}> = ({ value, onChange, layout = 'row' }) => {
  const { t } = useI18n();
  const enabled = value !== 'NONE';
  const lastActiveRef = React.useRef<Exclude<WatermarkStyle, 'NONE'>>(
    value === 'NONE' ? 'STANDARD' : value,
  );
  if (value !== 'NONE') {
    lastActiveRef.current = value;
  }

  return (
    <div data-testid="camera-watermark-page" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <SegmentedChoice<'OFF' | 'ON'>
        ariaLabel={t('camera.watermark_toggle', undefined, '边框水印开关')}
        value={enabled ? 'ON' : 'OFF'}
        onChange={(mode) => {
          if (mode === 'OFF') onChange('NONE');
          else onChange(lastActiveRef.current);
        }}
        options={[
          { value: 'OFF', label: t('option.off', undefined, '关闭') },
          { value: 'ON', label: t('option.on', undefined, '开启') },
        ]}
      />

      <div
        style={
          layout === 'grid'
            ? {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))',
                gap: 12,
              }
            : {
                display: 'flex',
                gap: 12,
                overflowX: 'auto',
                paddingBottom: 4,
                scrollbarWidth: 'none',
              }
        }
      >
        {WATERMARK_STYLES.map((wm) => {
          const selected = enabled && value === wm.id;
          return (
            <button
              key={wm.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`camera-watermark-${wm.id}`}
              onClick={() => onChange(wm.id)}
              style={{
                flexShrink: 0,
                width: layout === 'grid' ? '100%' : 148,
                padding: 9,
                borderRadius: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                textAlign: 'left',
                background: selected
                  ? 'var(--md-sys-color-primary-container)'
                  : 'var(--md-sys-color-surface-container-high)',
                color: selected
                  ? 'var(--md-sys-color-on-primary-container)'
                  : 'var(--md-sys-color-on-surface)',
                boxShadow: selected ? 'inset 0 0 0 2px var(--md-sys-color-primary)' : 'none',
                transition: 'background 160ms ease, box-shadow 160ms ease',
              }}
            >
              <WatermarkCardPreview styleId={wm.id} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-semibold)', lineHeight: 1.25 }}>
                    {t(wm.labelKey, undefined, wm.label)}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      opacity: 0.72,
                      marginTop: 2,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {t(wm.descKey, undefined, wm.desc)}
                  </div>
                </div>
                {selected && (
                  <SymbolIcon
                    name="check_circle"
                    size={18}
                    style={{ color: 'var(--md-sys-color-primary)', flexShrink: 0, marginLeft: 4 }}
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
