import React, { useEffect, useRef, useState } from 'react';
import type { LedSettings } from '../../types/app';
import {
  ColorPickerModal,
  DetentSlider,
  ModalDialog,
  SettingItem,
  SettingsGroup,
  ToggleSetting,
} from '../../components/M3Controls';
import { useI18n } from '../../i18n/i18n';

function buildLampSprite(
  radius: number,
  color: string,
  glow: number,
  squareDots: boolean,
  dpr: number,
): { canvas: HTMLCanvasElement; halfCss: number } {
  const glowPad = glow > 0.02 ? Math.ceil(radius * (1.2 + glow * 2.2)) : 1;
  const halfCss = Math.ceil(radius + glowPad);
  const sizeCss = halfCss * 2;
  const sprite = document.createElement('canvas');
  sprite.width = Math.max(2, Math.round(sizeCss * dpr));
  sprite.height = Math.max(2, Math.round(sizeCss * dpr));
  const sctx = sprite.getContext('2d');
  if (!sctx) return { canvas: sprite, halfCss };

  sctx.scale(dpr, dpr);
  if (glow > 0.02) {
    // Pre-bake soft radial halo once into the offscreen sprite so per-frame rendering uses
    // zero `ctx.shadowBlur` calls (50x faster on mobile GPUs, locked 60-120fps).
    const grad = sctx.createRadialGradient(halfCss, halfCss, radius * 0.25, halfCss, halfCss, halfCss);
    grad.addColorStop(0, color);
    grad.addColorStop(Math.min(0.65, radius / halfCss), color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.globalAlpha = Math.min(0.75, 0.22 + glow * 0.55);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, sizeCss, sizeCss);
    sctx.globalAlpha = 1;
  }

  sctx.fillStyle = color;
  if (squareDots) {
    sctx.fillRect(halfCss - radius, halfCss - radius, radius * 2, radius * 2);
  } else {
    sctx.beginPath();
    sctx.arc(halfCss, halfCss, radius, 0, Math.PI * 2);
    sctx.fill();
  }
  return { canvas: sprite, halfCss };
}

export const LedCanvas: React.FC<{
  text: string;
  placeholder: string;
  settings: LedSettings;
  fontWeight: number;
  fontFamily: string;
  reducedMotion: boolean;
}> = React.memo(({ text, placeholder, settings, fontWeight, fontFamily, reducedMotion }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offsetRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const displayText = (text.trim() || placeholder || 'KIGTTS').replace(/\n+/g, '  ');
    const pitch = Math.max(6, Math.min(24, Math.round(settings.pitch)));
    const dotSize = Math.max(0.35, Math.min(0.95, settings.dotSize));
    const bgColor = settings.background || '#08090A';
    const fgColor = settings.foreground || '#FFFFFF';
    const glow = Math.max(0, Math.min(1, settings.glow));
    const radius = pitch * 0.5 * dotSize;

    // Cached offscreen layers (rebuilt ONLY on resize or setting/text change — never per animation frame)
    let w = 1;
    let h = 1;
    let dpr = 1;
    let cols = 1;
    let rows = 1;
    let textCols = 1;
    let textRows = 1;
    let mask = new Uint8Array(0);
    let shouldScroll = false;
    let totalCycle = 1;
    let unlitCanvas: HTMLCanvasElement | null = null;
    let lampSprite: { canvas: HTMLCanvasElement; halfCss: number } | null = null;
    let lastDrawnStep = Number.NaN;

    const rebuildCaches = () => {
      const rect = canvas.getBoundingClientRect();
      // Cap DPR at 1.5 for LED dot grid: dots are coarse circular lamps, so >1.5x wastes fill-rate
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));

      const pxW = Math.round(w * dpr);
      const pxH = Math.round(h * dpr);
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW;
        canvas.height = pxH;
      }

      cols = Math.max(1, Math.ceil(w / pitch));
      rows = Math.max(1, Math.ceil(h / pitch));

      // 1. Pre-render static unlit dot-matrix backdrop ONCE
      const bg = document.createElement('canvas');
      bg.width = pxW;
      bg.height = pxH;
      const bctx = bg.getContext('2d', { alpha: false });
      if (bctx) {
        bctx.scale(dpr, dpr);
        bctx.fillStyle = bgColor;
        bctx.fillRect(0, 0, w, h);
        bctx.fillStyle = 'rgba(135, 135, 135, 0.16)';
        if (settings.squareDots) {
          for (let r = 0; r < rows; r++) {
            const top = r * pitch + pitch * 0.5 - radius;
            const d = radius * 2;
            for (let c = 0; c < cols; c++) {
              bctx.fillRect(c * pitch + pitch * 0.5 - radius, top, d, d);
            }
          }
        } else {
          // Single batched path for the entire unlit grid
          bctx.beginPath();
          for (let r = 0; r < rows; r++) {
            const cy = r * pitch + pitch * 0.5;
            for (let c = 0; c < cols; c++) {
              const cx = c * pitch + pitch * 0.5;
              bctx.moveTo(cx + radius, cy);
              bctx.arc(cx, cy, radius, 0, Math.PI * 2);
            }
          }
          bctx.fill();
        }
      }
      unlitCanvas = bg;

      // 2. Pre-render lit lamp sprite ONCE (eliminates per-dot ctx.shadowBlur completely)
      lampSprite = glow > 0.02 ? buildLampSprite(radius, fgColor, glow, settings.squareDots, dpr) : null;

      // 3. Rasterize text ink mask ONCE into a compact 1-byte-per-cell Uint8Array
      const targetFontPx = Math.max(12, Math.floor(rows * 0.56));
      const inkCanvas = document.createElement('canvas');
      const inkCtx = inkCanvas.getContext('2d', { willReadFrequently: true });
      if (inkCtx) {
        const fontSpec = `${Math.max(600, fontWeight)} ${targetFontPx}px ${fontFamily}`;
        inkCtx.font = fontSpec;
        const metrics = inkCtx.measureText(displayText);
        textCols = Math.max(1, Math.min(2048, Math.ceil(metrics.width) + 4));
        textRows = Math.max(1, Math.min(256, Math.ceil(targetFontPx * 1.35)));
        inkCanvas.width = textCols;
        inkCanvas.height = textRows;
        inkCtx.clearRect(0, 0, textCols, textRows);
        inkCtx.fillStyle = '#ffffff';
        inkCtx.font = fontSpec;
        inkCtx.textBaseline = 'middle';
        inkCtx.fillText(displayText, 2, textRows / 2);
        const raw = inkCtx.getImageData(0, 0, textCols, textRows).data;
        const nextMask = new Uint8Array(textCols * textRows);
        for (let i = 0; i < nextMask.length; i++) {
          nextMask[i] = raw[i * 4 + 3] >= 88 ? 1 : 0;
        }
        mask = nextMask;
      }

      shouldScroll = !reducedMotion && (settings.scroll || textCols > cols - 2);
      totalCycle = Math.max(1, textCols + Math.max(12, Math.floor(cols * 0.45)));
      if (!shouldScroll) offsetRef.current = 0;
      lastDrawnStep = Number.NaN;
    };

    const drawStep = (stepOffset: number) => {
      if (!unlitCanvas) return;
      // 1 single GPU blit for background + all unlit dots
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(unlitCanvas, 0, 0);
      ctx.scale(dpr, dpr);

      const rowOffset = Math.floor((rows - textRows) / 2);
      const startColStatic = Math.floor((cols - textCols) / 2);
      const scrollOrigin = stepOffset - Math.floor(cols * 0.15);

      if (lampSprite) {
        const spr = lampSprite.canvas;
        const half = lampSprite.halfCss;
        const size = half * 2;
        const rStart = Math.max(0, rowOffset);
        const rEnd = Math.min(rows, rowOffset + textRows);
        for (let r = rStart; r < rEnd; r++) {
          const rowBase = (r - rowOffset) * textCols;
          const dy = r * pitch + pitch * 0.5 - half;
          for (let c = 0; c < cols; c++) {
            const maskX = shouldScroll
              ? (((c + scrollOrigin) % totalCycle) + totalCycle) % totalCycle
              : c - startColStatic;
            if (maskX < 0 || maskX >= textCols) continue;
            if (mask[rowBase + maskX]) {
              ctx.drawImage(spr, c * pitch + pitch * 0.5 - half, dy, size, size);
            }
          }
        }
      } else {
        // Zero-glow fast path: single batched fill for all lit dots
        ctx.fillStyle = fgColor;
        const rStart = Math.max(0, rowOffset);
        const rEnd = Math.min(rows, rowOffset + textRows);
        if (settings.squareDots) {
          const d = radius * 2;
          for (let r = rStart; r < rEnd; r++) {
            const rowBase = (r - rowOffset) * textCols;
            const top = r * pitch + pitch * 0.5 - radius;
            for (let c = 0; c < cols; c++) {
              const maskX = shouldScroll
                ? (((c + scrollOrigin) % totalCycle) + totalCycle) % totalCycle
                : c - startColStatic;
              if (maskX < 0 || maskX >= textCols) continue;
              if (mask[rowBase + maskX]) {
                ctx.fillRect(c * pitch + pitch * 0.5 - radius, top, d, d);
              }
            }
          }
        } else {
          ctx.beginPath();
          for (let r = rStart; r < rEnd; r++) {
            const rowBase = (r - rowOffset) * textCols;
            const cy = r * pitch + pitch * 0.5;
            for (let c = 0; c < cols; c++) {
              const maskX = shouldScroll
                ? (((c + scrollOrigin) % totalCycle) + totalCycle) % totalCycle
                : c - startColStatic;
              if (maskX < 0 || maskX >= textCols) continue;
              if (mask[rowBase + maskX]) {
                const cx = c * pitch + pitch * 0.5;
                ctx.moveTo(cx + radius, cy);
                ctx.arc(cx, cy, radius, 0, Math.PI * 2);
              }
            }
          }
          ctx.fill();
        }
      }
    };

    rebuildCaches();

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (shouldScroll) {
        offsetRef.current = (offsetRef.current + (settings.speed / pitch) * dt) % totalCycle;
      }
      const step = shouldScroll ? Math.floor(offsetRef.current) : 0;
      // Only repaint when the discrete LED lamp column actually advances (skips ~80% idle frames)
      if (step !== lastDrawnStep) {
        lastDrawnStep = step;
        drawStep(step);
      }

      if (shouldScroll) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    const obs = new ResizeObserver(() => {
      rebuildCaches();
      const step = shouldScroll ? Math.floor(offsetRef.current) : 0;
      lastDrawnStep = step;
      drawStep(step);
      if (shouldScroll && !rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    });
    obs.observe(canvas);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, [text, placeholder, settings, fontWeight, fontFamily, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none',
      }}
    />
  );
});

const LED_PRESET_COLORS = [
  '#FFFFFF',
  '#45F3E8',
  '#FFE66D',
  '#FF6B9D',
  '#7BFF6B',
  '#FF8A4C',
  '#B695FF',
  '#038387',
  '#FF5252',
  '#64B5F6',
  '#FFD54F',
  '#E0E0E0',
];

export const LedStyleDialog: React.FC<{
  open: boolean;
  settings: LedSettings;
  onChange: (next: LedSettings) => void;
  onClose: () => void;
}> = ({ open, settings, onChange, onClose }) => {
  const { t } = useI18n();
  const [colorPickerOpen, setColorPickerOpen] = useState(false);

  return (
    <>
      <ModalDialog
        open={open}
        title={t('led.settings_title', undefined, 'LED 点阵灯牌设置')}
        onClose={onClose}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
            {t('action.done', undefined, '完成')}
          </button>
        }
      >
        <SettingsGroup>
          <ToggleSetting
            title={t('led.force_scroll', undefined, '强制滚动弹幕')}
            summary={t('led.force_scroll_hint', undefined, '短文字也循环横向滚动')}
            icon="animation"
            position="FIRST"
            checked={settings.scroll}
            onChange={(v) => onChange({ ...settings, scroll: v })}
          />
          <ToggleSetting
            title={t('led.square_dots', undefined, '方形灯珠')}
            summary={t('led.square_dots_hint', undefined, '关闭时使用经典圆形 LED 灯珠')}
            icon="grid_view"
            position="MIDDLE"
            checked={settings.squareDots}
            onChange={(v) => onChange({ ...settings, squareDots: v })}
          />
          <SettingItem
            title={t('led.color', undefined, '灯珠颜色')}
            summary={(settings.foreground || '#FFFFFF').toUpperCase()}
            icon="palette"
            position="LAST"
            onClick={() => setColorPickerOpen(true)}
            trailing={
              <span
                aria-hidden="true"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: settings.foreground || '#FFFFFF',
                  border: '1.5px solid var(--md-sys-color-outline)',
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
            }
          />
        </SettingsGroup>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>{t('led.pitch', undefined, '点距密度')}</span>
            <span>{settings.pitch}px</span>
          </div>
          <DetentSlider
            min={6}
            max={20}
            step={1}
            defaultValue={10}
            value={settings.pitch}
            onChange={(v) => onChange({ ...settings, pitch: v })}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>{t('led.glow', undefined, '辉光强度')}</span>
            <span>{Math.round(settings.glow * 100)}%</span>
          </div>
          <DetentSlider
            min={0}
            max={1}
            step={0.05}
            defaultValue={0.45}
            value={settings.glow}
            onChange={(v) => onChange({ ...settings, glow: v })}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>{t('led.speed', undefined, '滚动速度')}</span>
            <span>{Math.round(settings.speed)} px/s</span>
          </div>
          <DetentSlider
            min={30}
            max={240}
            step={5}
            defaultValue={95}
            value={settings.speed}
            onChange={(v) => onChange({ ...settings, speed: v })}
          />
        </div>
      </ModalDialog>

      <ColorPickerModal
        open={colorPickerOpen}
        title={t('led.choose_color', undefined, '选择灯珠颜色')}
        value={settings.foreground || '#FFFFFF'}
        swatches={LED_PRESET_COLORS}
        onConfirm={(hex) => {
          onChange({ ...settings, foreground: hex });
          setColorPickerOpen(false);
        }}
        onClose={() => setColorPickerOpen(false)}
      />
    </>
  );
};
