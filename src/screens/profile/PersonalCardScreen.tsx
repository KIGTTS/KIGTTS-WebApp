import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useApp, getMediaObjectUrl, saveMediaBlob } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type {
  ContactLink,
  PersonalProfile,
  ProfileDividerStyle,
  ProfileQrStyle,
  ProfileTile,
  ProfileTileKind,
} from '../../types/app';
import { AVATAR_FRAMES, matchSocialPlatform, SOCIAL_PLATFORMS } from '../../data/presets';
import { hexLuminance } from '../../theme/colorEngine';
import {
  buildProfileMhtmlBytes,
  exportProfileLongPngBytes,
  importAnyProfileFile,
} from '../../storage/profileCodec';
import {
  ColorPickerModal,
  M3Checkbox,
  ModalDialog,
  PageScaffold,
  SegmentedChoice,
} from '../../components/M3Controls';
import { FramedAvatar, RemixIcon, SymbolIcon } from '../../components/BrandMark';

// ---------------------------------------------------------------------------
// 1. Exact 1.0.2 Tile Packing & Geometry (`ProfileTiles.kt`, `ProfileTileMotion.kt`, `ProfileTileDrop.kt`)
// ---------------------------------------------------------------------------

export function isSectionRowKind(kind: ProfileTileKind): boolean {
  return kind === 'TITLE' || kind === 'DIVIDER';
}

export function maxTileRows(kind: ProfileTileKind): number {
  return kind === 'QR' ? 4 : 3;
}

export function isTitleOnlyTextTile(tile: ProfileTile): boolean {
  return tile.kind === 'TEXT' && tile.title.trim().length > 0 && tile.text.trim().length === 0;
}

export interface PlacedTile {
  tile: ProfileTile;
  col: number;
  row: number;
}

export interface TileRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ProfileBoardGeometry {
  bounds: Record<string, TileRect>;
  unit: number;
  gap: number;
  pitch: number;
  width: number;
  height: number;
  rowTops: number[];
  titleHeight: number;
}

/** Shared four-column, first-free-space layout matching `ProfileTiles.kt` (`packProfileTiles`). */
export function packProfileTiles(tiles: ProfileTile[]): { placed: PlacedTile[]; totalRows: number } {
  const output: PlacedTile[] = [];
  let offset = 0;
  let section: ProfileTile[] = [];

  const flush = () => {
    if (section.length === 0) return;
    const bits = new Map<number, number>();
    const placed = new Map<string, PlacedTile>();

    const fits = (t: ProfileTile, c: number, r: number) => {
      const mask = ((1 << t.columns) - 1) << c;
      for (let y = r; y < r + t.rows; y++) {
        if (((bits.get(y) ?? 0) & mask) !== 0) return false;
      }
      return true;
    };

    const put = (t: ProfileTile, c: number, r: number) => {
      const mask = ((1 << t.columns) - 1) << c;
      for (let y = r; y < r + t.rows; y++) {
        bits.set(y, (bits.get(y) ?? 0) | mask);
      }
      placed.set(t.id, { tile: t, col: c, row: r });
    };

    // Place tiles with explicit hints first
    for (const t of section) {
      if (typeof t.columnHint === 'number' && typeof t.rowHint === 'number') {
        const col = Math.max(0, Math.min(4 - t.columns, Math.floor(t.columnHint)));
        const row = Math.max(0, Math.min(96, Math.floor(t.rowHint)));
        if (fits(t, col, row)) put(t, col, row);
      }
    }

    // Place remaining tiles in first free space
    for (const t of section) {
      if (placed.has(t.id)) continue;
      let r = 0;
      let c = 0;
      while (!fits(t, c, r)) {
        c++;
        if (c + t.columns > 4) {
          c = 0;
          r++;
        }
      }
      put(t, c, r);
    }

    // Compact used rows matching `ProfileTiles.kt`
    const sortedRows = Array.from(bits.keys()).sort((a, b) => a - b);
    const compact = new Map<number, number>();
    sortedRows.forEach((rowNum, idx) => compact.set(rowNum, idx));

    for (const t of section) {
      const pos = placed.get(t.id)!;
      output.push({
        tile: pos.tile,
        col: pos.col,
        row: offset + (compact.get(pos.row) ?? 0),
      });
    }
    offset += sortedRows.length;
    section = [];
  };

  for (const tile of tiles) {
    if (isSectionRowKind(tile.kind)) {
      flush();
      output.push({ tile: { ...tile, columns: 4, rows: 1 }, col: 0, row: offset++ });
    } else {
      section.push({
        ...tile,
        columns: Math.max(1, Math.min(4, tile.columns || 2)),
        rows: Math.max(1, Math.min(maxTileRows(tile.kind), tile.rows || 1)),
      });
    }
  }
  flush();
  return { placed: output, totalRows: offset };
}

/** Exact pixel geometry matching `ProfileTileMotion.kt` (`profileBoardGeometry`). */
export function computeProfileBoardGeometry(
  tiles: ProfileTile[],
  width: number,
  gap = 12,
  titleHeight = 36,
): ProfileBoardGeometry {
  const unit = Math.max(1, (width - gap * 3) / 4);
  const pitch = unit + gap;
  const { placed } = packProfileTiles(tiles);
  const rows = placed.reduce((acc, p) => Math.max(acc, p.row + p.tile.rows), 0);
  const tops: number[] = new Array(rows + 1).fill(0);

  const rowHeightForKind = (kind: ProfileTileKind) => {
    if (kind === 'TITLE') return titleHeight;
    if (kind === 'DIVIDER') return unit / 2;
    return unit;
  };

  for (let r = 0; r < rows; r++) {
    const sec = placed.find((p) => p.row === r && isSectionRowKind(p.tile.kind));
    tops[r + 1] = tops[r] + gap + (sec ? rowHeightForKind(sec.tile.kind) : unit);
  }

  const bounds: Record<string, TileRect> = {};
  for (const p of placed) {
    const left = pitch * p.col;
    const top = tops[p.row];
    const w = unit * p.tile.columns + gap * (p.tile.columns - 1);
    const h = isSectionRowKind(p.tile.kind)
      ? rowHeightForKind(p.tile.kind)
      : unit * p.tile.rows + gap * (p.tile.rows - 1);
    bounds[p.tile.id] = { left, top, width: w, height: h };
  }

  return {
    bounds,
    unit,
    gap,
    pitch,
    width,
    height: Math.max(0, (tops[rows] ?? 0) - gap),
    rowTops: tops,
    titleHeight,
  };
}

/** Exact settled-grid drop resolver matching `ProfileTileDrop.kt`. */
class ProfileTileDropResolver {
  private readonly tiles: ProfileTile[];
  private readonly id: string;
  private readonly geometry: ProfileBoardGeometry;
  private readonly moving: PlacedTile;
  private readonly marks: PlacedTile[];
  private readonly others: PlacedTile[];
  private readonly anchored: Map<string, ProfileTile>;

  constructor(tiles: ProfileTile[], id: string, geometry: ProfileBoardGeometry) {
    this.tiles = tiles;
    this.id = id;
    this.geometry = geometry;
    const placed = packProfileTiles(tiles).placed;
    this.moving = placed.find((p) => p.tile.id === id)!;
    this.marks = placed.filter((p) => isSectionRowKind(p.tile.kind));
    this.others = placed.filter((p) => p.tile.id !== id);
    this.anchored = new Map();
    for (const p of this.others) {
      this.anchored.set(
        p.tile.id,
        isSectionRowKind(p.tile.kind)
          ? p.tile
          : { ...p.tile, columnHint: p.col, rowHint: p.row - this.sectionStart(p.row) },
      );
    }
  }

  private sectionStart(row: number): number {
    let last = -1;
    for (const m of this.marks) {
      if (m.row < row && m.row > last) last = m.row;
    }
    return last + 1;
  }

  at(floating: TileRect): ProfileTile[] {
    const dragged = this.moving.tile;
    const floatCenterX = floating.left + floating.width / 2;
    const floatCenterY = floating.top + floating.height / 2;

    if (isSectionRowKind(dragged.kind)) {
      let best: PlacedTile | null = null;
      let bestDist = Infinity;
      for (const o of this.others) {
        const b = this.geometry.bounds[o.tile.id];
        if (!b) continue;
        const d = Math.abs(b.top + b.height / 2 - floatCenterY);
        if (d < bestDist) {
          bestDist = d;
          best = o;
        }
      }
      if (!best) return this.tiles;
      const sb = this.geometry.bounds[this.id];
      const startDist = sb ? Math.abs(sb.top + sb.height / 2 - floatCenterY) : Infinity;
      if (bestDist >= startDist) return this.tiles;
      return this.reordered(best.tile.id, dragged);
    }

    const column = Math.max(0, Math.min(4 - dragged.columns, Math.round(floating.left / this.geometry.pitch)));
    let row = 0;
    let bestRowDist = Infinity;
    for (let i = 0; i < this.geometry.rowTops.length; i++) {
      const d = Math.abs(this.geometry.rowTops[i] - floating.top);
      if (d < bestRowDist) {
        bestRowDist = d;
        row = i;
      }
    }
    if (row === this.moving.row && column === this.moving.col) return this.tiles;

    const overlap = this.others.filter(
      (p) =>
        column < p.col + p.tile.columns &&
        column + dragged.columns > p.col &&
        row < p.row + p.tile.rows &&
        row + dragged.rows > p.row,
    );

    const heading = overlap.find((p) => isSectionRowKind(p.tile.kind));
    if (heading) {
      return this.reordered(heading.tile.id, { ...dragged, columnHint: null, rowHint: null });
    }

    let occupiedTarget: PlacedTile | null = null;
    let occDist = Infinity;
    for (const o of overlap) {
      const b = this.geometry.bounds[o.tile.id];
      if (!b) continue;
      const dist = Math.hypot(b.left + b.width / 2 - floatCenterX, b.top + b.height / 2 - floatCenterY);
      if (dist < occDist) {
        occDist = dist;
        occupiedTarget = o;
      }
    }

    const targetRow = occupiedTarget ? occupiedTarget.row : row;
    const targetCol = occupiedTarget
      ? Math.min(4 - dragged.columns, occupiedTarget.col)
      : column;
    const before = this.marks.find((m) => m.row >= targetRow)?.tile.id ?? null;
    return this.placeFirstInSection(before, {
      ...dragged,
      columnHint: targetCol,
      rowHint: targetRow - this.sectionStart(targetRow),
    });
  }

  private placeFirstInSection(beforeId: string | null, tile: ProfileTile): ProfileTile[] {
    const result = this.tiles
      .filter((t) => t.id !== this.id)
      .map((t) => this.anchored.get(t.id) ?? t);
    let end = beforeId ? result.findIndex((t) => t.id === beforeId) : -1;
    if (end < 0) end = result.length;
    let start = 0;
    for (let i = end - 1; i >= 0; i--) {
      if (isSectionRowKind(result[i].kind)) {
        start = i + 1;
        break;
      }
    }
    result.splice(start, 0, tile);

    let startRow = 0;
    const repacked = packProfileTiles(result).placed.sort((a, b) =>
      a.row !== b.row ? a.row - b.row : a.col - b.col,
    );
    return repacked.map((p) => {
      if (isSectionRowKind(p.tile.kind)) {
        startRow = p.row + 1;
        return p.tile;
      }
      return { ...p.tile, columnHint: p.col, rowHint: p.row - startRow };
    });
  }

  private reordered(targetId: string, tile: ProfileTile): ProfileTile[] {
    const targetIndex = this.tiles.findIndex((t) => t.id === targetId);
    if (targetIndex < 0) return this.tiles;
    const rest = this.tiles.filter((t) => t.id !== this.id);
    rest.splice(Math.min(targetIndex, rest.length), 0, tile);
    return rest;
  }
}

// ---------------------------------------------------------------------------
// 2. Exact 1.0.2 QR Palette & Canvas (`ProfileQrPalette.kt` + `ProfileQrTile.kt`)
// ---------------------------------------------------------------------------

function parseCssColorRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
  const s = raw.trim();
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (h.length === 6) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
      ];
    }
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return fallback;
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

function blendRgb(
  a: [number, number, number],
  b: [number, number, number],
  ratio: number,
): [number, number, number] {
  const inv = 1 - ratio;
  return [a[0] * inv + b[0] * ratio, a[1] * inv + b[1] * ratio, a[2] * inv + b[2] * ratio];
}

function relLuminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const l1 = relLuminance(a);
  const l2 = relLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function computeProfileQrPalette(
  style: ProfileQrStyle = 'THEME',
  keepLight = false,
): { ink: string; paper: string } {
  const styles = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const surfaceRgb = parseCssColorRgb(styles?.getPropertyValue('--md-sys-color-surface') || '#f4fbfa', [244, 251, 250]);
  const primaryRgb = parseCssColorRgb(styles?.getPropertyValue('--md-sys-color-primary') || '#038387', [3, 131, 135]);
  const tileRgb = parseCssColorRgb(
    styles?.getPropertyValue('--md-sys-color-surface-container-high') || '#e3e9e9',
    [227, 233, 233],
  );
  const dark = relLuminance(surfaceRgb) < 0.45;
  const inverse = dark && !keepLight;

  if (style === 'INK') {
    return inverse ? { ink: '#FFFFFF', paper: '#000000' } : { ink: '#000000', paper: '#FFFFFF' };
  }
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  const paperRgb = dark && keepLight ? blendRgb(primaryRgb, white, 0.91) : tileRgb;
  const inkRgb = blendRgb(primaryRgb, inverse ? white : black, inverse ? 0.58 : 0.65);
  const monoRgb = inverse ? white : black;
  const finalInk = contrastRatio(inkRgb, paperRgb) >= 4.5 ? inkRgb : monoRgb;
  return { ink: rgbToHex(finalInk), paper: rgbToHex(paperRgb) };
}

function isQrDotAllowed(x: number, y: number, size: number): boolean {
  // Keep 7×7 corner finder patterns crisp squares like `ProfileQrCode.kt` (`qrDotAllowed`)
  const inTopLeft = x < 7 && y < 7;
  const inTopRight = x >= size - 7 && y < 7;
  const inBottomLeft = x < 7 && y >= size - 7;
  return !(inTopLeft || inTopRight || inBottomLeft);
}

/** Crisp pixel-aligned QR canvas supporting THEME / INK / DOTS and keepLight (`ProfileQrTile.kt`). */
export const QrCanvas: React.FC<{
  content: string;
  size?: number;
  styleMode?: ProfileQrStyle;
  keepLight?: boolean;
}> = ({ content, size = 160, styleMode = 'THEME', keepLight = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { persisted } = useApp();
  const { t } = useI18n();

  const palette = useMemo(
    () => computeProfileQrPalette(styleMode, keepLight),
    [styleMode, keepLight, persisted.theme.seed, persisted.theme.mode, persisted.theme.inkScreen, persisted.theme.deeperDark],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const text = (content || '').trim();
    if (!text) return;

    const dpr = Math.min(3, window.devicePixelRatio || 2);
    const px = Math.max(32, Math.round(size * dpr));
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const quiet = 1;
      const total = count + quiet * 2;
      const step = Math.floor(px / total);
      ctx.fillStyle = palette.paper;
      ctx.fillRect(0, 0, px, px);
      if (step < 1) return;

      const side = step * total;
      const ox = Math.floor((px - side) / 2);
      const oy = Math.floor((px - side) / 2);
      ctx.fillStyle = palette.ink;

      for (let y = 0; y < count; y++) {
        for (let x = 0; x < count; x++) {
          if (!qr.modules.get(x, y)) continue;
          const sx = ox + (x + quiet) * step;
          const sy = oy + (y + quiet) * step;
          if (styleMode === 'DOTS' && step >= 3 && isQrDotAllowed(x, y, count)) {
            ctx.beginPath();
            ctx.arc(sx + step / 2, sy + step / 2, step * 0.46, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillRect(sx, sy, step, step);
          }
        }
      }
    } catch {
      ctx.fillStyle = palette.paper;
      ctx.fillRect(0, 0, px, px);
    }
  }, [content, size, styleMode, palette]);

  if (!(content || '').trim()) {
    return (
      <div
        style={{
          width: size,
          height: size,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: palette.ink,
          fontSize: 12,
          fontWeight: 'var(--kigtts-weight-medium)',
        }}
      >
        {t('profile.qr', undefined, '二维码')}
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: size,
        height: size,
        display: 'block',
        flexShrink: 0,
      }}
    />
  );
};

// ---------------------------------------------------------------------------
// 3. Exact 1.0.2 Heading & Wave Divider (`ProfileHeadingTile.kt`)
// ---------------------------------------------------------------------------

function buildSineWavePath(width: number, cy: number, amplitude = 2.5, wavelength = 18): string {
  const safeW = Math.max(8, width);
  const steps = Math.max(16, Math.ceil(safeW / 2));
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * safeW;
    const y = cy + Math.sin((x / wavelength) * Math.PI * 2) * amplitude;
    d += i === 0 ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

const ProfileDividerStroke: React.FC<{ styleMode: ProfileDividerStyle }> = ({ styleMode }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(120);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setW(Math.max(12, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={boxRef} style={{ flex: 1, height: 12, minWidth: 16 }}>
      <svg width={w} height={12} viewBox={`0 0 ${w} 12`} style={{ display: 'block', overflow: 'visible' }}>
        {styleMode === 'WAVE' ? (
          <path
            d={buildSineWavePath(w, 6, 2.5, 18)}
            fill="none"
            stroke="var(--md-sys-color-outline)"
            strokeWidth={1.3}
            strokeLinecap="round"
          />
        ) : (
          <line
            x1={0}
            y1={6}
            x2={w}
            y2={6}
            stroke="var(--md-sys-color-outline)"
            strokeWidth={1.3}
            strokeLinecap="round"
          />
        )}
      </svg>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Reusable 16:9 Hero Business Card (`PersonalCardView.kt` + `PersonalCardOverlay.kt`)
// ---------------------------------------------------------------------------

export const PersonalCardHero: React.FC<{
  profile: PersonalProfile;
  editing?: boolean;
  onOpen?: () => void;
  onShare?: () => void;
  onEditInfo?: () => void;
  onEditBackground?: () => void;
  onSelectContact?: (c: ContactLink) => void;
}> = ({ profile, editing, onOpen, onShare, onEditInfo, onEditBackground, onSelectContact }) => {
  const { t } = useI18n();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bgUrl, setBgUrl] = useState<string | null>(null);

  useEffect(() => {
    let ok = true;
    getMediaObjectUrl(profile.avatarId).then((u) => ok && setAvatarUrl(u));
    return () => {
      ok = false;
    };
  }, [profile.avatarId]);

  useEffect(() => {
    let ok = true;
    if (profile.useSolidBackground) {
      setBgUrl(null);
      return;
    }
    if (profile.backgroundId) {
      getMediaObjectUrl(profile.backgroundId).then((u) => ok && setBgUrl(u));
    } else {
      setBgUrl('./assets/profile/default-bg.webp');
    }
    return () => {
      ok = false;
    };
  }, [profile.backgroundId, profile.useSolidBackground]);

  const isLightSolid = profile.useSolidBackground && hexLuminance(profile.backgroundColor) > 0.42;
  const ink = isLightSolid ? '#202020' : '#FFFFFF';
  const displayNickname = profile.nickname.trim() || t('profile.my_card', undefined, '我的名片');

  return (
    <div
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onClick={!editing ? onOpen : onEditBackground}
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio: '16 / 9',
        borderRadius: 24,
        overflow: 'hidden',
        background: profile.backgroundColor || '#245E63',
        color: ink,
        cursor: editing || onOpen ? 'pointer' : 'default',
        boxShadow: '0 4px 18px rgba(0,0,0,0.1)',
      }}
    >
      {bgUrl && (
        <img
          src={bgUrl}
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center bottom',
          }}
        />
      )}

      {!profile.useSolidBackground && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.04) 45%, rgba(0,0,0,0.48) 100%)',
          }}
        />
      )}

      {/* Top Row: Contacts or Edit Info + Share or Edit Background */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 8,
          right: 8,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          zIndex: 2,
        }}
      >
        {editing ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditInfo?.();
            }}
            style={{
              height: 36,
              padding: '0 14px',
              borderRadius: 999,
              background: 'rgba(0,0,0,0.36)',
              backdropFilter: 'blur(8px)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              fontWeight: 'var(--kigtts-weight-medium)',
            }}
          >
            <SymbolIcon name="contact_page" size={18} />
            <span>{t('accessibility.edit_profile', undefined, '编辑资料')}</span>
          </button>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            {profile.contacts.slice(0, 8).map((c) => {
              const plat = matchSocialPlatform(c.label, c.value);
              return (
                <button
                  key={c.id}
                  type="button"
                  title={`${c.label}: ${c.value}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectContact?.(c);
                  }}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: 'rgba(0,0,0,0.36)',
                    backdropFilter: 'blur(8px)',
                    color: '#fff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <RemixIcon iconKey={plat.iconKey} size={17} />
                </button>
              );
            })}
          </div>
        )}

        {editing ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditBackground?.();
            }}
            style={{
              height: 36,
              padding: '0 14px',
              borderRadius: 999,
              background: 'rgba(0,0,0,0.36)',
              backdropFilter: 'blur(8px)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              fontWeight: 'var(--kigtts-weight-medium)',
            }}
          >
            <SymbolIcon name="wallpaper" size={18} />
            <span>{t('profile.change_background', undefined, '更换背景')}</span>
          </button>
        ) : (
          onShare && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onShare();
              }}
              style={{
                height: 36,
                padding: '0 12px',
                borderRadius: 999,
                background: 'rgba(0,0,0,0.36)',
                backdropFilter: 'blur(8px)',
                color: '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                fontWeight: 'var(--kigtts-weight-medium)',
              }}
            >
              <SymbolIcon name="share" size={18} />
              <span>{t('action.share', undefined, '分享')}</span>
            </button>
          )
        )}
      </div>

      {/* Bottom Row: Avatar + Nickname + Bio */}
      <div
        onClick={
          editing
            ? (e) => {
                e.stopPropagation();
                onEditInfo?.();
              }
            : undefined
        }
        style={{
          position: 'absolute',
          left: 20,
          right: 20,
          bottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          zIndex: 2,
          cursor: editing ? 'pointer' : undefined,
        }}
      >
        <FramedAvatar
          src={avatarUrl}
          frameId={profile.avatarFrame || 'circle'}
          size={54}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 22,
              fontWeight: 'var(--kigtts-weight-semibold)',
              lineHeight: 1.25,
              textShadow: isLightSolid ? 'none' : '0 1.5px 4px rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displayNickname}
            </span>
            {editing && <SymbolIcon name="edit" size={18} />}
          </div>
          {profile.bio.trim() && (
            <div
              style={{
                fontSize: 14,
                opacity: 0.86,
                marginTop: 2,
                textShadow: isLightSolid ? 'none' : '0 1.5px 4px rgba(0,0,0,0.5)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
              }}
            >
              {profile.bio}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 5. Exact 1.0.2 4-Column Bento Tile Board (`ProfileTileBoard.kt` + Resize + Move)
// ---------------------------------------------------------------------------

export const ProfileTileBoardView: React.FC<{
  profile: PersonalProfile;
  editing?: boolean;
  onChangeTiles?: (tiles: ProfileTile[]) => void;
  onEditTile?: (tile: ProfileTile) => void;
  onDeleteTile?: (id: string) => void;
  onSelectContact?: (c: ContactLink) => void;
}> = ({ profile, editing = false, onChangeTiles, onEditTile, onDeleteTile, onSelectContact }) => {
  const { persisted, haptic } = useApp();
  const { t } = useI18n();
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [boardWidth, setBoardWidth] = useState(360);
  const [tileImages, setTileImages] = useState<Record<string, string>>({});
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [previewQr, setPreviewQr] = useState<ProfileTile | null>(null);

  // Active direct-manipulation rect (for live drag-move or corner-resize)
  const [activeGesture, setActiveGesture] = useState<{
    tileId: string;
    kind: 'MOVE' | 'RESIZE';
    rect: TileRect;
  } | null>(null);

  const tilesRef = useRef(profile.tiles);
  tilesRef.current = profile.tiles;
  const onChangeRef = useRef(onChangeTiles);
  onChangeRef.current = onChangeTiles;

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const update = () => setBoardWidth(Math.max(160, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [profile.tiles.length]);

  useEffect(() => {
    let ok = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const t of profile.tiles) {
        if (t.kind === 'IMAGE' && t.imageId) {
          const u = await getMediaObjectUrl(t.imageId);
          if (u) next[t.id] = u;
        }
      }
      if (ok) setTileImages(next);
    })();
    return () => {
      ok = false;
    };
  }, [profile.tiles]);

  const geometry = useMemo(
    () => computeProfileBoardGeometry(profile.tiles, boardWidth, 12, 36),
    [profile.tiles, boardWidth],
  );
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;

  // Compute live height so board grows smoothly while dragging/resizing past the bottom
  const liveBottom = activeGesture
    ? Math.max(geometry.height, activeGesture.rect.top + activeGesture.rect.height)
    : geometry.height;

  // Start corner resize (`ProfileTileResizeHandle.kt`)
  const beginResize = (e: React.PointerEvent, tile: ProfileTile) => {
    if (!editing || !onChangeRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const startRect = geometryRef.current.bounds[tile.id];
    if (!startRect) return;

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let lastCols = tile.columns;
    let lastRows = tile.rows;
    const maxR = maxTileRows(tile.kind);

    haptic(10);
    setActiveGesture({ tileId: tile.id, kind: 'RESIZE', rect: { ...startRect } });

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const g = geometryRef.current;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const width = Math.max(g.unit, Math.min(g.width, startRect.width + dx));
      const maxH = g.unit * maxR + g.gap * (maxR - 1);
      const height = Math.max(g.unit, Math.min(maxH, startRect.height + dy));
      const left = Math.min(startRect.left, g.width - width);
      setActiveGesture({
        tileId: tile.id,
        kind: 'RESIZE',
        rect: { left, top: startRect.top, width, height },
      });

      const cols = Math.max(1, Math.min(4, Math.round((width + g.gap) / g.pitch)));
      const rows = Math.max(1, Math.min(maxR, Math.round((height + g.gap) / g.pitch)));
      if (cols !== lastCols || rows !== lastRows) {
        lastCols = cols;
        lastRows = rows;
        haptic(10);
        onChangeRef.current?.(
          tilesRef.current.map((t) =>
            t.id === tile.id ? { ...t, columns: cols, rows } : t,
          ),
        );
      }
    };

    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setActiveGesture(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  // Pointer press on tile body: click (<6px move) edits; drag (>=6px move or 220ms hold) reorders via `ProfileTileDrop`
  const beginTilePointer = (e: React.PointerEvent, tile: ProfileTile) => {
    if (!editing || !onChangeRef.current) return;
    if (e.button !== 0) return;
    const startRect = geometryRef.current.bounds[tile.id];
    if (!startRect) return;

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const section = isSectionRowKind(tile.kind);
    let dragging = false;
    let current = tilesRef.current;
    let drop: ProfileTileDropResolver | null = null;
    let lastSwapY: number | null = null;
    const crossingGap = 14;

    const activateDrag = () => {
      if (dragging) return;
      dragging = true;
      current = tilesRef.current;
      drop = new ProfileTileDropResolver(current, tile.id, geometryRef.current);
      haptic(18);
      setActiveGesture({ tileId: tile.id, kind: 'MOVE', rect: { ...startRect } });
    };

    const holdTimer = window.setTimeout(activateDrag, 240);

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (Math.hypot(dx, dy) < 7) return;
        window.clearTimeout(holdTimer);
        activateDrag();
      }
      ev.preventDefault();
      const floating: TileRect = {
        left: section ? startRect.left : startRect.left + dx,
        top: startRect.top + dy,
        width: startRect.width,
        height: startRect.height,
      };
      setActiveGesture({ tileId: tile.id, kind: 'MOVE', rect: floating });

      const centerY = floating.top + floating.height / 2;
      if (section && lastSwapY !== null && Math.abs(centerY - lastSwapY) < crossingGap) {
        return;
      }
      const next = drop!.at(floating);
      if (next !== current) {
        current = next;
        if (section) lastSwapY = centerY;
        haptic(10);
        onChangeRef.current?.(next);
      }
    };

    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.clearTimeout(holdTimer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (dragging) {
        setActiveGesture(null);
      } else if (ev.type === 'pointerup') {
        onEditTile?.(tile);
      }
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  if (profile.tiles.length === 0) return null;

  return (
    <>
      <div
        ref={boardRef}
        data-testid="profile-tiles"
        data-theme-rev={`${persisted.theme.seed}-${persisted.theme.mode}-${persisted.theme.inkScreen}`}
        style={{
          position: 'relative',
          width: '100%',
          height: Math.max(36, Math.round(liveBottom)),
          transition: activeGesture ? 'none' : 'height 220ms cubic-bezier(0.4, 0, 0.2, 1)',
          userSelect: editing ? 'none' : undefined,
        }}
      >
        {profile.tiles.map((tile) => {
          const settled = geometry.bounds[tile.id];
          if (!settled) return null;
          const isActive = activeGesture?.tileId === tile.id;
          const rect = isActive ? activeGesture.rect : settled;
          const section = isSectionRowKind(tile.kind);
          const raised = isActive && !section;

          const resolvedContact: ContactLink | null =
            tile.kind === 'CONTACT'
              ? tile.social ||
                profile.contacts.find((c) => c.id === tile.contact || c.value === tile.contact) ||
                (tile.contact
                  ? { id: tile.id, label: tile.title || t('profile.tile_contact', undefined, '社媒'), value: tile.contact }
                  : null)
              : null;
          const plat = resolvedContact
            ? matchSocialPlatform(resolvedContact.label, resolvedContact.value)
            : null;
          const qrValue = (tile.text || tile.contact || '').trim();
          const linkUrl = (tile.text || tile.contact || '').trim();
          const qrPalette =
            tile.kind === 'QR'
              ? computeProfileQrPalette(tile.qrStyle || 'THEME', Boolean(tile.qrKeepLight))
              : null;

          const surfaceBg =
            section
              ? 'transparent'
              : tile.kind === 'QR' && qrPalette
              ? qrPalette.paper
              : 'var(--md-sys-color-surface-container-high)';

          const clickable =
            editing ||
            tile.kind === 'LINK' ||
            (tile.kind === 'IMAGE' && Boolean(tileImages[tile.id])) ||
            (tile.kind === 'QR' && Boolean(qrValue)) ||
            (tile.kind === 'CONTACT' && Boolean(resolvedContact));

          const hasIcon = tile.kind === 'CONTACT' || tile.kind === 'LINK';
          const mode =
            hasIcon && tile.columns === 1 && tile.rows === 1
              ? 0
              : tile.rows === 1
              ? 1
              : 2;
          const displayTitle =
            tile.title.trim() ||
            resolvedContact?.label ||
            (tile.kind === 'STATUS' ? t('profile.current_status', undefined, '当前状态') : '');
          const displayDetail =
            tile.kind === 'CONTACT'
              ? resolvedContact?.value || t('profile.contact_removed', undefined, '联系方式已移除')
              : tile.text || tile.contact || '';

          const qrInnerW = Math.max(24, rect.width - 16);
          const qrInnerH = Math.max(24, rect.height - 16);
          const qrEdge = Math.floor(Math.min(qrInnerW, qrInnerH));

          return (
            <div
              key={tile.id}
              data-testid={`profile-tile-${tile.id}`}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: Math.max(1, Math.round(rect.width)),
                height: Math.max(1, Math.round(rect.height)),
                transform: `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0)${
                  raised && activeGesture?.kind === 'MOVE' ? ' scale(1.015)' : ''
                }`,
                zIndex: isActive ? 12 : 1,
                transition: isActive
                  ? 'box-shadow 140ms ease'
                  : 'transform 220ms cubic-bezier(0.4, 0, 0.2, 1), width 220ms cubic-bezier(0.4, 0, 0.2, 1), height 220ms cubic-bezier(0.4, 0, 0.2, 1), box-shadow 140ms ease',
              }}
            >
              {/* Tile Surface */}
              <div
                role={!editing && clickable ? 'button' : undefined}
                tabIndex={!editing && clickable ? 0 : undefined}
                onPointerDown={editing ? (e) => beginTilePointer(e, tile) : undefined}
                onClick={
                  editing
                    ? undefined
                    : () => {
                        if (tile.kind === 'IMAGE' && tileImages[tile.id]) {
                          setPreviewImage({
                            url: tileImages[tile.id],
                            title: tile.title || t('media.kind_image', undefined, '图片'),
                          });
                        } else if (tile.kind === 'QR' && qrValue) {
                          setPreviewQr(tile);
                        } else if (tile.kind === 'LINK' && linkUrl) {
                          const url = /^https?:\/\//i.test(linkUrl) ? linkUrl : `https://${linkUrl}`;
                          window.open(url, '_blank', 'noopener,noreferrer');
                        } else if (tile.kind === 'CONTACT' && resolvedContact) {
                          onSelectContact?.(resolvedContact);
                        }
                      }
                }
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: section ? 4 : 28,
                  background: surfaceBg,
                  overflow: 'hidden',
                  boxShadow: raised ? '0 8px 24px rgba(0, 0, 0, 0.22)' : 'none',
                  cursor: editing ? (isActive ? 'grabbing' : 'grab') : clickable ? 'pointer' : 'default',
                  touchAction: editing ? 'none' : undefined,
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {tile.kind === 'QR' ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      padding: 8,
                      display: 'flex',
                      flexDirection:
                        tile.title.trim() && qrInnerW > qrInnerH + 12
                          ? 'row'
                          : tile.title.trim() && qrInnerH > qrInnerW + 12
                          ? 'column'
                          : 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {tile.title.trim() && qrInnerW > qrInnerH + 12 ? (
                      <>
                        <QrCanvas
                          content={qrValue}
                          size={qrEdge}
                          styleMode={tile.qrStyle || 'THEME'}
                          keepLight={Boolean(tile.qrKeepLight)}
                        />
                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: '0 8px',
                            color: qrPalette?.ink,
                            fontSize: 14,
                            fontWeight: 'var(--kigtts-weight-semibold)',
                            lineHeight: 1.3,
                            overflow: 'hidden',
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                          }}
                        >
                          {tile.title}
                        </div>
                      </>
                    ) : tile.title.trim() && qrInnerH > qrInnerW + 12 ? (
                      <>
                        <QrCanvas
                          content={qrValue}
                          size={qrEdge}
                          styleMode={tile.qrStyle || 'THEME'}
                          keepLight={Boolean(tile.qrKeepLight)}
                        />
                        <div
                          style={{
                            flex: 1,
                            width: '100%',
                            padding: 8,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            textAlign: 'center',
                            color: qrPalette?.ink,
                            fontSize: 14,
                            fontWeight: 'var(--kigtts-weight-semibold)',
                            lineHeight: 1.3,
                            overflow: 'hidden',
                          }}
                        >
                          {tile.title}
                        </div>
                      </>
                    ) : (
                      <QrCanvas
                        content={qrValue}
                        size={qrEdge}
                        styleMode={tile.qrStyle || 'THEME'}
                        keepLight={Boolean(tile.qrKeepLight)}
                      />
                    )}
                  </div>
                ) : tile.kind === 'IMAGE' && tileImages[tile.id] ? (
                  <img
                    src={tileImages[tile.id]}
                    alt={tile.title || t('media.kind_image', undefined, '图片')}
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : tile.kind === 'TITLE' ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      paddingLeft: editing ? 36 : 4,
                      paddingRight: 4,
                      paddingTop: 4,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 'var(--kigtts-weight-semibold)',
                        lineHeight: 1.3,
                        color: 'var(--md-sys-color-on-surface)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {tile.title || t('profile.group_heading', undefined, '分组标题')}
                    </div>
                  </div>
                ) : tile.kind === 'DIVIDER' ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      paddingLeft: editing ? 36 : 4,
                      paddingRight: 4,
                    }}
                  >
                    <ProfileDividerStroke styleMode={tile.dividerStyle || 'LINE'} />
                    {tile.title.trim() && (
                      <>
                        <span
                          style={{
                            fontSize: 16,
                            fontWeight: 'var(--kigtts-weight-semibold)',
                            color: 'var(--md-sys-color-on-surface)',
                            maxWidth: '56%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {tile.title}
                        </span>
                        <ProfileDividerStroke styleMode={tile.dividerStyle || 'LINE'} />
                      </>
                    )}
                  </div>
                ) : isTitleOnlyTextTile(tile) ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 21,
                        fontWeight: 'var(--kigtts-weight-semibold)',
                        lineHeight: 1.25,
                        color: 'var(--md-sys-color-on-surface)',
                        overflow: 'hidden',
                        display: '-webkit-box',
                        WebkitLineClamp: tile.rows * 2,
                        WebkitBoxOrient: 'vertical',
                      }}
                    >
                      {tile.title}
                    </div>
                  </div>
                ) : mode === 0 ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--md-sys-color-on-surface)',
                    }}
                  >
                    {tile.kind === 'CONTACT' && plat ? (
                      <RemixIcon iconKey={plat.iconKey} size={24} />
                    ) : (
                      <SymbolIcon name="link" size={24} />
                    )}
                  </div>
                ) : mode === 1 ? (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    {tile.kind === 'CONTACT' && plat && <RemixIcon iconKey={plat.iconKey} size={24} />}
                    {tile.kind === 'LINK' && <SymbolIcon name="link" size={24} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {displayTitle && (
                        <div
                          style={{
                            fontSize: 14,
                            fontWeight: 'var(--kigtts-weight-semibold)',
                            lineHeight: 1.3,
                            color: 'var(--md-sys-color-on-surface)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {displayTitle}
                        </div>
                      )}
                      {displayDetail && (
                        <div
                          style={{
                            fontSize: 12,
                            lineHeight: 1.35,
                            color: 'var(--md-sys-color-on-surface-variant)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {displayDetail}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      padding: 16,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      gap: 4,
                    }}
                  >
                    {tile.kind === 'CONTACT' && plat && <RemixIcon iconKey={plat.iconKey} size={28} />}
                    {tile.kind === 'LINK' && <SymbolIcon name="link" size={24} />}
                    {displayTitle && (
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 'var(--kigtts-weight-semibold)',
                          lineHeight: 1.3,
                          color: 'var(--md-sys-color-on-surface)',
                          overflow: 'hidden',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                        }}
                      >
                        {displayTitle}
                      </div>
                    )}
                    {displayDetail && (
                      <div
                        style={{
                          fontSize: 13.5,
                          lineHeight: 1.45,
                          color: 'var(--md-sys-color-on-surface-variant)',
                          whiteSpace: 'pre-wrap',
                          overflow: 'hidden',
                          display: '-webkit-box',
                          WebkitLineClamp: tile.rows * 2,
                          WebkitBoxOrient: 'vertical',
                        }}
                      >
                        {displayDetail}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Exact 1.0.2 Top-Left RemoveCircle Delete Button (`ProfileTileBoard.kt`) */}
              {editing && (
                <button
                  type="button"
                  title={t('profile.remove_tile', undefined, '移除磁贴')}
                  data-testid={`tile-remove-${tile.id}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteTile?.(tile.id);
                  }}
                  style={{
                    position: 'absolute',
                    top: section ? 2 : -6,
                    left: section ? 0 : -6,
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: 'transparent',
                    color: 'var(--md-sys-color-on-surface)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 4,
                    padding: 0,
                  }}
                >
                  <SymbolIcon
                    name="remove_circle"
                    size={22}
                    style={{
                      filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.22))',
                    }}
                  />
                </button>
              )}

              {/* Exact 1.0.2 Bottom-Right Curved Corner Resize Handle (`ProfileTileResizeHandle.kt`) */}
              {editing && !section && (
                <div
                  role="button"
                  aria-label={t('accessibility.resize_tile', undefined, '调整磁贴大小')}
                  data-testid={`tile-resize-${tile.id}`}
                  onPointerDown={(e) => beginResize(e, tile)}
                  style={{
                    position: 'absolute',
                    right: 0,
                    bottom: 0,
                    width: 44,
                    height: 44,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'nwse-resize',
                    touchAction: 'none',
                    zIndex: 4,
                  }}
                >
                  <svg width={22} height={22} viewBox="0 0 22 22" style={{ display: 'block' }}>
                    <path
                      d="M 4 19 Q 19 19 19 4"
                      fill="none"
                      stroke="var(--md-sys-color-on-surface-variant)"
                      strokeOpacity={0.65}
                      strokeWidth={4.5}
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Tap-to-preview Image Modal */}
      <ModalDialog
        open={previewImage !== null}
        title={previewImage?.title}
        onClose={() => setPreviewImage(null)}
        maxWidth={560}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setPreviewImage(null)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        {previewImage && (
          <img
            src={previewImage.url}
            alt={previewImage.title}
            style={{ width: '100%', maxHeight: '65vh', objectFit: 'contain', borderRadius: 16 }}
          />
        )}
      </ModalDialog>

      {/* Tap-to-preview QR Modal (`ProfileQrPreview.kt`) */}
      <ModalDialog
        open={previewQr !== null}
        title={previewQr?.title || t('profile.qr', undefined, '二维码')}
        onClose={() => setPreviewQr(null)}
        actions={
          <>
            <button
              type="button"
              className="m3e-btn m3e-btn-tonal"
              onClick={() => {
                const v = previewQr?.text || previewQr?.contact || '';
                if (v) navigator.clipboard?.writeText(v);
              }}
            >
              <SymbolIcon name="content_copy" size={18} />
              <span>{t('profile.copy_contents', undefined, '复制内容')}</span>
            </button>
            <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setPreviewQr(null)}>
              {t('action.close', undefined, '关闭')}
            </button>
          </>
        }
      >
        {previewQr && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '8px 0' }}>
            <div
              style={{
                padding: 14,
                borderRadius: 24,
                background: computeProfileQrPalette(previewQr.qrStyle || 'THEME', true).paper,
              }}
            >
              <QrCanvas
                content={previewQr.text || previewQr.contact || ''}
                size={220}
                styleMode={previewQr.qrStyle || 'THEME'}
                keepLight
              />
            </div>
            <div
              style={{
                fontSize: 13.5,
                color: 'var(--md-sys-color-on-surface-variant)',
                wordBreak: 'break-all',
                textAlign: 'center',
              }}
            >
              {previewQr.text || previewQr.contact}
            </div>
          </div>
        )}
      </ModalDialog>
    </>
  );
};

// ---------------------------------------------------------------------------
// 6. Contact Detail Dialog
// ---------------------------------------------------------------------------

export const ContactDetailDialog: React.FC<{
  contact: ContactLink | null;
  onClose: () => void;
}> = ({ contact, onClose }) => {
  const { showToast } = useApp();
  const { t } = useI18n();
  if (!contact) return null;
  const plat = matchSocialPlatform(contact.label, contact.value);
  const platLabel = plat.i18nKey ? t(plat.i18nKey, undefined, plat.label) : plat.label;
  return (
    <ModalDialog
      open
      title={contact.label || platLabel}
      onClose={onClose}
      actions={
        <>
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            onClick={() => {
              navigator.clipboard?.writeText(contact.value);
              showToast(t('profile.contact_copied', undefined, '已复制联系方式'));
            }}
          >
            <SymbolIcon name="content_copy" size={18} />
            <span>{t('action.copy', undefined, '复制')}</span>
          </button>
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={onClose}>
            {t('action.close', undefined, '关闭')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '8px 0' }}>
        <div style={{ padding: 12, borderRadius: 20, background: '#FFFFFF' }}>
          <QrCanvas content={contact.qrContent || contact.value} size={184} styleMode="INK" keepLight />
        </div>
        <div style={{ fontSize: 15.5, fontWeight: 'var(--kigtts-weight-semibold)', wordBreak: 'break-all', textAlign: 'center' }}>
          {contact.value}
        </div>
      </div>
    </ModalDialog>
  );
};

// ---------------------------------------------------------------------------
// 7. Clean Empty Default Profile (Exact 1.0.2 `PersonalProfile.kt`)
// ---------------------------------------------------------------------------

export function createDefaultProfile(): PersonalProfile {
  return {
    id: `card_${Date.now()}`,
    nickname: '',
    bio: '',
    avatarId: null,
    avatarFrame: 'circle',
    backgroundId: null,
    backgroundColor: '#245E63',
    useSolidBackground: false,
    tags: [],
    contacts: [],
    tiles: [],
    updatedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 8. PersonalCardScreen (with Native 1.0.2 PNG kiGT / GrayCode / MHTML / JSON Export & Import)
// ---------------------------------------------------------------------------

const SOURCE_KIND_KEYS: Record<'mhtml' | 'png-kigt' | 'graycode' | 'json', { key?: string; fallback: string }> = {
  mhtml: { key: 'profile.source.mhtml', fallback: '离线名片' },
  'png-kigt': { key: 'profile.source.png_kigt', fallback: '长图源数据' },
  graycode: { key: 'profile.source.graycode', fallback: '长图还原码' },
  json: { fallback: 'JSON' },
};

function triggerBlobDownload(bytes: Uint8Array | BlobPart, mime: string, filename: string) {
  const blob =
    bytes instanceof Uint8Array
      ? new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
          type: mime,
        })
      : new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const PersonalCardScreen: React.FC = () => {
  const { persisted, updatePersisted, navigateBack, showToast } = useApp();
  const { t } = useI18n();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<PersonalProfile | null>(persisted.profile);
  const [infoDialog, setInfoDialog] = useState(false);
  const [bgDialog, setBgDialog] = useState(false);
  const [bgColorPicker, setBgColorPicker] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [tileDraft, setTileDraft] = useState<ProfileTile | null>(null);
  const [isNewTile, setIsNewTile] = useState(false);
  const [viewContact, setViewContact] = useState<ContactLink | null>(null);
  const [shareDialog, setShareDialog] = useState(false);
  const [exportingBusy, setExportingBusy] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(persisted.profile);
  }, [persisted.profile, editing]);

  const current = editing ? draft : persisted.profile;

  const beginCreateOrEdit = () => {
    if (!persisted.profile) {
      const fresh = createDefaultProfile();
      updatePersisted((p) => ({ ...p, profile: fresh }));
      setDraft(fresh);
      setEditing(true);
    } else {
      setDraft({ ...persisted.profile });
      setEditing(true);
    }
  };

  const commitEdit = () => {
    if (draft) {
      updatePersisted((p) => ({ ...p, profile: { ...draft, updatedAt: Date.now() } }));
      showToast(t('profile.saved_toast', undefined, '个人名片已保存'));
    }
    setEditing(false);
  };

  const handleImportProfileFile = async (file: File) => {
    try {
      const { profile, sourceKind } = await importAnyProfileFile(file);
      updatePersisted((p) => ({ ...p, profile }));
      setDraft(profile);
      setEditing(false);
      setShareDialog(false);
      const srcMeta = SOURCE_KIND_KEYS[sourceKind];
      const srcLabel = srcMeta.key ? t(srcMeta.key, undefined, srcMeta.fallback) : srcMeta.fallback;
      showToast(t('profile.imported_own', { source: srcLabel }, `已导入个人名片（${srcLabel}）`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('profile.parse_failed', undefined, '无法解析名片文件'));
    }
  };

  const handleShareLink = () => {
    if (!current) return;
    const lite: PersonalProfile = {
      ...current,
      avatarId: null,
      backgroundId: null,
      tiles: current.tiles.map((ti) => ({ ...ti, imageId: undefined })),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(lite));
    let bin = '';
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    const url = `${window.location.origin}${window.location.pathname}#card=${encodeURIComponent(btoa(bin))}`;
    navigator.clipboard?.writeText(url);
    showToast(t('profile.link_copied', undefined, '名片分享链接已复制！对方打开即可一键收藏'));
  };

  const handleExportNativeLongPng = async () => {
    if (!current || exportingBusy) return;
    setExportingBusy(true);
    try {
      const pngBytes = await exportProfileLongPngBytes(current, true);
      const safeName = (current.nickname.trim() || 'kigtts-profile').replace(/[\\/:*?"<>|]/g, '_');
      triggerBlobDownload(pngBytes, 'image/png', `${safeName}.png`);
      setShareDialog(false);
      showToast(t('profile.long_saved', undefined, '名片长图已保存'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('profile.long_failed', undefined, '长图导出失败'));
    } finally {
      setExportingBusy(false);
    }
  };

  const handleExportMhtml = async () => {
    if (!current || exportingBusy) return;
    setExportingBusy(true);
    try {
      const mhtmlBytes = await buildProfileMhtmlBytes(current);
      const safeName = (current.nickname.trim() || 'kigtts-profile').replace(/[\\/:*?"<>|]/g, '_');
      triggerBlobDownload(mhtmlBytes, 'multipart/related', `${safeName}.mhtml`);
      setShareDialog(false);
      showToast(t('profile.mhtml_exported', undefined, '离线名片已导出'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('profile.mhtml_failed', undefined, 'MHTML 导出失败'));
    } finally {
      setExportingBusy(false);
    }
  };

  return (
    <PageScaffold
      title={t('nav.profile', undefined, '个人名片')}
      onBack={() => {
        if (editing) commitEdit();
        else navigateBack();
      }}
      actions={
        <>
          {!editing && (
            <label
              className="plain-icon-btn"
              title={t('profile.import_card_btn', undefined, '导入名片 (.png / .jpg / .mhtml / .json)')}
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
                  if (f) handleImportProfileFile(f);
                }}
              />
            </label>
          )}
          {current && !editing && (
            <button
              type="button"
              className="plain-icon-btn"
              title={t('profile.export_share_btn', undefined, '导出与分享名片')}
              onClick={() => setShareDialog(true)}
            >
              <SymbolIcon name="share" size={22} />
            </button>
          )}
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            style={{ minHeight: 38, padding: '0 14px' }}
            onClick={() => (editing ? commitEdit() : beginCreateOrEdit())}
          >
            <SymbolIcon name={editing ? 'check' : 'edit'} size={18} />
            <span>
              {editing
                ? t('action.done', undefined, '完成')
                : current
                  ? t('action.edit', undefined, '编辑')
                  : t('profile.action_create', undefined, '创建')}
            </span>
          </button>
        </>
      }
    >
      {!current ? (
        <div
          style={{
            padding: 36,
            borderRadius: 'var(--kigtts-corner)',
            background: 'var(--md-sys-color-surface-container)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <SymbolIcon name="badge" size={48} style={{ color: 'var(--md-sys-color-primary)' }} />
          <div style={{ fontSize: 17, fontWeight: 'var(--kigtts-weight-semibold)' }}>
            {t('profile.empty_own_title', undefined, '还没有个人名片')}
          </div>
          <div style={{ fontSize: 13.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('profile.empty_own_hint', undefined, '新建名片，或导入离线网页 / 名片长图')}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button type="button" className="m3e-btn m3e-btn-filled" onClick={beginCreateOrEdit}>
              <SymbolIcon name="add" size={20} />
              <span>{t('profile.new_card', undefined, '新建名片')}</span>
            </button>
            <label className="m3e-btn m3e-btn-tonal" style={{ cursor: 'pointer' }}>
              <SymbolIcon name="upload_file" size={18} />
              <span>{t('profile.import', undefined, '导入离线名片')}</span>
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.mhtml,.mht,.json,image/*,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) handleImportProfileFile(f);
                }}
              />
            </label>
          </div>
        </div>
      ) : (
        <>
          <PersonalCardHero
            profile={current}
            editing={editing}
            onShare={() => setShareDialog(true)}
            onEditInfo={() => setInfoDialog(true)}
            onEditBackground={() => setBgDialog(true)}
            onSelectContact={setViewContact}
          />

          {/* Tags row */}
          {(current.tags.length > 0 || editing) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {current.tags.map((tag) => (
                <span
                  key={tag}
                  style={{
                    padding: '6px 13px',
                    borderRadius: 999,
                    background: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                    fontSize: 13,
                    fontWeight: 'var(--kigtts-weight-medium)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span>{tag}</span>
                  {editing && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => (d ? { ...d, tags: d.tags.filter((x) => x !== tag) } : null))
                      }
                      style={{ display: 'inline-flex' }}
                    >
                      <SymbolIcon name="close" size={14} />
                    </button>
                  )}
                </span>
              ))}
              {editing && (
                <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="m3e-input"
                    style={{ width: 120, padding: '6px 12px', fontSize: 13, borderRadius: 999 }}
                    placeholder={t('profile.add_tag_placeholder', undefined, '添加标签…')}
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && tagInput.trim()) {
                        const val = tagInput.trim().slice(0, 20);
                        setDraft((d) =>
                          d && !d.tags.includes(val) ? { ...d, tags: [...d.tags, val] } : d,
                        );
                        setTagInput('');
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="m3e-btn m3e-btn-tonal"
                    style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                    onClick={() => {
                      const val = tagInput.trim().slice(0, 20);
                      if (!val) return;
                      setDraft((d) =>
                        d && !d.tags.includes(val) ? { ...d, tags: [...d.tags, val] } : d,
                      );
                      setTagInput('');
                    }}
                  >
                    {t('common.add', undefined, '添加')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 4-column Bento Tile Board */}
          <ProfileTileBoardView
            profile={current}
            editing={editing}
            onChangeTiles={(tiles) => setDraft((d) => (d ? { ...d, tiles } : null))}
            onEditTile={(ti) => {
              setIsNewTile(false);
              setTileDraft({ ...ti });
            }}
            onDeleteTile={(id) =>
              setDraft((d) => (d ? { ...d, tiles: d.tiles.filter((x) => x.id !== id) } : null))
            }
            onSelectContact={setViewContact}
          />

          {editing && (
            <button
              type="button"
              className="m3e-btn m3e-btn-outlined"
              style={{ width: '100%' }}
              onClick={() => {
                setIsNewTile(true);
                setTileDraft({
                  id: `tile_${Date.now()}`,
                  kind: 'TEXT',
                  title: '',
                  text: '',
                  contact: '',
                  columns: 2,
                  rows: 1,
                  qrStyle: 'THEME',
                  qrKeepLight: false,
                  dividerStyle: 'LINE',
                });
              }}
            >
              <SymbolIcon name="add" size={20} />
              <span>{t('profile.add_tile_btn', undefined, '添加名片磁贴')}</span>
            </button>
          )}
        </>
      )}

      {/* Edit Personal Info & Contacts Dialog */}
      <ModalDialog
        open={infoDialog && Boolean(draft)}
        title={t('profile.edit_profile_title', undefined, '编辑名片资料')}
        onClose={() => setInfoDialog(false)}
        maxWidth={500}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setInfoDialog(false)}>
            {t('action.done', undefined, '完成')}
          </button>
        }
      >
        {draft && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <label className="m3e-btn m3e-btn-tonal" style={{ cursor: 'pointer' }}>
                <SymbolIcon name="upload" size={18} />
                <span>{t('profile.upload_avatar', undefined, '上传头像')}</span>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const rec = await saveMediaBlob(f, 'IMAGE', f.name);
                    setDraft((d) => (d ? { ...d, avatarId: rec.id } : null));
                  }}
                />
              </label>
              {draft.avatarId && (
                <button
                  type="button"
                  className="m3e-btn m3e-btn-text"
                  onClick={() => setDraft((d) => (d ? { ...d, avatarId: null } : null))}
                >
                  {t('profile.remove_avatar', undefined, '移除头像')}
                </button>
              )}
            </div>

            <div style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)' }}>
              {t('profile.avatar_frame_shape', undefined, '头像框形状')}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {AVATAR_FRAMES.map((fr) => {
                const active = (draft.avatarFrame || 'circle') === fr.id;
                return (
                  <button
                    key={fr.id}
                    type="button"
                    onClick={() => setDraft((d) => (d ? { ...d, avatarFrame: fr.id } : null))}
                    style={{
                      padding: '6px 11px',
                      borderRadius: 999,
                      fontSize: 12.5,
                      background: active
                        ? 'var(--md-sys-color-primary)'
                        : 'var(--md-sys-color-surface-container-low)',
                      color: active
                        ? 'var(--md-sys-color-on-primary)'
                        : 'var(--md-sys-color-on-surface)',
                    }}
                  >
                    {t(fr.i18nKey, undefined, fr.label)}
                  </button>
                );
              })}
            </div>

            <input
              className="m3e-input"
              placeholder={t('profile.nickname', undefined, '昵称')}
              value={draft.nickname}
              onChange={(e) => setDraft((d) => (d ? { ...d, nickname: e.target.value } : null))}
            />
            <textarea
              className="m3e-textarea"
              rows={2}
              placeholder={t('profile.bio_placeholder', undefined, '个人简介（可选）')}
              value={draft.bio}
              onChange={(e) => setDraft((d) => (d ? { ...d, bio: e.target.value } : null))}
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
              <span style={{ fontSize: 13.5, fontWeight: 'var(--kigtts-weight-semibold)' }}>
                {t('profile.social_contacts', undefined, '社媒与联系方式')}
              </span>
              <button
                type="button"
                className="m3e-btn m3e-btn-text"
                onClick={() =>
                  setDraft((d) =>
                    d
                      ? {
                          ...d,
                          contacts: [
                            ...d.contacts,
                            { id: `c_${Date.now()}`, label: 'QQ', value: '' },
                          ],
                        }
                      : null,
                  )
                }
              >
                {t('profile.add_account', undefined, '+ 添加账号')}
              </button>
            </div>
            {draft.contacts.map((c) => (
              <div key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  className="m3e-select"
                  style={{ width: 124 }}
                  value={c.label}
                  onChange={(e) =>
                    setDraft((d) =>
                      d
                        ? {
                            ...d,
                            contacts: d.contacts.map((x) =>
                              x.id === c.id ? { ...x, label: e.target.value } : x,
                            ),
                          }
                        : null,
                    )
                  }
                >
                  {SOCIAL_PLATFORMS.map((sp) => (
                    <option key={sp.id} value={sp.label}>
                      {sp.i18nKey ? t(sp.i18nKey, undefined, sp.label) : sp.label}
                    </option>
                  ))}
                </select>
                <input
                  className="m3e-input"
                  placeholder={t('profile.account_placeholder', undefined, '账号 / 链接')}
                  value={c.value}
                  onChange={(e) =>
                    setDraft((d) =>
                      d
                        ? {
                            ...d,
                            contacts: d.contacts.map((x) =>
                              x.id === c.id ? { ...x, value: e.target.value } : x,
                            ),
                          }
                        : null,
                    )
                  }
                />
                <button
                  type="button"
                  className="plain-icon-btn"
                  style={{ width: 34, height: 34, color: 'var(--md-sys-color-error)' }}
                  onClick={() =>
                    setDraft((d) =>
                      d ? { ...d, contacts: d.contacts.filter((x) => x.id !== c.id) } : null,
                    )
                  }
                >
                  <SymbolIcon name="delete_outline" size={18} />
                </button>
              </div>
            ))}
          </>
        )}
      </ModalDialog>

      {/* Edit Card Background Dialog */}
      <ModalDialog
        open={bgDialog && Boolean(draft)}
        title={t('profile.cover_bg_title', undefined, '名片封面背景')}
        onClose={() => setBgDialog(false)}
        actions={
          <button type="button" className="m3e-btn m3e-btn-filled" onClick={() => setBgDialog(false)}>
            {t('action.done', undefined, '完成')}
          </button>
        }
      >
        {draft && (
          <>
            <label className="m3e-btn m3e-btn-tonal" style={{ cursor: 'pointer' }}>
              <SymbolIcon name="image" size={18} />
              <span>{t('profile.upload_cover', undefined, '上传自定义封面图')}</span>
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const rec = await saveMediaBlob(f, 'IMAGE', f.name);
                  setDraft((d) =>
                    d ? { ...d, backgroundId: rec.id, useSolidBackground: false } : null,
                  );
                }}
              />
            </label>
            <button
              type="button"
              className="m3e-btn m3e-btn-outlined"
              onClick={() =>
                setDraft((d) => (d ? { ...d, backgroundId: null, useSolidBackground: false } : null))
              }
            >
              {t('profile.reset_cover', undefined, '恢复默认背景图')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-outlined"
              onClick={() => setBgColorPicker(true)}
            >
              {t('profile.solid_bg', { color: draft.backgroundColor }, `使用纯色背景 (${draft.backgroundColor})`)}
            </button>
          </>
        )}
      </ModalDialog>

      <ColorPickerModal
        open={bgColorPicker && Boolean(draft)}
        title={t('profile.choose_solid_bg', undefined, '选择纯色背景')}
        value={draft?.backgroundColor || '#245E63'}
        onConfirm={(hex) => {
          setDraft((d) => (d ? { ...d, backgroundColor: hex, useSolidBackground: true } : null));
          setBgColorPicker(false);
        }}
        onClose={() => setBgColorPicker(false)}
      />

      {/* Tile Editor Modal */}
      <ModalDialog
        open={tileDraft !== null}
        title={
          isNewTile
            ? t('profile.add_tile_btn', undefined, '添加名片磁贴')
            : t('profile.edit_tile_title', undefined, '编辑名片磁贴')
        }
        onClose={() => setTileDraft(null)}
        maxWidth={480}
        actions={
          <>
            <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setTileDraft(null)}>
              {t('action.cancel', undefined, '取消')}
            </button>
            <button
              type="button"
              className="m3e-btn m3e-btn-filled"
              onClick={() => {
                if (!tileDraft || !draft) return;
                const normalized: ProfileTile = {
                  ...tileDraft,
                  columns: isSectionRowKind(tileDraft.kind)
                    ? 4
                    : Math.max(1, Math.min(4, tileDraft.columns)),
                  rows: isSectionRowKind(tileDraft.kind)
                    ? 1
                    : Math.max(1, Math.min(maxTileRows(tileDraft.kind), tileDraft.rows)),
                };
                setDraft((d) => {
                  if (!d) return null;
                  const tiles = isNewTile
                    ? [...d.tiles, normalized]
                    : d.tiles.map((x) => (x.id === normalized.id ? normalized : x));
                  return { ...d, tiles };
                });
                setTileDraft(null);
              }}
            >
              {t('action.save', undefined, '保存')}
            </button>
          </>
        }
      >
        {tileDraft && (
          <>
            <label style={{ fontSize: 13, fontWeight: 'var(--kigtts-weight-semibold)' }}>
              {t('profile.tile_type', undefined, '磁贴类型')}
            </label>
            <select
              className="m3e-select"
              value={tileDraft.kind}
              onChange={(e) => {
                const nextKind = e.target.value as ProfileTileKind;
                setTileDraft({
                  ...tileDraft,
                  kind: nextKind,
                  columns: isSectionRowKind(nextKind) ? 4 : nextKind === 'QR' ? 2 : tileDraft.columns,
                  rows: isSectionRowKind(nextKind)
                    ? 1
                    : nextKind === 'QR'
                    ? Math.max(2, tileDraft.rows)
                    : Math.min(maxTileRows(nextKind), tileDraft.rows),
                });
              }}
            >
              <option value="TEXT">{t('profile.tile_kind.text', undefined, '文字卡片')}</option>
              <option value="STATUS">{t('profile.tile_kind.status', undefined, '状态标签')}</option>
              <option value="CONTACT">{t('profile.tile_kind.contact', undefined, '社媒名片')}</option>
              <option value="LINK">{t('profile.tile_kind.link', undefined, '网页链接')}</option>
              <option value="QR">{t('profile.qr', undefined, '二维码')}</option>
              <option value="IMAGE">{t('profile.tile_image', undefined, '图片 / GIF')}</option>
              <option value="TITLE">{t('profile.group_heading', undefined, '分组标题')}</option>
              <option value="DIVIDER">{t('profile.tile_divider', undefined, '分隔线')}</option>
            </select>

            <input
              className="m3e-input"
              placeholder={
                tileDraft.kind === 'DIVIDER'
                  ? t('profile.tile_divider_placeholder', undefined, '分隔线文字（可选）')
                  : t('profile.tile_title', undefined, '标题')
              }
              value={tileDraft.title}
              onChange={(e) => setTileDraft({ ...tileDraft, title: e.target.value })}
            />

            {(tileDraft.kind === 'TEXT' || tileDraft.kind === 'STATUS') && (
              <textarea
                className="m3e-textarea"
                rows={3}
                placeholder={t('profile.tile_body_placeholder', undefined, '正文内容（留空则显示大标题卡片）')}
                value={tileDraft.text}
                onChange={(e) => setTileDraft({ ...tileDraft, text: e.target.value })}
              />
            )}

            {(tileDraft.kind === 'LINK' || tileDraft.kind === 'QR') && (
              <input
                className="m3e-input"
                placeholder={
                  tileDraft.kind === 'QR'
                    ? t('profile.tile_qr_placeholder', undefined, '二维码内容（网址 / 账号 / 文字）')
                    : 'https://...'
                }
                value={tileDraft.text || tileDraft.contact}
                onChange={(e) =>
                  setTileDraft({ ...tileDraft, text: e.target.value, contact: e.target.value })
                }
              />
            )}

            {tileDraft.kind === 'CONTACT' && (
              <input
                className="m3e-input"
                placeholder={t('profile.tile_contact_placeholder', undefined, '账号或主页地址')}
                value={tileDraft.contact}
                onChange={(e) =>
                  setTileDraft({
                    ...tileDraft,
                    contact: e.target.value,
                    social: {
                      id: tileDraft.id,
                      label: tileDraft.title || t('profile.tile_contact', undefined, '社媒'),
                      value: e.target.value,
                    },
                  })
                }
              />
            )}

            {tileDraft.kind === 'QR' && (
              <>
                <SegmentedChoice<ProfileQrStyle>
                  value={tileDraft.qrStyle || 'THEME'}
                  onChange={(s) => setTileDraft({ ...tileDraft, qrStyle: s })}
                  options={[
                    { value: 'THEME', label: t('appearance.custom_seed', undefined, '主题色') },
                    { value: 'INK', label: t('profile.qr_ink', undefined, '黑白') },
                    { value: 'DOTS', label: t('profile.qr_dots', undefined, '圆点') },
                  ]}
                />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setTileDraft({ ...tileDraft, qrKeepLight: !tileDraft.qrKeepLight })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTileDraft({ ...tileDraft, qrKeepLight: !tileDraft.qrKeepLight });
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '4px 2px',
                    fontSize: 13.5,
                    cursor: 'pointer',
                  }}
                >
                  <M3Checkbox
                    checked={Boolean(tileDraft.qrKeepLight)}
                    ariaLabel={t('profile.qr_keep_light_aria', undefined, '深色模式下保持浅色底')}
                    onChange={(next) => setTileDraft({ ...tileDraft, qrKeepLight: next })}
                  />
                  <span>{t('profile.qr_keep_light_label', undefined, '深色模式下保持浅色底（更易扫码）')}</span>
                </div>
              </>
            )}

            {tileDraft.kind === 'DIVIDER' && (
              <SegmentedChoice<ProfileDividerStyle>
                value={tileDraft.dividerStyle || 'LINE'}
                onChange={(s) => setTileDraft({ ...tileDraft, dividerStyle: s })}
                options={[
                  { value: 'LINE', label: t('profile.divider_line', undefined, '直线') },
                  { value: 'WAVE', label: t('profile.divider_wave', undefined, '波浪线') },
                ]}
              />
            )}

            {tileDraft.kind === 'IMAGE' && (
              <label className="m3e-btn m3e-btn-tonal" style={{ cursor: 'pointer' }}>
                <SymbolIcon name="upload" size={18} />
                <span>
                  {tileDraft.imageId
                    ? t('profile.replace_image_gif', undefined, '更换图片 / GIF')
                    : t('profile.pick_image_gif', undefined, '选择图片 / GIF')}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const rec = await saveMediaBlob(f, 'IMAGE', f.name);
                    setTileDraft((t0) => (t0 ? { ...t0, imageId: rec.id } : null));
                  }}
                />
              </label>
            )}

            {!isSectionRowKind(tileDraft.kind) && (
              <div style={{ display: 'flex', gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: 12.5 }}>{t('profile.tile_width', undefined, '宽度（1–4 列）')}</label>
                  <select
                    className="m3e-select"
                    value={tileDraft.columns}
                    onChange={(e) =>
                      setTileDraft({ ...tileDraft, columns: Number(e.target.value) })
                    }
                  >
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {t('profile.tile_cols', { n }, `${n} 列`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ fontSize: 12.5 }}>
                    {t('profile.tile_height', { max: maxTileRows(tileDraft.kind) }, `高度（1–${maxTileRows(tileDraft.kind)} 行）`)}
                  </label>
                  <select
                    className="m3e-select"
                    value={tileDraft.rows}
                    onChange={(e) =>
                      setTileDraft({ ...tileDraft, rows: Number(e.target.value) })
                    }
                  >
                    {Array.from({ length: maxTileRows(tileDraft.kind) }, (_, i) => i + 1).map(
                      (n) => (
                        <option key={n} value={n}>
                          {t('profile.tile_rows', { n }, `${n} 行`)}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>
            )}
          </>
        )}
      </ModalDialog>

      {/* Export / Share / Import Dialog */}
      <ModalDialog
        open={shareDialog}
        title={t('profile.share', undefined, '分享名片')}
        onClose={() => setShareDialog(false)}
        actions={
          <button type="button" className="m3e-btn m3e-btn-text" onClick={() => setShareDialog(false)}>
            {t('action.close', undefined, '关闭')}
          </button>
        }
      >
        <button
          type="button"
          className="m3e-btn m3e-btn-filled"
          disabled={exportingBusy}
          style={{ width: '100%' }}
          onClick={handleExportNativeLongPng}
        >
          <SymbolIcon name="image" size={20} />
          <span>
            {exportingBusy
              ? t('profile.generating', undefined, '生成中…')
              : t('profile.save_long_png', undefined, '保存长图 (PNG)')}
          </span>
        </button>
        <button
          type="button"
          className="m3e-btn m3e-btn-tonal"
          disabled={exportingBusy}
          style={{ width: '100%' }}
          onClick={handleExportMhtml}
        >
          <SymbolIcon name="description" size={20} />
          <span>{t('profile.export_mhtml', undefined, '离线网页 (.mhtml)')}</span>
        </button>
        <button
          type="button"
          className="m3e-btn m3e-btn-outlined"
          style={{ width: '100%' }}
          onClick={() => {
            setShareDialog(false);
            handleShareLink();
          }}
        >
          <SymbolIcon name="link" size={20} />
          <span>{t('profile.copy_share_link', undefined, '复制分享链接')}</span>
        </button>
        <button
          type="button"
          className="m3e-btn m3e-btn-outlined"
          style={{ width: '100%' }}
          onClick={() => {
            if (!current) return;
            const safeName = (current.nickname.trim() || 'kigtts-profile').replace(/[\\/:*?"<>|]/g, '_');
            triggerBlobDownload(JSON.stringify(current, null, 2), 'application/json', `${safeName}.json`);
            setShareDialog(false);
            showToast(t('profile.json_exported', undefined, '名片 JSON 已导出'));
          }}
        >
          <SymbolIcon name="download" size={20} />
          <span>{t('profile.export_json', undefined, '导出 JSON')}</span>
        </button>
        <label className="m3e-btn m3e-btn-text" style={{ width: '100%', cursor: 'pointer' }}>
          <SymbolIcon name="upload_file" size={20} />
          <span>{t('profile.import', undefined, '导入离线名片')}</span>
          <input
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.mhtml,.mht,.json,image/*,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleImportProfileFile(f);
            }}
          />
        </label>
      </ModalDialog>

      <ContactDetailDialog contact={viewContact} onClose={() => setViewContact(null)} />
    </PageScaffold>
  );
};
