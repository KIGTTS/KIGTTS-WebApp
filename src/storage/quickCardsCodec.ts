/**
 * Native KIGTTS 1.0.2 bidirectional `.kigcards` / `.kigcard` ZIP archive codec.
 * Matches:
 *  - com.kigtts.plugin.api.QuickCardsBundle / QuickGroup / QuickEntry / QuickArchiveMedia
 *  - com.kigtts.next.plugins.quicktext.QuickCardsArchive
 *  - com.kigtts.next.state.QuickTextBackup & CategoryIcon
 */

import { unzipSync, zipSync } from 'fflate';
import type {
  CardColorMode,
  CategoryItem,
  MediaKind,
  QuickCardType,
  QuickPhrase,
} from '../types/app';
import { getMediaRecord, saveMediaBlob } from './db';
import { translateUi } from '../i18n/i18n';

export interface QuickGroupDto {
  id: string;
  name: string;
  icon: string;
}

export interface QuickFormatDto {
  start: number;
  end: number;
  kind: 'BOLD' | 'ITALIC' | 'UNDERLINE' | 'COLOR' | 'SIZE';
  value?: number;
}

export interface QuickEntryDto {
  id: string;
  groupId: string;
  text: string;
  title?: string;
  kind?: QuickCardType;
  mediaId?: string | null;
  colorKind?: CardColorMode;
  color?: number;
  richText?: boolean;
  formats?: QuickFormatDto[];
  autoPlay?: boolean;
  audioPolicy?: 'SILENT' | 'AUTOMATIC' | 'FOLLOW_READING' | null;
  metadata?: Record<string, string>;
}

export interface QuickArchiveMediaDto {
  id: string;
  kind: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'HTML' | 'WEB';
  primary: string;
  mime?: string;
  video?: string | null;
  root?: string | null;
  network?: boolean;
  appleLive?: boolean;
  scale?: 'FIT' | 'FILL' | 'ORIGINAL';
  thumbnailMode?: 'AUTO' | 'COVER' | 'CONTAIN';
  focusX?: number;
  focusY?: number;
}

export interface QuickCardsBundleDto {
  schema: number;
  groups: QuickGroupDto[];
  entries: QuickEntryDto[];
  media?: QuickArchiveMediaDto[];
}

export interface InspectedQuickCardsArchive {
  bundle: QuickCardsBundleDto;
  files: Record<string, Uint8Array>;
  groupCounts: Record<string, number>;
}

const LEGACY_ICON_TO_SYMBOL: Record<string, string> = {
  LIST: 'format_list_bulleted',
  INFO: 'info',
  PERSON: 'person',
  FAVORITE: 'favorite',
  HOME: 'home',
  WORK: 'work',
  SCHOOL: 'school',
  TRAVEL: 'directions_car',
  FOOD: 'restaurant',
  HEALTH: 'local_hospital',
  SHOPPING: 'shopping_bag',
  MESSAGE: 'chat',
};

const SYMBOL_TO_LEGACY_ICON: Record<string, string> = Object.fromEntries(
  Object.entries(LEGACY_ICON_TO_SYMBOL).map(([k, v]) => [v, k]),
);

export function nativeIconToSymbol(icon?: string): string {
  if (!icon) return 'format_list_bulleted';
  if (LEGACY_ICON_TO_SYMBOL[icon]) return LEGACY_ICON_TO_SYMBOL[icon];
  if (icon.startsWith('symbol:')) return icon.slice(7) || 'format_list_bulleted';
  return icon;
}

export function symbolToNativeIcon(symbol?: string): string {
  if (!symbol) return 'LIST';
  if (LEGACY_ICON_TO_SYMBOL[symbol]) return symbol;
  if (SYMBOL_TO_LEGACY_ICON[symbol]) return SYMBOL_TO_LEGACY_ICON[symbol];
  return `symbol:${symbol}`;
}

export function hexToArgbLong(hex: string): number {
  const clean = (hex || '#00696E').replace('#', '').trim();
  const rgb = /^[0-9a-fA-F]{6}$/.test(clean) ? parseInt(clean, 16) : 0x00696e;
  return (0xff000000 | rgb) >>> 0;
}

export function argbLongToHex(val: number | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '#00696E';
  const rgb = (val >>> 0) & 0xffffff;
  return `#${rgb.toString(16).padStart(6, '0').toUpperCase()}`;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `kig-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function inferExtension(name: string, mime: string, kind: MediaKind): string {
  const m = name.match(/\.([a-zA-Z0-9]{1,8})$/);
  if (m) return m[1].toLowerCase();
  const lower = (mime || '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  if (lower.includes('html')) return 'html';
  if (kind === 'AUDIO') return 'mp3';
  if (kind === 'VIDEO') return 'mp4';
  if (kind === 'HTML') return 'html';
  return 'png';
}

function isSafeArchivePath(path: string): boolean {
  if (!path || path.length > 1024 || path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

export function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

/**
 * Export selected (or all) quick-text categories & cards to an Android KIGTTS 1.0.2
 * compatible `.kigcards` / `.kigcard` ZIP archive.
 */
export async function exportQuickCardsZip(
  categories: CategoryItem[],
  phrases: QuickPhrase[],
  selectedCategoryNames?: string[],
): Promise<Uint8Array> {
  const filterSet =
    selectedCategoryNames && selectedCategoryNames.length > 0
      ? new Set(selectedCategoryNames)
      : null;

  const pickedCategories = filterSet
    ? categories.filter((c) => filterSet.has(c.name))
    : categories;
  const pickedNames = new Set(pickedCategories.map((c) => c.name));
  const pickedPhrases = phrases.filter((p) => pickedNames.has(p.category));

  const groupIdByName = new Map<string, string>();
  const groups: QuickGroupDto[] = pickedCategories.map((cat) => {
    const id = makeUuid();
    groupIdByName.set(cat.name, id);
    return {
      id,
      name: cat.name,
      icon: symbolToNativeIcon(cat.icon),
    };
  });

  const zipFiles: Record<string, Uint8Array> = {};
  const mediaList: QuickArchiveMediaDto[] = [];
  const exportedMediaIds = new Set<string>();
  const entries: QuickEntryDto[] = [];
  const encoder = new TextEncoder();

  for (const ph of pickedPhrases) {
    const groupId = groupIdByName.get(ph.category);
    if (!groupId) continue;

    let entryMediaId: string | null = null;
    let entryKind: QuickCardType = ph.type || 'TEXT';

    if (ph.mediaId) {
      const rec = await getMediaRecord(ph.mediaId);
      if (rec) {
        entryMediaId = rec.id;
        if (!exportedMediaIds.has(rec.id)) {
          exportedMediaIds.add(rec.id);
          const bytes = new Uint8Array(await rec.blob.arrayBuffer());
          const ext = inferExtension(rec.name, rec.mimeType, rec.kind);
          if (rec.kind === 'HTML') {
            const root = `media/${rec.id}/root`;
            const primary = `${root}/index.html`;
            zipFiles[primary] = bytes;
            mediaList.push({
              id: rec.id,
              kind: 'HTML',
              primary,
              mime: rec.mimeType || 'text/html',
              video: null,
              root,
              network: false,
              appleLive: false,
              scale: 'FIT',
              thumbnailMode: 'AUTO',
              focusX: 0.5,
              focusY: 0.5,
            });
          } else {
            const primary = `media/${rec.id}/source.${ext}`;
            zipFiles[primary] = bytes;
            const mediaKind = rec.kind === 'LUT' ? 'IMAGE' : rec.kind;
            mediaList.push({
              id: rec.id,
              kind: mediaKind,
              primary,
              mime: rec.mimeType || 'application/octet-stream',
              video: null,
              root: null,
              network: false,
              appleLive: false,
              scale: 'FIT',
              thumbnailMode: 'AUTO',
              focusX: 0.5,
              focusY: 0.5,
            });
          }
        }
      } else if (entryKind !== 'PAGE') {
        entryKind = 'TEXT';
      }
    } else if (entryKind === 'PAGE') {
      if (ph.webUrl && /^https?:\/\//i.test(ph.webUrl.trim())) {
        const mid = makeUuid();
        entryMediaId = mid;
        mediaList.push({
          id: mid,
          kind: 'WEB',
          primary: ph.webUrl.trim(),
          mime: 'text/html',
          video: null,
          root: null,
          network: true,
          appleLive: false,
          scale: 'FIT',
          thumbnailMode: 'AUTO',
          focusX: 0.5,
          focusY: 0.5,
        });
      } else if (ph.webHtml && ph.webHtml.trim()) {
        const mid = makeUuid();
        entryMediaId = mid;
        const root = `media/${mid}/root`;
        const primary = `${root}/index.html`;
        zipFiles[primary] = encoder.encode(ph.webHtml);
        mediaList.push({
          id: mid,
          kind: 'HTML',
          primary,
          mime: 'text/html',
          video: null,
          root,
          network: false,
          appleLive: false,
          scale: 'FIT',
          thumbnailMode: 'AUTO',
          focusX: 0.5,
          focusY: 0.5,
        });
      }
    }

    entries.push({
      id: ph.id || makeUuid(),
      groupId,
      text: ph.text || '',
      title: ph.title || '',
      kind: entryKind,
      mediaId: entryMediaId,
      colorKind: ph.colorMode || 'DEFAULT',
      color: hexToArgbLong(ph.color),
      richText: Boolean(ph.richHtml),
      formats: [],
      autoPlay: ph.autoPlay ?? true,
      audioPolicy: null,
      metadata: {},
    });
  }

  const bundle: QuickCardsBundleDto = {
    schema: 1,
    groups,
    entries,
    media: mediaList,
  };

  zipFiles['cards.json'] = encoder.encode(JSON.stringify(bundle, null, 2));
  return zipSync(zipFiles, { level: 6 });
}

/**
 * Inspect a `.kigcards` / `.kigcard` ZIP file and validate `cards.json` (`schema: 1`)
 * so the user can choose which groups to import (`QuickTextBackup.kt`).
 */
export function inspectQuickCardsZipBytes(bytes: Uint8Array): InspectedQuickCardsArchive {
  if (!isZipBytes(bytes)) {
    throw new Error(translateUi('error.quickcards_invalid_zip', undefined, '文件不是有效的 .kigcards / .kigcard ZIP 归档'));
  }
  const files = unzipSync(bytes);
  for (const name of Object.keys(files)) {
    const clean = name.replace(/\/$/, '');
    if (clean && !isSafeArchivePath(clean)) {
      throw new Error(translateUi('error.quickcards_unsafe_path', { path: name }, `归档内包含不安全路径: ${name}`));
    }
  }
  const cardsBytes = files['cards.json'];
  if (!cardsBytes) {
    throw new Error(translateUi('error.quickcards_no_json', undefined, '归档中缺少 cards.json'));
  }
  const jsonText = new TextDecoder('utf-8').decode(cardsBytes).replace(/^\uFEFF/, '');
  const bundle = JSON.parse(jsonText) as QuickCardsBundleDto;
  if (bundle.schema !== 1 || !Array.isArray(bundle.groups) || !Array.isArray(bundle.entries)) {
    throw new Error(translateUi('error.quickcards_unsupported', undefined, '不支持的快捷文本归档版本或格式'));
  }
  if (bundle.groups.length === 0) {
    throw new Error(translateUi('error.quickcards_no_groups', undefined, '归档中没有任何分组'));
  }
  const groupCounts: Record<string, number> = {};
  for (const g of bundle.groups) groupCounts[g.id] = 0;
  for (const e of bundle.entries) {
    if (groupCounts[e.groupId] !== undefined) {
      groupCounts[e.groupId] += 1;
    }
  }
  return { bundle, files, groupCounts };
}

/**
 * Import selected groups & embedded media blobs from an inspected `.kigcards` archive
 * into Web IndexedDB and return new `CategoryItem[]` and `QuickPhrase[]` ready to append.
 * Colliding group names receive ` (2)`, ` (3)` suffixes matching `QuickCardsArchive.kt`.
 */
export async function materializeQuickCardsImport(
  inspected: InspectedQuickCardsArchive,
  selectedGroupIds: Set<string>,
  existingCategories: CategoryItem[],
): Promise<{
  addedCategories: CategoryItem[];
  addedPhrases: QuickPhrase[];
  importedMediaCount: number;
}> {
  const { bundle, files } = inspected;
  const chosenGroups = bundle.groups.filter((g) => selectedGroupIds.has(g.id));
  if (chosenGroups.length === 0) {
    throw new Error(translateUi('error.quickcards_pick_one', undefined, '请至少选择一个分组'));
  }

  const chosenEntries = bundle.entries.filter((e) => selectedGroupIds.has(e.groupId));
  const usedMediaIds = new Set(chosenEntries.map((e) => e.mediaId).filter((x): x is string => Boolean(x)));

  const mediaById = new Map<string, QuickArchiveMediaDto>();
  for (const m of bundle.media ?? []) {
    if (usedMediaIds.has(m.id)) mediaById.set(m.id, m);
  }

  // Persist referenced media blobs into IndexedDB
  const importedMediaMap = new Map<
    string,
    { mediaId: string | null; webUrl?: string; webHtml?: string; mediaKind: MediaKind | 'WEB' }
  >();
  let importedMediaCount = 0;
  const decoder = new TextDecoder('utf-8');

  for (const [origId, meta] of mediaById.entries()) {
    if (meta.kind === 'WEB') {
      importedMediaMap.set(origId, {
        mediaId: null,
        webUrl: meta.primary,
        mediaKind: 'WEB',
      });
      continue;
    }
    const rawBytes = files[meta.primary];
    if (!rawBytes) continue;

    if (meta.kind === 'HTML') {
      const htmlText = decoder.decode(rawBytes);
      const blob = new Blob([rawBytes.slice().buffer as ArrayBuffer], {
        type: meta.mime || 'text/html',
      });
      const rec = await saveMediaBlob(blob, 'HTML', meta.primary.split('/').pop() || 'index.html');
      importedMediaCount++;
      importedMediaMap.set(origId, {
        mediaId: rec.id,
        webHtml: htmlText,
        mediaKind: 'HTML',
      });
    } else {
      const kind: MediaKind =
        meta.kind === 'AUDIO' ? 'AUDIO' : meta.kind === 'VIDEO' ? 'VIDEO' : 'IMAGE';
      const fallbackMime =
        kind === 'AUDIO' ? 'audio/mpeg' : kind === 'VIDEO' ? 'video/mp4' : 'image/png';
      const blob = new Blob([rawBytes.slice().buffer as ArrayBuffer], {
        type: meta.mime || fallbackMime,
      });
      const filename = meta.primary.split('/').pop() || `media_${origId}`;
      const rec = await saveMediaBlob(blob, kind, filename);
      importedMediaCount++;
      importedMediaMap.set(origId, {
        mediaId: rec.id,
        mediaKind: kind,
      });
    }
  }

  // Deduplicate group names matching `QuickCardsArchive.kt` line 82
  const existingNames = new Set(existingCategories.map((c) => c.name));
  const resolvedGroupName = new Map<string, string>();
  const addedCategories: CategoryItem[] = [];

  const defaultGroupName = translateUi('quick.imported_group_default', undefined, '导入分组');
  for (const g of chosenGroups) {
    let name = g.name.trim() || defaultGroupName;
    let idx = 2;
    while (existingNames.has(name)) {
      name = `${g.name.trim() || defaultGroupName} (${idx++})`;
    }
    existingNames.add(name);
    resolvedGroupName.set(g.id, name);
    addedCategories.push({
      name,
      icon: nativeIconToSymbol(g.icon),
    });
  }

  const addedPhrases: QuickPhrase[] = [];
  for (const e of chosenEntries) {
    const catName = resolvedGroupName.get(e.groupId);
    if (!catName) continue;
    const mappedMedia = e.mediaId ? importedMediaMap.get(e.mediaId) : undefined;
    const kind: QuickCardType =
      e.kind && ['TEXT', 'AUDIO', 'MEDIA', 'PAGE'].includes(e.kind) ? e.kind : 'TEXT';
    const colorMode: CardColorMode =
      e.colorKind && ['DEFAULT', 'CUSTOM', 'NONE'].includes(e.colorKind)
        ? e.colorKind
        : 'DEFAULT';

    addedPhrases.push({
      id: `imp_${makeUuid()}`,
      category: catName,
      title: e.title || '',
      text: e.text || '',
      type: kind,
      mediaId: mappedMedia?.mediaId ?? null,
      webUrl: mappedMedia?.webUrl,
      webHtml: mappedMedia?.webHtml,
      colorMode,
      color: argbLongToHex(e.color),
      autoPlay: e.autoPlay ?? true,
    });
  }

  return { addedCategories, addedPhrases, importedMediaCount };
}
