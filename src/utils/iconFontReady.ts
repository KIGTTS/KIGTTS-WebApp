// Tracks Material Icons & Material Symbols Rounded font readiness so icon slots
// display a clean progressive placeholder until the font is loaded — never raw English ligature text.

function isFamilyLoaded(family: string): boolean {
  if (typeof document === 'undefined' || !('fonts' in document)) return true;
  const target = family.toLowerCase();
  for (const face of document.fonts) {
    const clean = face.family.replace(/^['"]|['"]$/g, '').toLowerCase();
    if (clean === target && face.status === 'loaded') {
      return true;
    }
  }
  return false;
}

function markReady(kind: 'icon' | 'symbol', animateReveal: boolean): void {
  const root = document.documentElement;
  const readyKey = kind === 'icon' ? 'iconFontReady' : 'symbolFontReady';
  const revealKey = kind === 'icon' ? 'iconFontReveal' : 'symbolFontReveal';
  if (root.dataset[readyKey] === 'true') return;
  root.dataset[readyKey] = 'true';
  if (animateReveal) {
    root.dataset[revealKey] = 'true';
    window.setTimeout(() => {
      delete root.dataset[revealKey];
    }, 240);
  }
}

export function initIconFontReadiness(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!('fonts' in document)) {
    root.dataset.iconFontReady = 'true';
    root.dataset.symbolFontReady = 'true';
    return;
  }

  const iconInitial = isFamilyLoaded('Material Icons');
  const symbolInitial = isFamilyLoaded('Material Symbols Rounded');
  if (iconInitial) markReady('icon', false);
  if (symbolInitial) markReady('symbol', false);
  if (iconInitial && symbolInitial) return;

  const checkBoth = () => {
    if (isFamilyLoaded('Material Icons')) markReady('icon', true);
    if (isFamilyLoaded('Material Symbols Rounded')) markReady('symbol', true);
    if (root.dataset.iconFontReady === 'true' && root.dataset.symbolFontReady === 'true') {
      document.fonts.removeEventListener('loadingdone', checkBoth);
    }
  };

  document.fonts.addEventListener('loadingdone', checkBoth);

  const kickLoad = () => {
    if (root.dataset.iconFontReady !== 'true') {
      document.fonts
        .load('400 24px "Material Icons"', 'home')
        .then((faces) => {
          if (faces.some((f) => f.status === 'loaded') || isFamilyLoaded('Material Icons')) {
            markReady('icon', true);
          }
        })
        .catch(() => {});
    }
    if (root.dataset.symbolFontReady !== 'true') {
      document.fonts
        .load('400 24px "Material Symbols Rounded"', '\ue88a')
        .then((faces) => {
          if (faces.some((f) => f.status === 'loaded') || isFamilyLoaded('Material Symbols Rounded')) {
            markReady('symbol', true);
          }
        })
        .catch(() => {});
    }
  };

  kickLoad();
  // Re-kick once on next frame in case dev-mode stylesheet injection registers @font-face after script eval
  requestAnimationFrame(kickLoad);

  document.fonts.ready
    .then(checkBoth)
    .catch(() => {});
}
