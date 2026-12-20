import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SymbolIcon } from './BrandMark';
import { registerBackHandler } from '../utils/backNavigation';
import { useI18n } from '../i18n/i18n';

export type SettingPosition = 'SINGLE' | 'FIRST' | 'MIDDLE' | 'LAST';

export const SettingsGroup: React.FC<{
  title?: string;
  subtitle?: string;
  headerAction?: React.ReactNode;
  hasBackdrop?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, headerAction, hasBackdrop, children }) => (
  <section className={`settings-group ${hasBackdrop ? 'has-backdrop' : ''}`}>
    {(title || subtitle || headerAction) && (
      <div className="settings-group-header">
        <div className="settings-group-title-row">
          {title && <h3 className="settings-group-title">{title}</h3>}
          {headerAction}
        </div>
        {subtitle && <p className="settings-group-subtitle">{subtitle}</p>}
      </div>
    )}
    <div className="settings-group-items">{children}</div>
  </section>
);

export const SettingItem: React.FC<{
  title: string;
  summary?: string;
  icon?: string;
  position?: SettingPosition;
  onClick?: () => void;
  trailing?: React.ReactNode;
  leading?: React.ReactNode;
  disabled?: boolean;
  children?: React.ReactNode;
}> = ({
  title,
  summary,
  icon,
  position = 'SINGLE',
  onClick,
  trailing,
  leading,
  disabled,
  children,
}) => {
  const posClass = `pos-${position.toLowerCase()}`;
  const isClickable = Boolean(onClick) && !disabled;
  return (
    <div
      className={`setting-item ${posClass} ${isClickable ? 'is-clickable' : ''}`}
      role={isClickable ? 'button' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      aria-disabled={disabled}
      onClick={isClickable ? onClick : undefined}
      onKeyDown={
        isClickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
      style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
    >
      <div className="setting-item-row">
        {leading ?? (icon && <SymbolIcon name={icon} size={23} className="setting-item-icon" />)}
        <div className="setting-item-text">
          <span className="setting-item-title">{title}</span>
          {summary && <span className="setting-item-summary">{summary}</span>}
        </div>
        {trailing}
      </div>
      {children}
    </div>
  );
};

export const M3Switch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    className={`m3e-switch ${checked ? 'is-checked' : ''}`}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
  >
    <span className="m3e-switch-thumb">
      {checked && <SymbolIcon name="check" size={14} />}
    </span>
  </button>
);

export const M3Checkbox: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
}> = ({ checked, onChange, ariaLabel, disabled }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    data-no-ripple="true"
    className={`m3e-checkbox ${checked ? 'is-checked' : ''}`}
    onClick={(e) => {
      e.stopPropagation();
      if (!disabled) onChange(!checked);
    }}
  >
    <span className="m3e-checkbox-box">
      <svg className="m3e-checkbox-tick" viewBox="0 0 14 14" aria-hidden="true">
        <path d="M2.6 7.3L5.6 10.2L11.5 3.9" />
      </svg>
    </span>
  </button>
);

export const ToggleSetting: React.FC<{
  title: string;
  summary?: string;
  icon?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  position?: SettingPosition;
  disabled?: boolean;
}> = ({ title, summary, icon, checked, onChange, position = 'SINGLE', disabled }) => (
  <SettingItem
    title={title}
    summary={summary}
    icon={icon}
    position={position}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    trailing={<M3Switch checked={checked} onChange={onChange} ariaLabel={title} />}
  />
);

function computeBalancedWeights(count: number, pressedIdx: number | null, expansion = 0.15): number[] {
  const weights = Array(count).fill(1);
  if (pressedIdx === null || count <= 1 || pressedIdx < 0 || pressedIdx >= count) return weights;
  const neighbors: number[] = [];
  if (pressedIdx > 0) neighbors.push(pressedIdx - 1);
  if (pressedIdx < count - 1) neighbors.push(pressedIdx + 1);
  if (neighbors.length === 0) return weights;
  const share = expansion / neighbors.length;
  for (const n of neighbors) {
    weights[n] = Math.max(0.6, weights[n] - share);
  }
  weights[pressedIdx] += expansion;
  return weights;
}

export function SegmentedChoice<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string; icon?: string }[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel?: string;
}) {
  const [pressedIdx, setPressedIdx] = useState<number | null>(null);
  const ink =
    typeof document !== 'undefined' && document.documentElement.dataset.inkScreen === 'true';
  const weights = computeBalancedWeights(options.length, ink ? null : pressedIdx, 0.15);

  return (
    <div className="m3e-segmented-row" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt, idx) => {
        const selected = opt.value === value;
        const pressed = !ink && pressedIdx === idx;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`m3e-seg-btn ${selected ? 'is-selected' : ''} ${pressed ? 'is-pressed' : ''}`}
            style={{ flexGrow: weights[idx] }}
            onPointerDown={() => setPressedIdx(idx)}
            onPointerUp={() => setPressedIdx(null)}
            onPointerLeave={() => setPressedIdx((cur) => (cur === idx ? null : cur))}
            onPointerCancel={() => setPressedIdx(null)}
            onClick={(e) => {
              e.stopPropagation();
              onChange(opt.value);
            }}
          >
            {opt.icon && <SymbolIcon name={opt.icon} size={18} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const DetentSlider: React.FC<{
  min: number;
  max: number;
  step?: number;
  value: number;
  defaultValue?: number;
  onChange: (v: number) => void;
  ariaLabel?: string;
}> = ({ min, max, step = 0.1, value, defaultValue, onChange, ariaLabel }) => {
  const [dragging, setDragging] = useState(false);
  const span = Math.max(1e-6, max - min);
  const frac = Math.max(0, Math.min(1, (value - min) / span));
  const detentFrac =
    defaultValue !== undefined ? Math.max(0, Math.min(1, (defaultValue - min) / span)) : undefined;
  const showDetent = detentFrac !== undefined && Math.abs(frac - detentFrac) > 0.045;
  const detentOnActive = detentFrac !== undefined && detentFrac < frac;

  const handleChange = (raw: number) => {
    if (defaultValue !== undefined) {
      const snapBand = span * 0.025;
      if (Math.abs(raw - defaultValue) <= snapBand) {
        onChange(defaultValue);
        return;
      }
    }
    onChange(raw);
  };

  return (
    <div
      className={`m3e-slider-wrap ${dragging ? 'is-dragging' : ''}`}
      data-no-edge-back="true"
      style={{ '--slider-frac': frac } as React.CSSProperties}
    >
      <span className="m3e-slider-track-active" aria-hidden="true" />
      <span className="m3e-slider-track-inactive" aria-hidden="true">
        {frac < 0.93 && <span className="m3e-slider-stop-dot" />}
      </span>
      {showDetent && detentFrac !== undefined && (
        <span
          className={`m3e-slider-detent ${detentOnActive ? 'is-on-active' : ''}`}
          style={{ left: `calc(2px + (100% - 4px) * ${detentFrac})` }}
          aria-hidden="true"
        />
      )}
      <span className="m3e-slider-handle" aria-hidden="true" />
      <input
        type="range"
        className="m3e-slider-native"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onPointerDown={() => setDragging(true)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onBlur={() => setDragging(false)}
        onChange={(e) => handleChange(parseFloat(e.target.value))}
      />
    </div>
  );
};

const M3GradientSlider: React.FC<{
  min: number;
  max: number;
  step: number;
  value: number;
  ariaLabel: string;
  gradient: string;
  onChange: (v: number) => void;
}> = ({ min, max, step, value, ariaLabel, gradient, onChange }) => {
  const [dragging, setDragging] = useState(false);
  const frac = Math.max(0, Math.min(1, (value - min) / Math.max(1e-6, max - min)));
  return (
    <div
      className={`m3e-slider-wrap is-gradient ${dragging ? 'is-dragging' : ''}`}
      data-no-edge-back="true"
      style={{ '--slider-frac': frac } as React.CSSProperties}
    >
      <span className="m3e-slider-gradient-track" style={{ background: gradient }} aria-hidden="true" />
      <span className="m3e-slider-handle is-gradient-handle" aria-hidden="true" />
      <input
        type="range"
        className="m3e-slider-native"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onPointerDown={() => setDragging(true)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onBlur={() => setDragging(false)}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
};

export interface ElasticAction {
  id: string;
  label: string;
  icon: string;
  onClick: () => void;
  onLongPress?: () => void;
  iconOnly?: boolean;
  active?: boolean;
  disabled?: boolean;
}

export const ElasticButtonGroup: React.FC<{
  actions: ElasticAction[];
  className?: string;
}> = ({ actions, className = '' }) => {
  const timerRef = React.useRef<number | null>(null);
  const longPressedRef = React.useRef(false);
  const [pressedIdx, setPressedIdx] = useState<number | null>(null);
  const ink =
    typeof document !== 'undefined' && document.documentElement.dataset.inkScreen === 'true';

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  return (
    <div className={`elastic-group ${className}`}>
      {actions.map((a, idx) => {
        const pressed = !ink && pressedIdx === idx;
        const neighborPressed =
          !ink && pressedIdx !== null && (pressedIdx === idx - 1 || pressedIdx === idx + 1);
        return (
          <button
            key={a.id}
            type="button"
            title={a.label}
            aria-label={a.label}
            disabled={a.disabled}
            className={[
              'elastic-btn',
              a.iconOnly ? 'is-icon-only' : '',
              idx === 0 ? 'is-first' : '',
              idx === actions.length - 1 ? 'is-last' : '',
              a.active ? 'is-active' : '',
              pressed ? 'is-pressed' : '',
              neighborPressed ? 'is-neighbor-pressed' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onPointerDown={() => {
              setPressedIdx(idx);
              longPressedRef.current = false;
              if (a.onLongPress) {
                timerRef.current = window.setTimeout(() => {
                  longPressedRef.current = true;
                  a.onLongPress?.();
                }, 520);
              }
            }}
            onPointerUp={() => {
              setPressedIdx(null);
              clearTimer();
            }}
            onPointerLeave={() => {
              setPressedIdx((cur) => (cur === idx ? null : cur));
              clearTimer();
            }}
            onPointerCancel={() => {
              setPressedIdx(null);
              clearTimer();
            }}
            onContextMenu={(e) => {
              if (a.onLongPress) {
                e.preventDefault();
                a.onLongPress();
              }
            }}
            onClick={() => {
              if (longPressedRef.current) {
                longPressedRef.current = false;
                return;
              }
              a.onClick();
            }}
          >
            <SymbolIcon name={a.icon} size={17} />
            {!a.iconOnly && <span>{a.label}</span>}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Native KIGTTS 1.0.2 `PageBackNavigation.kt` + `MotionIconButton` + `ImmediateButtonPress.kt`:
 * Guarantees a visible minimum press pulse (110ms) with circle->squircle shape morph,
 * tonal state pill, and crisp leftward arrow nudge even on ultra-quick taps.
 */
export const PageBackButton: React.FC<{
  onBack: () => void;
  ariaLabel?: string;
  className?: string;
}> = ({ onBack, ariaLabel, className = '' }) => {
  const { t } = useI18n();
  const resolvedAriaLabel = ariaLabel ?? t('action.back', undefined, '返回');
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const pressStartRef = useRef(0);
  const releaseTimerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (releaseTimerRef.current !== null) {
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  };

  useEffect(() => () => clearTimer(), []);

  const triggerPressDown = () => {
    clearTimer();
    pressStartRef.current = performance.now();
    btnRef.current?.classList.add('is-pressed');
  };

  const triggerPressUp = () => {
    const elapsed = performance.now() - pressStartRef.current;
    const remain = Math.max(0, 110 - elapsed);
    clearTimer();
    if (remain === 0) {
      btnRef.current?.classList.remove('is-pressed');
    } else {
      releaseTimerRef.current = window.setTimeout(() => {
        btnRef.current?.classList.remove('is-pressed');
      }, remain);
    }
  };

  return (
    <button
      ref={btnRef}
      type="button"
      className={`plain-icon-btn page-back-btn back-btn-motion ${className}`}
      aria-label={resolvedAriaLabel}
      onPointerDown={triggerPressDown}
      onPointerUp={triggerPressUp}
      onPointerLeave={triggerPressUp}
      onPointerCancel={triggerPressUp}
      onClick={() => {
        if (btnRef.current && !btnRef.current.classList.contains('is-pressed')) {
          triggerPressDown();
          releaseTimerRef.current = window.setTimeout(() => {
            btnRef.current?.classList.remove('is-pressed');
          }, 120);
        }
        onBack();
      }}
    >
      <SymbolIcon name="arrow_back" size={24} className="back-btn-arrow" />
    </button>
  );
};

export const PageScaffold: React.FC<{
  title: string;
  subtitle?: string;
  onBack: () => void;
  actions?: React.ReactNode;
  large?: boolean;
  hasBackdrop?: boolean;
  noScroll?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, onBack, actions, large = true, hasBackdrop = false, noScroll = false, children }) => {
  const [scrolled, setScrolled] = useState(false);
  const showCompactTitle = !large || scrolled;

  return (
    <div className={`page-scaffold ${hasBackdrop ? 'has-backdrop' : ''}`}>
      <header className="page-topbar">
        <PageBackButton onBack={onBack} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1
            className={`page-topbar-title ${showCompactTitle ? 'is-visible' : ''}`}
            aria-hidden={!showCompactTitle}
          >
            {title}
          </h1>
        </div>
        {actions && <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{actions}</div>}
      </header>
      {noScroll ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {large && (
            <div className="page-large-header">
              <h1 className="page-large-title">{title}</h1>
              {subtitle && <p className="page-large-subtitle">{subtitle}</p>}
            </div>
          )}
          {children}
        </div>
      ) : (
        <div
          className="page-scroll-body"
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 40)}
        >
          {large && (
            <div className="page-large-header" style={{ paddingLeft: 4, paddingRight: 4 }}>
              <h1 className="page-large-title">{title}</h1>
              {subtitle && <p className="page-large-subtitle">{subtitle}</p>}
            </div>
          )}
          <div className="page-readable">{children}</div>
        </div>
      )}
    </div>
  );
};

export function isInstantMotion(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document.documentElement.dataset.inkScreen === 'true' ||
      document.documentElement.dataset.reducedMotion === 'true')
  );
}

/** Keeps an overlay/toast/menu mounted during its CSS exit transition and respects ink/reduced-motion. */
export function useAnimatedPresence(
  open: boolean,
  exitMs = 175,
): { mounted: boolean; visible: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    const instant = isInstantMotion();
    if (open) {
      setMounted(true);
      if (instant) {
        setVisible(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    if (instant) {
      setMounted(false);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);

  return { mounted, visible, closing: mounted && !open };
}

export const PopupMenu: React.FC<{
  open: boolean;
  onClose: () => void;
  style?: React.CSSProperties;
  zIndex?: number;
  testId?: string;
  children: React.ReactNode;
}> = ({ open, onClose, style, zIndex = 900, testId, children }) => {
  const { mounted, visible, closing } = useAnimatedPresence(open, 165);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const unregisterBack = registerBackHandler(() => {
      onClose();
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unregisterBack();
    };
  }, [open, onClose]);

  if (!mounted) return null;
  return createPortal(
    <>
      <div
        className="popup-menu-scrim"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex,
          pointerEvents: open ? 'auto' : 'none',
        }}
        onClick={onClose}
      />
      <div
        role="menu"
        data-testid={testId}
        className={`popup-menu ${visible ? 'is-open' : closing ? 'is-closing' : ''}`}
        style={{
          position: 'fixed',
          zIndex: zIndex + 10,
          pointerEvents: open ? 'auto' : 'none',
          ...style,
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
};

export const AppToast: React.FC<{ message: string | null }> = ({ message }) => {
  const lastMessageRef = useRef<string>('');
  if (message) lastMessageRef.current = message;
  const { mounted, visible, closing } = useAnimatedPresence(Boolean(message), 190);
  if (!mounted || !lastMessageRef.current) return null;
  return (
    <div
      className={`app-toast ${visible ? 'is-open' : closing ? 'is-closing' : ''}`}
      data-testid="app-toast"
      role="status"
      aria-live="polite"
    >
      {lastMessageRef.current}
    </div>
  );
};

export const ModalDialog: React.FC<{
  open: boolean;
  title?: string;
  onClose: () => void;
  actions?: React.ReactNode;
  maxWidth?: number;
  children: React.ReactNode;
}> = ({ open, title, onClose, actions, maxWidth = 440, children }) => {
  const { mounted, visible, closing } = useAnimatedPresence(open, 185);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const unregisterBack = registerBackHandler(() => {
      onClose();
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unregisterBack();
    };
  }, [open, onClose]);

  if (!mounted) return null;
  return createPortal(
    <div
      className={`modal-backdrop ${visible ? 'is-open' : closing ? 'is-closing' : ''}`}
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{ maxWidth }}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {title && <h2 className="modal-title">{title}</h2>}
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
};

function hexToHsv(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return [182, 0.98, 0.53];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// Exact 12 ColorPickerPresets from ColorPickerDialog.kt
const NATIVE_COLOR_PRESETS = [
  '#038387',
  '#6750A4',
  '#386A20',
  '#984061',
  '#FFFFFF',
  '#171D1D',
  '#FF6B6B',
  '#FFB86C',
  '#E8D77A',
  '#72C9AB',
  '#80BFFF',
  '#F0A8D7',
];

export const ColorPickerModal: React.FC<{
  open: boolean;
  title: string;
  value: string;
  swatches?: string[];
  onConfirm: (hex: string) => void;
  onClose: () => void;
}> = ({ open, title, value, swatches = NATIVE_COLOR_PRESETS, onConfirm, onClose }) => {
  const { t } = useI18n();
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState(() => value.replace('#', '').toUpperCase());

  useEffect(() => {
    if (open) {
      const nextHsv = hexToHsv(value);
      setHsv(nextHsv);
      setHexDraft(value.replace('#', '').toUpperCase().slice(0, 6));
    }
  }, [open, value]);

  const [hue, sat, val] = hsv;
  const validHex = /^[0-9A-F]{6}$/.test(hexDraft);
  const currentHex = hsvToHex(hue, sat, val);
  const pureHueHex = hsvToHex(hue, 1, 1);
  const satStartHex = hsvToHex(hue, 0, val);
  const satEndHex = hsvToHex(hue, 1, val);
  const valEndHex = hsvToHex(hue, sat, 1);

  const updateHsv = (nextH: number, nextS: number, nextV: number) => {
    setHsv([nextH, nextS, nextV]);
    setHexDraft(hsvToHex(nextH, nextS, nextV).slice(1));
  };

  const uniqueSwatches = Array.from(new Set(swatches.map((s) => s.toUpperCase())));

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="m3e-btn m3e-btn-text" onClick={onClose}>
            {t('action.cancel', undefined, '取消')}
          </button>
          <button
            type="button"
            className="m3e-btn m3e-btn-text"
            disabled={!validHex}
            onClick={() => onConfirm(currentHex)}
          >
            {t('color.apply', undefined, '应用颜色')}
          </button>
        </>
      }
    >
      {/* 44px Live Preview Banner (ColorPickerDialog.kt:65) */}
      <div
        style={{
          width: '100%',
          height: 44,
          borderRadius: 14,
          background: currentHex,
          border: '1px solid color-mix(in srgb, var(--md-sys-color-outline) 30%, transparent)',
          transition: 'background 80ms linear',
        }}
      />

      {/* Horizontal Presets Strip (ColorPickerDialog.kt:67-77) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)', color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t('color.presets', undefined, '预设颜色')}
        </span>
        <div
          style={{
            display: 'flex',
            gap: 4,
            overflowX: 'auto',
            paddingBottom: 2,
            scrollbarWidth: 'none',
          }}
        >
          {uniqueSwatches.map((hex) => {
            const selected = currentHex.toUpperCase() === hex;
            return (
              <button
                key={hex}
                type="button"
                aria-label={hex}
                onClick={() => {
                  const [nh, ns, nv] = hexToHsv(hex);
                  updateHsv(ns > 0 ? nh : hue, ns, nv);
                }}
                style={{
                  width: 38,
                  height: 38,
                  flexShrink: 0,
                  borderRadius: '50%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: hex,
                    border: selected
                      ? '3px solid var(--md-sys-color-on-surface)'
                      : '1px solid var(--md-sys-color-outline)',
                    boxSizing: 'border-box',
                    transition: 'transform 140ms var(--kigtts-spring-spatial)',
                    transform: selected ? 'scale(1.08)' : 'scale(1)',
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* HEX Field (ColorPickerDialog.kt:78-82) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: 'var(--md-sys-color-surface-container-highest)',
          borderRadius: 14,
          padding: '0 14px',
          border: validHex ? '1.5px solid transparent' : '1.5px solid var(--md-sys-color-error)',
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 'var(--kigtts-weight-semibold)', color: 'var(--md-sys-color-on-surface-variant)' }}>
          #
        </span>
        <input
          type="text"
          value={hexDraft}
          aria-label="HEX"
          maxLength={6}
          onChange={(e) => {
            const cleaned = e.target.value.replace(/[^0-9A-Fa-f]/g, '').toUpperCase().slice(0, 6);
            setHexDraft(cleaned);
            if (cleaned.length === 6) {
              const [nh, ns, nv] = hexToHsv(`#${cleaned}`);
              setHsv([ns > 0 ? nh : hue, ns, nv]);
            }
          }}
          style={{
            flex: 1,
            height: 44,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--md-sys-color-on-surface)',
            fontSize: 16,
            fontWeight: 'var(--kigtts-weight-medium)',
            fontFamily: 'inherit',
            fontVariantNumeric: 'tabular-nums',
            letterSpacing: '0.06em',
          }}
        />
      </div>

      {/* HSV Sliders (ColorPickerDialog.kt:83-85) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
            <span>{t('color.hue', undefined, '色相')}</span>
            <span style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>{Math.round(hue)}°</span>
          </div>
          <M3GradientSlider
            min={0}
            max={360}
            step={1}
            value={hue}
            ariaLabel={t('color.hue', undefined, '色相')}
            gradient="linear-gradient(90deg, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)"
            onChange={(v) => updateHsv(v, sat, val)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
            <span>{t('color.saturation', undefined, '饱和度')}</span>
            <span style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>{Math.round(sat * 100)}%</span>
          </div>
          <M3GradientSlider
            min={0}
            max={1}
            step={0.01}
            value={sat}
            ariaLabel={t('color.saturation', undefined, '饱和度')}
            gradient={`linear-gradient(90deg, ${satStartHex}, ${satEndHex || pureHueHex})`}
            onChange={(v) => updateHsv(hue, v, val)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 'var(--kigtts-weight-medium)' }}>
            <span>{t('color.brightness', undefined, '明度')}</span>
            <span style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>{Math.round(val * 100)}%</span>
          </div>
          <M3GradientSlider
            min={0}
            max={1}
            step={0.01}
            value={val}
            ariaLabel={t('color.brightness', undefined, '明度')}
            gradient={`linear-gradient(90deg, #000000, ${valEndHex})`}
            onChange={(v) => updateHsv(hue, sat, v)}
          />
        </div>
      </div>
    </ModalDialog>
  );
};
