import React, { useEffect, useRef } from 'react';
import type { LedSettings } from '../../types/app';
import { ModalDialog, DetentSlider, ToggleSetting, SettingsGroup } from '../../components/M3Controls';

export const LedCanvas: React.FC<{
  text: string;
  placeholder: string;
  settings: LedSettings;
  fontWeight: number;
  fontFamily: string;
  reducedMotion: boolean;
}> = ({ text, placeholder, settings, fontWeight, fontFamily, reducedMotion }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offsetRef = useRef(0);
  const draggingRef = useRef(false);
  const lastXRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const displayText = (text.trim() || placeholder || 'KIGTTS').replace(/\n+/g, '  ');
    let rafId = 0;
    let lastTime = performance.now();

    // Build offscreen ink mask for text
    const inkCanvas = document.createElement('canvas');
    const inkCtx = inkCanvas.getContext('2d');

    const renderFrame = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const pitch = Math.max(6, Math.min(24, settings.pitch));
      const cols = Math.ceil(w / pitch);
      const rows = Math.ceil(h / pitch);

      // Prepare text ink mask in grid coordinates (1 px = 1 LED lamp)
      const targetFontPx = Math.max(12, Math.floor(rows * 0.56));
      if (inkCtx) {
        inkCtx.font = `${Math.max(600, fontWeight)} ${targetFontPx}px ${fontFamily}`;
        const metrics = inkCtx.measureText(displayText);
        const textCols = Math.max(1, Math.ceil(metrics.width) + 4);
        const textRows = Math.max(1, Math.ceil(targetFontPx * 1.35));

        if (inkCanvas.width !== textCols || inkCanvas.height !== textRows) {
          inkCanvas.width = textCols;
          inkCanvas.height = textRows;
        }
        inkCtx.clearRect(0, 0, textCols, textRows);
        inkCtx.fillStyle = '#ffffff';
        inkCtx.font = `${Math.max(600, fontWeight)} ${targetFontPx}px ${fontFamily}`;
        inkCtx.textBaseline = 'middle';
        inkCtx.fillText(displayText, 2, textRows / 2);

        const imgData = inkCtx.getImageData(0, 0, textCols, textRows).data;

        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const shouldScroll = !reducedMotion && (settings.scroll || textCols > cols - 2);
        const totalCycle = textCols + Math.max(12, Math.floor(cols * 0.45));
        if (shouldScroll && !draggingRef.current) {
          offsetRef.current = (offsetRef.current + (settings.speed / pitch) * dt) % totalCycle;
        } else if (!shouldScroll) {
          offsetRef.current = 0;
        }

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.fillStyle = settings.background || '#08090A';
        ctx.fillRect(0, 0, w, h);

        const radius = (pitch * 0.5) * Math.max(0.35, Math.min(0.95, settings.dotSize));
        const rowOffset = Math.floor((rows - textRows) / 2);
        const startColStatic = Math.floor((cols - textCols) / 2);

        // Draw unlit lamp grid first
        ctx.fillStyle = 'rgba(135, 135, 135, 0.16)';
        for (let r = 0; r < rows; r++) {
          const cy = r * pitch + pitch * 0.5;
          for (let c = 0; c < cols; c++) {
            const cx = c * pitch + pitch * 0.5;
            if (settings.squareDots) {
              ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
            } else {
              ctx.beginPath();
              ctx.arc(cx, cy, radius, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        // Draw lit lamps
        const litPositions: [number, number][] = [];
        for (let r = 0; r < rows; r++) {
          const maskY = r - rowOffset;
          if (maskY < 0 || maskY >= textRows) continue;
          const cy = r * pitch + pitch * 0.5;
          for (let c = 0; c < cols; c++) {
            let maskX: number;
            if (shouldScroll) {
              const scrolled = Math.floor(c + offsetRef.current - cols * 0.15);
              maskX = ((scrolled % totalCycle) + totalCycle) % totalCycle;
            } else {
              maskX = c - startColStatic;
            }
            if (maskX < 0 || maskX >= textCols) continue;
            const alpha = imgData[(maskY * textCols + maskX) * 4 + 3];
            if (alpha >= 88) {
              litPositions.push([c * pitch + pitch * 0.5, cy]);
            }
          }
        }

        if (settings.glow > 0.02 && litPositions.length > 0) {
          ctx.save();
          ctx.shadowColor = settings.foreground;
          ctx.shadowBlur = pitch * settings.glow * 1.6;
          ctx.fillStyle = settings.foreground;
          for (const [cx, cy] of litPositions) {
            if (settings.squareDots) {
              ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
            } else {
              ctx.beginPath();
              ctx.arc(cx, cy, radius, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        } else {
          ctx.fillStyle = settings.foreground;
          for (const [cx, cy] of litPositions) {
            if (settings.squareDots) {
              ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
            } else {
              ctx.beginPath();
              ctx.arc(cx, cy, radius, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        ctx.restore();

        if (shouldScroll) {
          rafId = requestAnimationFrame(renderFrame);
        }
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    const onResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(renderFrame);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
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
        touchAction: 'pan-y',
      }}
      onPointerDown={(e) => {
        draggingRef.current = true;
        lastXRef.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        const dx = e.clientX - lastXRef.current;
        lastXRef.current = e.clientX;
        offsetRef.current -= dx / Math.max(6, settings.pitch);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
    />
  );
};

const LED_PRESET_COLORS = [
  '#FFFFFF',
  '#45F3E8',
  '#FFE66D',
  '#FF6B9D',
  '#7BFF6B',
  '#FF8A4C',
  '#B695FF',
];

export const LedStyleDialog: React.FC<{
  open: boolean;
  settings: LedSettings;
  onChange: (next: LedSettings) => void;
  onClose: () => void;
}> = ({ open, settings, onChange, onClose }) => (
  <ModalDialog
    open={open}
    title="LED 点阵灯牌设置"
    onClose={onClose}
    actions={
      <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
        完成
      </button>
    }
  >
    <SettingsGroup>
      <ToggleSetting
        title="强制滚动弹幕"
        summary="短文字也循环横向滚动"
        icon="animation"
        position="FIRST"
        checked={settings.scroll}
        onChange={(v) => onChange({ ...settings, scroll: v })}
      />
      <ToggleSetting
        title="方形灯珠"
        summary="关闭时使用经典圆形 LED 灯珠"
        icon="grid_view"
        position="LAST"
        checked={settings.squareDots}
        onChange={(v) => onChange({ ...settings, squareDots: v })}
      />
    </SettingsGroup>

    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 13.5, fontWeight: 600 }}>灯珠颜色</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {LED_PRESET_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange({ ...settings, foreground: c })}
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              background: c,
              border:
                settings.foreground.toUpperCase() === c
                  ? '3px solid var(--md-sys-color-primary)'
                  : '1.5px solid rgba(128,128,128,0.4)',
            }}
          />
        ))}
        <input
          type="color"
          value={settings.foreground}
          onChange={(e) => onChange({ ...settings, foreground: e.target.value })}
          style={{ width: 32, height: 32, border: 'none', background: 'transparent', cursor: 'pointer' }}
        />
      </div>
    </div>

    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
        <span>点距密度</span>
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
        <span>辉光强度</span>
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
        <span>滚动速度</span>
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
);
