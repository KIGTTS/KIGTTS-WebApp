import React from 'react';
import { translateUi } from '../../i18n/i18n';

export const CAMERA_ZOOM_MIN = 1;
export const CAMERA_ZOOM_MAX = 5;
export const CAMERA_ZOOM_DIAL_SWEEP_DEG = 145;
export const CAMERA_ZOOM_DIAL_TICKS = 60;
export const CAMERA_ZOOM_DIAL_BACKDROP = 'rgba(0, 0, 0, 0.64)';

/** Exact `CameraZoomRail.kt`: stops come strictly from the bound range. */
export function cameraZoomStops(min: number, max: number): number[] {
  const candidates = [min, 1, 2, 5].filter((v) => v >= min - 1e-4 && v <= max + 1e-4);
  return Array.from(new Set(candidates.map((v) => Number(v.toFixed(2))))).sort((a, b) => a - b);
}

/** Exact `CameraZoomRail.kt`: preset stops + max endpoint on the rotary arc. */
export function cameraZoomDialStops(min: number, max: number): number[] {
  const candidates = [...cameraZoomStops(min, max), max];
  return Array.from(new Set(candidates.map((v) => Number(v.toFixed(2))))).sort((a, b) => a - b);
}

export function formatCameraZoom(value: number): string {
  return `${value.toFixed(1)}×`;
}

/** Exact `CameraZoomRail.kt`: piecewise linear below 1x + logarithmic above 1x. */
export function cameraZoomPosition(ratio: number, min: number, max: number): number {
  const value = Math.max(min, Math.min(max, ratio));
  if (max <= min) return 0;
  if (min < 1 && max > 1) {
    if (value <= 1) return 0.25 * ((value - min) / (1 - min));
    return 0.25 + 0.75 * (Math.log(value) / Math.log(max));
  }
  return Math.log(value / min) / Math.log(max / min);
}

/** Exact `CameraZoomRail.kt`: inverse mapping from normalized [0..1] dial progress to zoom ratio. */
export function cameraZoomFromPosition(position: number, min: number, max: number): number {
  const value = Math.max(0, Math.min(1, position));
  if (max <= min) return min;
  if (min < 1 && max > 1) {
    if (Math.abs(value - 0.25) <= 0.018) return 1;
    if (value < 0.25) return min + ((1 - min) * value) / 0.25;
    return Math.exp(((value - 0.25) / 0.75) * Math.log(max));
  }
  const raw = min * Math.exp(value * Math.log(max / min));
  return Math.max(min, Math.min(max, raw));
}

export interface CameraZoomDialGeometry {
  radius: number;
  cx: number;
  cy: number;
  origin: number;
}

/** Exact `CameraZoomDialGeometry.kt`: expose only a shallow arc, including in square/narrow crops. */
export function cameraZoomDialGeometry(
  width: number,
  height: number,
  vertical: boolean,
): CameraZoomDialGeometry {
  const cross = vertical ? height : width;
  const depth = vertical ? width : height;
  const radius = Math.min(cross * 0.62, depth * 0.64);
  if (vertical) {
    return {
      radius,
      cx: width + radius * 0.5,
      cy: height / 2,
      origin: 180,
    };
  }
  return {
    radius,
    cx: width / 2,
    cy: height + radius * 0.5,
    origin: 270,
  };
}

function pointOnCircle(cx: number, cy: number, angleDeg: number, r: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + Math.cos(rad) * r,
    y: cy + Math.sin(rad) * r,
  };
}

interface CameraZoomDialProps {
  value: number;
  min: number;
  max: number;
  vertical: boolean;
  width: number;
  height: number;
  visible: boolean;
  instant: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
  onStepZoom: (nextZoom: number) => void;
}

/**
 * 1:1 port of native `CameraZoomDial.kt` + `CameraZoomDialGeometry.kt` + `CameraZoomControls.kt`:
 * - Shallow rotary arc anchored to bottom (portrait) or right edge (landscape)
 * - 61 vector ticks (every 5th tick emphasized), 145° sweep, preset stop markers & tangent labels
 * - Primary-container accent pointer needle + floating shadow-backed current zoom readout
 * - Dedicated 40% drag touch zone so users can re-grab and fine-tune during the 750ms hold window
 */
export const CameraZoomDial: React.FC<CameraZoomDialProps> = ({
  value,
  min,
  max,
  vertical,
  width,
  height,
  visible,
  instant,
  onPointerDown,
  onWheel,
  onStepZoom,
}) => {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const { radius, cx, cy, origin } = cameraZoomDialGeometry(safeW, safeH, vertical);
  const progress = cameraZoomPosition(value, min, max);
  const stops = cameraZoomDialStops(min, max);

  const ticks: React.ReactNode[] = [];
  for (let tick = 0; tick <= CAMERA_ZOOM_DIAL_TICKS; tick++) {
    const angle = origin + (tick / CAMERA_ZOOM_DIAL_TICKS - progress) * CAMERA_ZOOM_DIAL_SWEEP_DEG;
    const major = tick % 5 === 0;
    const p1 = pointOnCircle(cx, cy, angle, radius - 8);
    const p2 = pointOnCircle(cx, cy, angle, radius - (major ? 23 : 16));
    ticks.push(
      <line
        key={tick}
        x1={p1.x}
        y1={p1.y}
        x2={p2.x}
        y2={p2.y}
        stroke={major ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.48)'}
        strokeWidth={major ? 1.5 : 1}
        strokeLinecap="round"
      />,
    );
  }

  const needleStart = pointOnCircle(cx, cy, origin, radius - 4);
  const needleEnd = pointOnCircle(cx, cy, origin, radius - 28);
  const readoutPos = pointOnCircle(cx, cy, origin, radius + (vertical ? 36 : 28));

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 0.04;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onStepZoom(cameraZoomFromPosition(Math.min(1, progress + step), min, max));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onStepZoom(cameraZoomFromPosition(Math.max(0, progress - step), min, max));
    }
  };

  return (
    <div
      data-testid="camera-zoom-dial-layer"
      className={`cam-zoom-dial-layer ${visible ? 'is-open' : ''} ${instant ? 'is-instant' : ''}`}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: safeW,
        height: safeH,
        overflow: 'hidden',
        zIndex: 13,
        pointerEvents: 'none',
      }}
    >
      <svg
        data-testid="camera-zoom-dial"
        width={safeW}
        height={safeH}
        viewBox={`0 0 ${safeW} ${safeH}`}
        aria-hidden="true"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      >
        <defs>
          <filter id="cam-zoom-val-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1" stdDeviation="2.5" floodColor="#000000" floodOpacity="0.8" />
          </filter>
        </defs>

        {/* Semi-transparent dark circular wheel surface & crisp hairline rim */}
        <circle cx={cx} cy={cy} r={radius} fill={CAMERA_ZOOM_DIAL_BACKDROP} />
        <circle
          cx={cx}
          cy={cy}
          r={Math.max(0, radius - 1)}
          fill="none"
          stroke="rgba(255, 255, 255, 0.12)"
          strokeWidth={1}
        />

        {/* 61 vector scale ticks */}
        {ticks}

        {/* Emphasized stop ticks & curved stop labels */}
        {stops.map((stop) => {
          const angle = origin + (cameraZoomPosition(stop, min, max) - progress) * CAMERA_ZOOM_DIAL_SWEEP_DEG;
          const p1 = pointOnCircle(cx, cy, angle, radius - 5);
          const p2 = pointOnCircle(cx, cy, angle, radius - 31);
          const labelPt = pointOnCircle(cx, cy, angle, radius - 48);
          const rot = angle - origin;
          return (
            <g key={stop}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="rgba(255, 255, 255, 0.96)"
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <text
                x={labelPt.x}
                y={labelPt.y}
                fill="#FFFFFF"
                fontSize={12}
                fontWeight="var(--kigtts-weight-medium, 500)"
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(${rot.toFixed(2)} ${labelPt.x.toFixed(2)} ${labelPt.y.toFixed(2)})`}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {formatCameraZoom(stop)}
              </text>
            </g>
          );
        })}

        {/* Active center pointer needle */}
        <line
          x1={needleStart.x}
          y1={needleStart.y}
          x2={needleEnd.x}
          y2={needleEnd.y}
          stroke="var(--md-sys-color-primary-container)"
          strokeWidth={3}
          strokeLinecap="round"
        />

        {/* Floating current zoom readout */}
        <text
          data-testid="camera-zoom-dial-value"
          x={readoutPos.x}
          y={readoutPos.y}
          fill="#FFFFFF"
          fontSize={24}
          fontWeight="var(--kigtts-weight-semibold, 600)"
          textAnchor="middle"
          dominantBaseline="central"
          filter="url(#cam-zoom-val-shadow)"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {formatCameraZoom(value)}
        </text>
      </svg>

      {/* Interactive 40% drag band over the visible arc (`CameraZoomControls.kt:121-127`) */}
      <div
        data-testid="camera-zoom-slider"
        data-no-edge-back="true"
        data-no-drag-scroll="true"
        role="slider"
        tabIndex={visible ? 0 : -1}
        aria-label={translateUi('camera.zoom_dial', undefined, '变焦轮盘')}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(2))}
        aria-valuetext={formatCameraZoom(value)}
        onPointerDown={onPointerDown}
        onWheel={onWheel}
        onKeyDown={handleKeyDown}
        style={
          vertical
            ? {
                position: 'absolute',
                top: 0,
                bottom: 0,
                right: 0,
                width: '40%',
                pointerEvents: visible ? 'auto' : 'none',
                touchAction: 'none',
                cursor: 'ns-resize',
              }
            : {
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: '40%',
                pointerEvents: visible ? 'auto' : 'none',
                touchAction: 'none',
                cursor: 'ew-resize',
              }
        }
      />
    </div>
  );
};
