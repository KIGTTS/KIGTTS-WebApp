import type { PhotoFilterId, PolaroidFormat, PolaroidFrameKey } from '../types/app';
import { applyCubeLutToImageData, getPresetCubeLut, type CubeLut } from '../utils/cubeLut';

export interface PresetDefinition {
  id: string;
  icon: string;
  entries: string[];
}

// Exact 9 preset groups (51 phrases) from KIGTTS 1.0.2 QuickTextPresets.kt
export const QUICK_TEXT_PRESET_DEFS: PresetDefinition[] = [
  { id: 'general', icon: 'chat', entries: ['thanks', 'cant_talk', 'wait', 'make_room', 'cant_hear', 'loud', 'photos', 'contacts', 'bye'] },
  { id: 'urgent', icon: 'warning', entries: ['remove_head', 'get_out', 'stuck', 'heatstroke', 'medical', 'clear_way', 'lost_friend', 'dont_pull'] },
  { id: 'visitors', icon: 'emoji_people', entries: ['human', 'ready', 'no_photo', 'secret', 'kig', 'no_touch', 'keep_head_on'] },
  { id: 'event', icon: 'groups', entries: ['go_play', 'take_break', 'go_back', 'this_way', 'waiting', 'starting'] },
  { id: 'photo', icon: 'photo_camera', entries: ['pose', 'another', 'done', 'cute', 'accurate'] },
  { id: 'body', icon: 'favorite', entries: ['warm', 'cold', 'tired', 'unwell', 'bathroom', 'change_head'] },
  { id: 'support', icon: 'support_agent', entries: ['water', 'hair', 'clothes', 'gear', 'help'] },
  { id: 'intro', icon: 'person_add', entries: ['me', 'character', 'account'] },
  { id: 'notice', icon: 'campaign', entries: ['group_photo', 'resting', 'shy'] },
];

export const DEFAULT_PRESET_IDS = ['general', 'photo'];

export const CATEGORY_ICON_CHOICES = [
  'chat',
  'photo_camera',
  'warning',
  'emoji_people',
  'groups',
  'favorite',
  'support_agent',
  'person_add',
  'campaign',
  'star',
  'bolt',
  'music_note',
  'auto_awesome',
  'celebration',
  'mood',
  'forum',
  'local_cafe',
  'directions_walk',
  'palette',
  'public',
  'bookmark',
  'tag',
  'mic',
  'volume_up',
];

export const PHRASE_CUSTOM_COLORS = [
  '#038387',
  '#2E7D6F',
  '#3A6EA5',
  '#5A6ACF',
  '#7D5BA6',
  '#C85A82',
  '#D46A4C',
  '#C48A2D',
  '#4F7D3B',
  '#455A64',
];

// Exact 13 built-in filters from KIGTTS (`PhotoFilters.kt` + `CameraLookPresets.kt`)
export interface PhotoFilterDef {
  id: PhotoFilterId;
  i18nKey: string;
  fallbackName: string;
  matrix: number[]; // 20 elements matching Android ColorMatrix
  cssPreview: string;
  usesLut?: boolean;
}

const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

export const PHOTO_FILTERS: PhotoFilterDef[] = [
  {
    id: 'ORIGINAL',
    i18nKey: 'camera.filter.original',
    fallbackName: '原画',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'none',
  },
  {
    id: 'BW',
    i18nKey: 'camera.filter.bw',
    fallbackName: '黑白',
    matrix: [0.213, 0.715, 0.072, 0, 0, 0.213, 0.715, 0.072, 0, 0, 0.213, 0.715, 0.072, 0, 0, 0, 0, 0, 1, 0],
    cssPreview: 'grayscale(1)',
  },
  {
    id: 'WARM',
    i18nKey: 'camera.filter.warm',
    fallbackName: '暖色',
    matrix: [1.04, 0, 0, 0, 5, 0, 1, 0, 0, 1, 0, 0, 0.93, 0, 0, 0, 0, 0, 1, 0],
    cssPreview: 'sepia(0.18) saturate(1.12) brightness(1.03)',
  },
  {
    id: 'COOL',
    i18nKey: 'camera.filter.cool',
    fallbackName: '冷色',
    matrix: [0.94, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1.05, 0, 4, 0, 0, 0, 1, 0],
    cssPreview: 'hue-rotate(-8deg) saturate(1.05) brightness(1.02)',
  },
  {
    id: 'VINTAGE',
    i18nKey: 'camera.filter.vintage',
    fallbackName: '复古',
    matrix: [0.9, 0.1, 0.03, 0, 9, 0.06, 0.89, 0.03, 0, 4, 0.03, 0.1, 0.77, 0, 4, 0, 0, 0, 1, 0],
    cssPreview: 'sepia(0.32) contrast(0.95) brightness(1.04)',
  },
  {
    id: 'FILM_SOFT',
    i18nKey: 'camera.filter.film_soft',
    fallbackName: '柔彩胶片',
    matrix: [0.91, 0.06, 0.03, 0, 8, 0.02, 0.93, 0.03, 0, 6, 0.04, 0.05, 0.86, 0, 8, 0, 0, 0, 1, 0],
    cssPreview: 'contrast(0.92) brightness(1.06) sepia(0.12)',
  },
  {
    id: 'FILM_VIVID',
    i18nKey: 'camera.filter.film_vivid',
    fallbackName: '鲜明胶片',
    matrix: [1.18, -0.06, -0.02, 0, -8, -0.04, 1.14, -0.02, 0, -5, -0.02, -0.06, 1.16, 0, -6, 0, 0, 0, 1, 0],
    cssPreview: 'contrast(1.16) saturate(1.24)',
  },
  {
    id: 'FILM_FADE',
    i18nKey: 'camera.filter.film_fade',
    fallbackName: '淡彩胶片',
    matrix: [0.86, 0.08, 0.04, 0, 14, 0.04, 0.86, 0.05, 0, 10, 0.05, 0.07, 0.81, 0, 14, 0, 0, 0, 1, 0],
    cssPreview: 'contrast(0.84) brightness(1.08) sepia(0.2)',
  },
  {
    id: 'BLACK_GOLD',
    i18nKey: 'camera.filter.black_gold',
    fallbackName: '黑金',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'contrast(1.2) saturate(0.45) sepia(0.35) brightness(0.92)',
    usesLut: true,
  },
  {
    id: 'INK',
    i18nKey: 'camera.filter.ink',
    fallbackName: '写意',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'grayscale(0.85) contrast(1.16) brightness(1.03)',
    usesLut: true,
  },
  {
    id: 'MONSOON',
    i18nKey: 'camera.filter.monsoon',
    fallbackName: '季风',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'saturate(0.76) contrast(0.96) hue-rotate(-10deg) brightness(0.98)',
    usesLut: true,
  },
  {
    id: 'KYOTO',
    i18nKey: 'camera.filter.kyoto',
    fallbackName: '京都',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'saturate(0.78) contrast(0.94) sepia(0.14) brightness(1.03)',
    usesLut: true,
  },
  {
    id: 'OLD_ALLEY',
    i18nKey: 'camera.filter.old_alley',
    fallbackName: '旧巷',
    matrix: IDENTITY_MATRIX,
    cssPreview: 'saturate(0.62) contrast(0.88) sepia(0.24) brightness(0.98)',
    usesLut: true,
  },
];

export function getFilterCoefficients(filterId: PhotoFilterId, strength = 1): number[] {
  const s = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 1;
  if (filterId === 'ORIGINAL' || filterId === 'CUSTOM' || s <= 0.0001) {
    return IDENTITY_MATRIX;
  }
  const def = PHOTO_FILTERS.find((f) => f.id === filterId);
  if (!def || def.usesLut) return IDENTITY_MATRIX;
  if (s >= 0.9999) return def.matrix;
  return def.matrix.map((v, i) => IDENTITY_MATRIX[i] + (v - IDENTITY_MATRIX[i]) * s);
}

export function resolveFilterLut(
  filterId: PhotoFilterId,
  customLut?: CubeLut | null,
): CubeLut | null {
  if (filterId === 'CUSTOM') return customLut ?? null;
  return getPresetCubeLut(filterId);
}

export function applyColorMatrixToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  filterId: PhotoFilterId,
  strength = 1,
  customLut?: CubeLut | null,
) {
  if (filterId === 'ORIGINAL' || strength <= 0.001) return;
  const s = Math.max(0, Math.min(1, strength));
  const lut = resolveFilterLut(filterId, customLut);
  if (lut) {
    const img = ctx.getImageData(0, 0, width, height);
    applyCubeLutToImageData(img, lut, s);
    ctx.putImageData(img, 0, 0);
    return;
  }
  const def = PHOTO_FILTERS.find((f) => f.id === filterId);
  if (!def) return;
  const m = getFilterCoefficients(filterId, s);
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    d[i] = Math.max(0, Math.min(255, Math.round(m[0] * r + m[1] * g + m[2] * b + m[4])));
    d[i + 1] = Math.max(0, Math.min(255, Math.round(m[5] * r + m[6] * g + m[7] * b + m[9])));
    d[i + 2] = Math.max(0, Math.min(255, Math.round(m[10] * r + m[11] * g + m[12] * b + m[14])));
  }
  ctx.putImageData(img, 0, 0);
}

// Exact Polaroid frames from KIGTTS 1.0.2 PolaroidFrames.kt
export interface PolaroidFrameDef {
  id: PolaroidFrameKey;
  i18nKey: string;
  label: string;
  bg: string;
  textColor: string;
  borderColor?: string;
  photoRadius: number; // fraction
}

export const POLAROID_FRAMES: PolaroidFrameDef[] = [
  { id: 'classic', i18nKey: 'camera.paper.legacy', label: '经典', bg: '#FAF9F6', textColor: '#2B2B2B', photoRadius: 0.006 },
  { id: 'night', i18nKey: 'camera.palette.dark', label: '深色', bg: '#24282A', textColor: '#EFEFEF', photoRadius: 0.006 },
  { id: 'slim', i18nKey: 'polaroid.frame.slim', label: '细框', bg: '#FAF9F6', textColor: '#2B2B2B', borderColor: '#777777', photoRadius: 0.004 },
  { id: 'soft', i18nKey: 'polaroid.frame.soft', label: '柔色', bg: '#F2E6EB', textColor: '#3B2831', photoRadius: 0.032 },
];

export const POLAROID_FORMATS: Record<
  PolaroidFormat,
  { label: string; paperAspect: number; photoAspect: number; padX: number; padTop: number; padBottom: number }
> = {
  MINI: { label: 'Mini', paperAspect: 54 / 86, photoAspect: 46 / 62, padX: 0.074, padTop: 0.07, padBottom: 0.21 },
  SQUARE: { label: 'Square', paperAspect: 72 / 86, photoAspect: 1, padX: 0.069, padTop: 0.065, padBottom: 0.18 },
  WIDE: { label: 'Wide', paperAspect: 108 / 86, photoAspect: 99 / 62, padX: 0.042, padTop: 0.065, padBottom: 0.21 },
};

// Material 3 Expressive Avatar Frame Shapes (normalized 0..100 SVG clip paths)
export interface AvatarFrameDef {
  id: string;
  i18nKey: string;
  label: string;
  clipPath: string;
  svgPath: string; // viewBox 0 0 100 100
}

function makeFlowerPath(petals: number, innerR: number, outerR: number): string {
  const pts = 72;
  const coords: [number, number][] = [];
  for (let i = 0; i < pts; i++) {
    const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
    const wave = (Math.cos(a * petals) + 1) / 2;
    const r = innerR + (outerR - innerR) * Math.pow(wave, 0.85);
    coords.push([50 + r * Math.cos(a), 50 + r * Math.sin(a)]);
  }
  return (
    coords
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
      .join(' ') + ' Z'
  );
}

export const AVATAR_FRAMES: AvatarFrameDef[] = [
  {
    id: 'circle',
    i18nKey: 'profile.shape.circle',
    label: '圆形',
    clipPath: 'circle(50% at 50% 50%)',
    svgPath: 'M50,2 A48,48 0 1,1 49.99,2 Z',
  },
  {
    id: 'flower',
    i18nKey: 'profile.shape.scallop_8',
    label: '花朵',
    clipPath: `path('${makeFlowerPath(8, 39, 49)}')`,
    svgPath: makeFlowerPath(8, 39, 49),
  },
  {
    id: 'cookie',
    i18nKey: 'profile.shape.scallop_12',
    label: '十二瓣',
    clipPath: `path('${makeFlowerPath(12, 41, 49)}')`,
    svgPath: makeFlowerPath(12, 41, 49),
  },
  {
    id: 'clover',
    i18nKey: 'profile.shape.clover_4',
    label: '四叶',
    clipPath: `path('${makeFlowerPath(4, 34, 49)}')`,
    svgPath: makeFlowerPath(4, 34, 49),
  },
  {
    id: 'cookie6',
    i18nKey: 'profile.shape.clover_6',
    label: '六瓣',
    clipPath: `path('${makeFlowerPath(6, 38, 49)}')`,
    svgPath: makeFlowerPath(6, 38, 49),
  },
  {
    id: 'sun',
    i18nKey: 'profile.shape.starburst',
    label: '太阳',
    clipPath: `path('${makeFlowerPath(10, 38, 50)}')`,
    svgPath: makeFlowerPath(10, 38, 50),
  },
  {
    id: 'square',
    i18nKey: 'camera.paper.square',
    label: '方形',
    clipPath: 'inset(2% round 22%)',
    svgPath: 'M24,2 H76 A22,22 0 0 1 98,24 V76 A22,22 0 0 1 76,98 H24 A22,22 0 0 1 2,76 V24 A22,22 0 0 1 24,2 Z',
  },
  {
    id: 'arch',
    i18nKey: 'profile.shape.arch',
    label: '拱形',
    clipPath: 'inset(2% round 50% 50% 18% 18%)',
    svgPath: 'M50,2 A48,48 0 0 1 98,50 V80 A18,18 0 0 1 80,98 H20 A18,18 0 0 1 2,80 V50 A48,48 0 0 1 50,2 Z',
  },
  {
    id: 'diamond',
    i18nKey: 'profile.shape.diamond',
    label: '菱形',
    clipPath: 'polygon(50% 2%, 98% 50%, 50% 98%, 2% 50%)',
    svgPath: 'M50,4 Q54,4 58,8 L92,42 Q96,46 96,50 Q96,54 92,58 L58,92 Q54,96 50,96 Q46,96 42,92 L8,58 Q4,54 4,50 Q4,46 8,42 L42,8 Q46,4 50,4 Z',
  },
  {
    id: 'heart',
    i18nKey: 'profile.shape.heart',
    label: '爱心',
    clipPath: 'path(\'M50,90 C25,74 4,56 4,33 C4,17 17,6 32,6 C41,6 47,11 50,18 C53,11 59,6 68,6 C83,6 96,17 96,33 C96,56 75,74 50,90 Z\')',
    svgPath: 'M50,90 C25,74 4,56 4,33 C4,17 17,6 32,6 C41,6 47,11 50,18 C53,11 59,6 68,6 C83,6 96,17 96,33 C96,56 75,74 50,90 Z',
  },
  {
    id: 'pill',
    i18nKey: 'profile.shape.pill',
    label: '胶囊',
    clipPath: 'inset(12% 2% round 48%)',
    svgPath: 'M40,12 H60 A38,38 0 0 1 98,50 A38,38 0 0 1 60,88 H40 A38,38 0 0 1 2,50 A38,38 0 0 1 40,12 Z',
  },
  {
    id: 'pentagon',
    i18nKey: 'profile.shape.pentagon',
    label: '五边',
    clipPath: 'polygon(50% 3%, 96% 37%, 79% 94%, 21% 94%, 4% 37%)',
    svgPath: 'M50,4 L95,37 L78,94 L22,94 L5,37 Z',
  },
];

export interface SocialPlatformDef {
  id: string;
  i18nKey?: string;
  label: string;
  iconKey: string; // key in REMIX_ICONS
  keywords: string[];
  hosts: string[];
}

export const SOCIAL_PLATFORMS: SocialPlatformDef[] = [
  { id: 'QQ', label: 'QQ', iconKey: 'qq_fill', keywords: ['qq', 'qq号', 'qq群'], hosts: ['qm.qq.com', 'qzone.qq.com'] },
  { id: 'WECHAT', i18nKey: 'profile.platform.wechat', label: '微信', iconKey: 'wechat_fill', keywords: ['微信', 'wechat', 'weixin'], hosts: ['weixin.qq.com'] },
  { id: 'BILIBILI', i18nKey: 'profile.platform.bilibili', label: '哔哩哔哩', iconKey: 'bilibili_fill', keywords: ['b站', 'bilibili', '哔哩哔哩'], hosts: ['bilibili.com', 'b23.tv'] },
  { id: 'XIAOHONGSHU', i18nKey: 'profile.platform.xiaohongshu', label: '小红书', iconKey: 'book_2_fill', keywords: ['小红书', 'xhs', 'rednote', 'red'], hosts: ['xiaohongshu.com'] },
  { id: 'WEIBO', i18nKey: 'profile.platform.weibo', label: '微博', iconKey: 'weibo_fill', keywords: ['微博', 'weibo'], hosts: ['weibo.com', 'weibo.cn'] },
  { id: 'DOUYIN', i18nKey: 'profile.platform.douyin', label: '抖音', iconKey: 'tiktok_fill', keywords: ['抖音', 'douyin'], hosts: ['douyin.com'] },
  { id: 'X', label: 'X / Twitter', iconKey: 'twitter_x_fill', keywords: ['x', 'twitter', '推特'], hosts: ['x.com', 'twitter.com'] },
  { id: 'INSTAGRAM', label: 'Instagram', iconKey: 'instagram_fill', keywords: ['instagram', 'ins', 'ig'], hosts: ['instagram.com'] },
  { id: 'DISCORD', label: 'Discord', iconKey: 'discord_fill', keywords: ['discord', 'dc'], hosts: ['discord.com', 'discord.gg'] },
  { id: 'TELEGRAM', label: 'Telegram', iconKey: 'telegram_fill', keywords: ['telegram', 'tg', '电报'], hosts: ['t.me'] },
  { id: 'YOUTUBE', label: 'YouTube', iconKey: 'youtube_fill', keywords: ['youtube', 'yt', '油管'], hosts: ['youtube.com', 'youtu.be'] },
  { id: 'GITHUB', label: 'GitHub', iconKey: 'github_fill', keywords: ['github'], hosts: ['github.com'] },
  { id: 'PIXIV', label: 'Pixiv', iconKey: 'brush_fill', keywords: ['pixiv'], hosts: ['pixiv.net'] },
  { id: 'LOFTER', label: 'LOFTER', iconKey: 'image_fill', keywords: ['lofter', '乐乎'], hosts: ['lofter.com'] },
  { id: 'BLUESKY', label: 'Bluesky', iconKey: 'bluesky_fill', keywords: ['bluesky', 'bsky'], hosts: ['bsky.app'] },
  { id: 'LINE', label: 'LINE', iconKey: 'line_fill', keywords: ['line'], hosts: ['line.me'] },
  { id: 'STEAM', label: 'Steam', iconKey: 'steam_fill', keywords: ['steam'], hosts: ['steamcommunity.com'] },
  { id: 'NETEASE', i18nKey: 'profile.platform.netease', label: '网易云音乐', iconKey: 'netease_cloud_music_fill', keywords: ['网易云', 'netease', 'neteasemusic'], hosts: ['music.163.com'] },
  { id: 'AFDIAN', i18nKey: 'profile.platform.afdian', label: '爱发电', iconKey: 'hand_heart_fill', keywords: ['爱发电', 'afdian'], hosts: ['afdian.com'] },
  { id: 'EMAIL', i18nKey: 'profile.platform.email', label: '邮箱', iconKey: 'mail_line', keywords: ['邮箱', 'email', 'mail', 'メール', '이메일'], hosts: [] },
  { id: 'LINK', i18nKey: 'profile.platform.link', label: '自定义链接', iconKey: 'links_line', keywords: ['链接', 'link', 'url', 'customlink', 'カスタムリンク'], hosts: [] },
];

export function matchSocialPlatform(label: string, value: string): SocialPlatformDef {
  const norm = label.trim().toLowerCase().replace(/\s+/g, '');
  const byLabel = SOCIAL_PLATFORMS.find(
    (p) => p.label.toLowerCase().replace(/\s+/g, '') === norm || p.keywords.some((k) => k === norm),
  );
  if (byLabel) return byLabel;
  const val = value.trim().toLowerCase();
  if (val.startsWith('mailto:') || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
    return SOCIAL_PLATFORMS.find((p) => p.id === 'EMAIL')!;
  }
  try {
    const host = new URL(val.startsWith('http') ? val : `https://${val}`).hostname.toLowerCase();
    const byHost = SOCIAL_PLATFORMS.find((p) => p.hosts.some((h) => host === h || host.endsWith(`.${h}`)));
    if (byHost) return byHost;
  } catch {
    // ignore
  }
  return SOCIAL_PLATFORMS[SOCIAL_PLATFORMS.length - 1];
}
