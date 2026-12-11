import React, { useEffect, useState } from 'react';
import { useApp, getMediaObjectUrl, saveMediaBlob } from '../../state/AppContext';
import { useI18n } from '../../i18n/i18n';
import type {
  AlbumPhoto,
  PhotoFilterId,
  PolaroidFormat,
  PolaroidFrameKey,
  WatermarkStyle,
} from '../../types/app';
import {
  applyColorMatrixToCanvas,
  BUILTIN_EXPRESSION_STICKERS,
  PHOTO_FILTERS,
  POLAROID_FORMATS,
  POLAROID_FRAMES,
} from '../../data/presets';
import { PageScaffold, SegmentedChoice } from '../../components/M3Controls';
import { SymbolIcon } from '../../components/BrandMark';

export const AlbumScreen: React.FC<{ initialPhotoId?: string }> = ({ initialPhotoId }) => {
  const { persisted, updatePersisted, navigate, navigateBack, showToast } = useApp();
  const { t } = useI18n();

  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string | null>(initialPhotoId || null);

  useEffect(() => {
    let ok = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const p of persisted.albumPhotos) {
        const u = await getMediaObjectUrl(p.mediaId);
        if (u) next[p.id] = u;
      }
      if (ok) setUrls(next);
    })();
    return () => { ok = false; };
  }, [persisted.albumPhotos]);

  const activePhoto = persisted.albumPhotos.find((p) => p.id === selectedId) || null;

  const updatePhoto = (id: string, patch: Partial<AlbumPhoto>) => {
    updatePersisted((prev) => ({
      ...prev,
      albumPhotos: prev.albumPhotos.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const handleImport = async (file: File) => {
    const isVideo = file.type.startsWith('video/');
    const rec = await saveMediaBlob(file, isVideo ? 'VIDEO' : 'IMAGE', file.name);
    const entry: AlbumPhoto = {
      id: `alb_${Date.now()}`,
      kind: isVideo ? 'VIDEO' : 'IMAGE',
      mediaId: rec.id,
      createdAt: Date.now(),
      caption: '',
      polaroidFormat: isVideo ? null : 'MINI',
      polaroidFrame: 'classic',
      filter: 'ORIGINAL',
      filterStrength: 1,
      watermark: 'NONE',
      stickers: [],
    };
    updatePersisted((prev) => ({ ...prev, albumPhotos: [entry, ...prev.albumPhotos] }));
    setSelectedId(entry.id);
  };

  const exportRenderedImage = async (photo: AlbumPhoto) => {
    const src = urls[photo.id];
    if (!src) return;
    if (photo.kind === 'VIDEO') {
      const a = document.createElement('a');
      a.href = src;
      a.download = `kigtts-video-${photo.createdAt}.webm`;
      a.click();
      showToast('视频已开始下载');
      return;
    }

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = src;
    });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const frameDef = POLAROID_FRAMES.find((f) => f.id === photo.polaroidFrame) ?? POLAROID_FRAMES[0];

    if (photo.polaroidFormat) {
      const fmt = POLAROID_FORMATS[photo.polaroidFormat];
      const outW = 1080;
      const outH = Math.round(outW / fmt.paperAspect);
      canvas.width = outW;
      canvas.height = outH;

      ctx.fillStyle = frameDef.bg;
      ctx.fillRect(0, 0, outW, outH);

      const padX = Math.round(outW * fmt.padX);
      const padTop = Math.round(outH * fmt.padTop);
      const photoW = outW - padX * 2;
      const photoH = Math.round(photoW / fmt.photoAspect);

      // Center-crop image into photo area
      const off = document.createElement('canvas');
      off.width = photoW;
      off.height = photoH;
      const octx = off.getContext('2d')!;
      const scale = Math.max(photoW / img.width, photoH / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      octx.drawImage(img, (photoW - dw) / 2, (photoH - dh) / 2, dw, dh);
      if (photo.filter !== 'ORIGINAL') {
        applyColorMatrixToCanvas(octx, photoW, photoH, photo.filter, photo.filterStrength);
      }

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(padX, padTop, photoW, photoH, Math.round(outW * frameDef.photoRadius));
      ctx.clip();
      ctx.drawImage(off, padX, padTop);

      // Stickers inside photo
      for (const st of photo.stickers) {
        const sImg = await new Promise<HTMLImageElement | null>((res) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => res(null);
          i.src = st.src;
        });
        if (sImg) {
          const sw = photoW * st.scale;
          const sh = (sw / sImg.width) * sImg.height;
          ctx.drawImage(sImg, padX + photoW * st.x - sw / 2, padTop + photoH * st.y - sh / 2, sw, sh);
        }
      }
      ctx.restore();

      if (frameDef.borderColor) {
        ctx.strokeStyle = frameDef.borderColor;
        ctx.lineWidth = 3;
        ctx.strokeRect(padX, padTop, photoW, photoH);
      }

      // Handwritten caption & date
      ctx.fillStyle = frameDef.textColor;
      ctx.font = '600 34px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      const capY = padTop + photoH + (outH - (padTop + photoH)) * 0.54;
      ctx.fillText(photo.caption || 'KIGTTS', outW / 2, capY);
      ctx.globalAlpha = 0.55;
      ctx.font = '500 20px sans-serif';
      ctx.fillText(new Date(photo.createdAt).toLocaleDateString(), outW / 2, outH - 28);
      ctx.globalAlpha = 1;
    } else {
      const outW = Math.min(1600, img.width);
      const outH = Math.round((outW / img.width) * img.height);
      const wmExtra = photo.watermark === 'CLASSIC' || photo.watermark === 'STANDARD' ? Math.round(outW * 0.12) : 0;
      canvas.width = outW;
      canvas.height = outH + wmExtra;

      if (photo.watermark === 'CLASSIC') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      } else if (photo.watermark === 'STANDARD') {
        ctx.fillStyle = '#141A1B';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      ctx.drawImage(img, 0, 0, outW, outH);
      if (photo.filter !== 'ORIGINAL') {
        applyColorMatrixToCanvas(ctx, outW, outH, photo.filter, photo.filterStrength);
      }

      for (const st of photo.stickers) {
        const sImg = await new Promise<HTMLImageElement | null>((res) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => res(null);
          i.src = st.src;
        });
        if (sImg) {
          const sw = outW * st.scale;
          const sh = (sw / sImg.width) * sImg.height;
          ctx.drawImage(sImg, outW * st.x - sw / 2, outH * st.y - sh / 2, sw, sh);
        }
      }

      const dateStr = new Date(photo.createdAt).toLocaleString();
      if (photo.watermark === 'CHECK_IN') {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = 8;
        ctx.font = `700 ${Math.round(outW * 0.03)}px sans-serif`;
        ctx.fillText(photo.caption || dateStr, 28, outH - 28);
        ctx.textAlign = 'right';
        ctx.fillText('KIGTTS', outW - 28, outH - 28);
      } else if (wmExtra > 0) {
        ctx.fillStyle = photo.watermark === 'CLASSIC' ? '#1E2020' : '#FFFFFF';
        ctx.font = `700 ${Math.round(outW * 0.032)}px sans-serif`;
        ctx.fillText('KIGTTS', 32, outH + wmExtra * 0.62);
        ctx.textAlign = 'right';
        ctx.globalAlpha = 0.72;
        ctx.font = `500 ${Math.round(outW * 0.022)}px sans-serif`;
        ctx.fillText(photo.caption || dateStr, outW - 32, outH + wmExtra * 0.6);
      }
    }

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `kigtts-photo-${photo.createdAt}.png`;
    a.click();
    showToast('已导出成片 PNG');
  };

  // Detail & Polaroid Studio Editor
  if (activePhoto) {
    const src = urls[activePhoto.id];
    const filterDef = PHOTO_FILTERS.find((f) => f.id === activePhoto.filter) ?? PHOTO_FILTERS[0];
    const frameDef = POLAROID_FRAMES.find((f) => f.id === activePhoto.polaroidFrame) ?? POLAROID_FRAMES[0];

    return (
      <PageScaffold
        title={t('nav.photo_preview', undefined, '照片与拍立得编辑')}
        onBack={() => setSelectedId(null)}
        large={false}
        actions={
          <>
            <button
              type="button"
              className="plain-icon-btn"
              title="添加到快捷文本媒体"
              onClick={() => {
                const cat = persisted.selectedCategory || persisted.categories[0]?.name || '常用';
                updatePersisted((prev) => ({
                  ...prev,
                  phrases: [
                    ...prev.phrases,
                    {
                      id: `phrase_${Date.now()}`,
                      category: cat,
                      title: activePhoto.caption || '相册照片',
                      text: '',
                      type: 'MEDIA',
                      mediaId: activePhoto.mediaId,
                      colorMode: 'DEFAULT',
                      color: '#038387',
                      autoPlay: true,
                    },
                  ],
                }));
                showToast(`已添加到「${cat}」快捷卡片`);
              }}
            >
              <SymbolIcon name="add_to_photos" size={22} />
            </button>
            <button
              type="button"
              className="plain-icon-btn"
              title="导出成片"
              onClick={() => exportRenderedImage(activePhoto)}
            >
              <SymbolIcon name="download" size={22} />
            </button>
            <button
              type="button"
              className="plain-icon-btn"
              style={{ color: 'var(--md-sys-color-error)' }}
              title="删除"
              onClick={() => {
                updatePersisted((prev) => ({
                  ...prev,
                  albumPhotos: prev.albumPhotos.filter((p) => p.id !== activePhoto.id),
                }));
                setSelectedId(null);
                showToast('已删除照片');
              }}
            >
              <SymbolIcon name="delete_outline" size={22} />
            </button>
          </>
        }
      >
        {/* Live Preview Stage */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            padding: '10px 4px',
          }}
        >
          {activePhoto.kind === 'VIDEO' ? (
            <video src={src} controls style={{ maxWidth: '100%', maxHeight: '46dvh', borderRadius: 20 }} />
          ) : activePhoto.polaroidFormat ? (
            <div
              style={{
                width: '100%',
                maxWidth: 330,
                background: frameDef.bg,
                color: frameDef.textColor,
                padding: '16px 16px 20px',
                borderRadius: 10,
                boxShadow: '0 14px 36px rgba(0,0,0,0.2)',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  aspectRatio: `${POLAROID_FORMATS[activePhoto.polaroidFormat].photoAspect}`,
                  overflow: 'hidden',
                  borderRadius: activePhoto.polaroidFrame === 'soft' ? 12 : 3,
                  border: frameDef.borderColor ? `1.5px solid ${frameDef.borderColor}` : undefined,
                }}
              >
                {src && (
                  <img
                    src={src}
                    alt=""
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      filter: filterDef.cssPreview,
                    }}
                  />
                )}
                {activePhoto.stickers.map((st) => (
                  <img
                    key={st.id}
                    src={st.src}
                    alt=""
                    style={{
                      position: 'absolute',
                      left: `${st.x * 100}%`,
                      top: `${st.y * 100}%`,
                      width: `${st.scale * 100}%`,
                      transform: 'translate(-50%, -50%)',
                    }}
                  />
                ))}
              </div>
              <div style={{ textAlign: 'center', fontSize: 16, fontWeight: 600 }}>
                {activePhoto.caption || 'KIGTTS'}
              </div>
            </div>
          ) : (
            <div
              style={{
                position: 'relative',
                maxWidth: 420,
                borderRadius: 18,
                overflow: 'hidden',
                boxShadow: '0 8px 26px rgba(0,0,0,0.16)',
                background: activePhoto.watermark === 'CLASSIC' ? '#fff' : '#141A1B',
              }}
            >
              {src && (
                <img
                  src={src}
                  alt=""
                  style={{
                    display: 'block',
                    width: '100%',
                    maxHeight: '44dvh',
                    objectFit: 'contain',
                    filter: filterDef.cssPreview,
                  }}
                />
              )}
              {activePhoto.stickers.map((st) => (
                <img
                  key={st.id}
                  src={st.src}
                  alt=""
                  style={{
                    position: 'absolute',
                    left: `${st.x * 100}%`,
                    top: `${st.y * 100}%`,
                    width: `${st.scale * 100}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                />
              ))}
              {activePhoto.watermark === 'CHECK_IN' && (
                <div
                  style={{
                    position: 'absolute',
                    left: 14,
                    right: 14,
                    bottom: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    color: '#fff',
                    fontSize: 12.5,
                    fontWeight: 700,
                    textShadow: '0 1px 6px rgba(0,0,0,0.75)',
                  }}
                >
                  <span>{activePhoto.caption || new Date(activePhoto.createdAt).toLocaleDateString()}</span>
                  <span>KIGTTS</span>
                </div>
              )}
              {(activePhoto.watermark === 'CLASSIC' || activePhoto.watermark === 'STANDARD') && (
                <div
                  style={{
                    padding: '10px 14px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    color: activePhoto.watermark === 'CLASSIC' ? '#1E2020' : '#FFFFFF',
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  <span>KIGTTS</span>
                  <span style={{ fontWeight: 400, opacity: 0.72, fontSize: 12 }}>
                    {activePhoto.caption || new Date(activePhoto.createdAt).toLocaleDateString()}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Studio Controls for Images */}
        {activePhoto.kind === 'IMAGE' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <input
              className="m3e-input"
              placeholder="输入拍立得手写备注 / 水印文字…"
              value={activePhoto.caption}
              onChange={(e) => updatePhoto(activePhoto.id, { caption: e.target.value })}
            />

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>拍立得相纸尺寸</div>
              <SegmentedChoice<string>
                value={activePhoto.polaroidFormat || 'NONE'}
                onChange={(v) =>
                  updatePhoto(activePhoto.id, {
                    polaroidFormat: v === 'NONE' ? null : (v as PolaroidFormat),
                  })
                }
                options={[
                  { value: 'NONE', label: '无相框' },
                  { value: 'MINI', label: 'Mini' },
                  { value: 'SQUARE', label: 'Square' },
                  { value: 'WIDE', label: 'Wide' },
                ]}
              />
            </div>

            {activePhoto.polaroidFormat ? (
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>相纸配色</div>
                <SegmentedChoice<PolaroidFrameKey>
                  value={activePhoto.polaroidFrame}
                  onChange={(f) => updatePhoto(activePhoto.id, { polaroidFrame: f })}
                  options={POLAROID_FRAMES.map((fr) => ({ value: fr.id, label: fr.label }))}
                />
              </div>
            ) : (
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>打卡水印</div>
                <SegmentedChoice<WatermarkStyle>
                  value={activePhoto.watermark}
                  onChange={(w) => updatePhoto(activePhoto.id, { watermark: w })}
                  options={[
                    { value: 'NONE', label: '无' },
                    { value: 'STANDARD', label: '标准' },
                    { value: 'CLASSIC', label: '经典' },
                    { value: 'CHECK_IN', label: '打卡' },
                  ]}
                />
              </div>
            )}

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>滤镜预设</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {PHOTO_FILTERS.map((f) => {
                  const active = activePhoto.filter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updatePhoto(activePhoto.id, { filter: f.id as PhotoFilterId })}
                      style={{
                        padding: '7px 14px',
                        borderRadius: 999,
                        fontSize: 13,
                        fontWeight: active ? 700 : 500,
                        background: active
                          ? 'var(--md-sys-color-primary)'
                          : 'var(--md-sys-color-surface-container-low)',
                        color: active
                          ? 'var(--md-sys-color-on-primary)'
                          : 'var(--md-sys-color-on-surface)',
                      }}
                    >
                      {f.fallbackName}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>叠加 KIGTTS 表情贴纸</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="m3e-btn m3e-btn-outlined"
                  style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                  onClick={() => updatePhoto(activePhoto.id, { stickers: [] })}
                >
                  清空贴纸
                </button>
                {BUILTIN_EXPRESSION_STICKERS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() =>
                      updatePhoto(activePhoto.id, {
                        stickers: [
                          ...activePhoto.stickers,
                          {
                            id: `st_${Date.now()}`,
                            src: s.src,
                            x: 0.5,
                            y: 0.45,
                            scale: 0.35,
                            rotation: 0,
                          },
                        ],
                      })
                    }
                    style={{
                      width: 48,
                      height: 44,
                      borderRadius: 12,
                      padding: 4,
                      background: 'var(--md-sys-color-surface-container-low)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <img src={s.src} alt={s.name} style={{ maxWidth: '100%', maxHeight: '100%' }} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </PageScaffold>
    );
  }

  // Album Grid Overview
  return (
    <PageScaffold
      title={t('nav.album', undefined, '相册与拍立得')}
      onBack={navigateBack}
      actions={
        <>
          <label className="plain-icon-btn" title="导入照片" style={{ cursor: 'pointer' }}>
            <SymbolIcon name="add_photo_alternate" size={22} />
            <input
              type="file"
              accept="image/*,video/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport(f);
              }}
            />
          </label>
          <button
            type="button"
            className="m3e-btn m3e-btn-tonal"
            style={{ minHeight: 38, padding: '0 14px' }}
            onClick={() => navigate({ name: 'camera' })}
          >
            <SymbolIcon name="photo_camera" size={18} />
            <span>去拍照</span>
          </button>
        </>
      }
    >
      {persisted.albumPhotos.length === 0 ? (
        <div
          style={{
            padding: 40,
            borderRadius: 'var(--kigtts-corner)',
            background: 'var(--md-sys-color-surface-container)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            color: 'var(--md-sys-color-on-surface-variant)',
          }}
        >
          <SymbolIcon name="photo_library" size={44} />
          <div>内置相册还是空的，拍一张拍立得或导入本地照片试试吧！</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
          {persisted.albumPhotos.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              style={{
                position: 'relative',
                aspectRatio: '1 / 1',
                borderRadius: 'var(--kigtts-corner-home)',
                overflow: 'hidden',
                background: 'var(--md-sys-color-surface-container-low)',
              }}
            >
              {p.kind === 'VIDEO' ? (
                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#181c1d', color: '#fff' }}>
                  <SymbolIcon name="videocam" size={34} />
                </div>
              ) : urls[p.id] ? (
                <img
                  src={urls[p.id]}
                  alt={p.caption || '照片'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : null}
              {p.polaroidFormat && (
                <span
                  style={{
                    position: 'absolute',
                    right: 8,
                    bottom: 8,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(0,0,0,0.58)',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                >
                  拍立得
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </PageScaffold>
  );
};
