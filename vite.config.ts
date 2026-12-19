import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const ORT_WASM_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'] as const;

function kigttsOrtWasmPlugin(): Plugin {
  const distDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
  return {
    name: 'kigtts-ort-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        const prefix = '/assets/ort/';
        if (!cleanUrl.startsWith(prefix)) return next();
        const fileName = cleanUrl.slice(prefix.length);
        if (!(ORT_WASM_FILES as readonly string[]).includes(fileName)) return next();
        const fullPath = path.join(distDir, fileName);
        if (!fs.existsSync(fullPath)) return next();
        res.setHeader(
          'Content-Type',
          fileName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8',
        );
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    generateBundle() {
      for (const fileName of ORT_WASM_FILES) {
        const fullPath = path.join(distDir, fileName);
        if (fs.existsSync(fullPath)) {
          this.emitFile({
            type: 'asset',
            fileName: `assets/ort/${fileName}`,
            source: fs.readFileSync(fullPath),
          });
        }
      }
    },
  };
}

const STATIC_PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/mark.svg',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/mark-maskable.svg',
  './assets/icons/material-symbols-rounded.ttf',
  './assets/onboarding/welcome.svg',
  './assets/audio/shutter.ogg',
  './assets/i18n/zh-CN.json',
  './assets/i18n/zh-CN-x-casual.json',
  './assets/i18n/zh-TW.json',
  './assets/i18n/en.json',
  './assets/i18n/ja.json',
  './assets/i18n/ko.json',
  './assets/legal/user_agreement.md',
  './assets/legal/privacy_policy.md',
  './assets/legal/app-license.txt',
  './assets/profile/default-bg.webp',
  './assets/profile/filter-reference.webp',
  './assets/camera/filter-reference.webp',
];

function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function kigttsOfflineSwPlugin(): Plugin {
  return {
    name: 'kigtts-offline-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const emitted = Object.keys(bundle)
        .filter(
          (name) =>
            name !== 'sw.js' &&
            !name.endsWith('.map') &&
            !name.endsWith('.wasm') &&
            !name.startsWith('assets/ort/'),
        )
        .map((name) => `./${name.replace(/^\.?\//, '')}`);
      const precacheList = Array.from(new Set([...STATIC_PRECACHE_ASSETS, ...emitted]));
      const version = `kigtts-web-1.0.0-${shortHash(precacheList.join('|'))}`;

      const swSource = `// KIGTTS Web Offline Service Worker (auto-generated at build time)
const CACHE_NAME = ${JSON.stringify(version)};
const PRECACHE_PATHS = ${JSON.stringify(precacheList, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_PATHS.map((rel) => {
            const url = new URL(rel, self.registration.scope).href;
            return cache.add(new Request(url, { cache: 'reload' }));
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('kigtts-web-') && k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation & manifest: network-first so updates and theme manifest changes arrive immediately online
  if (req.mode === 'navigate' || url.pathname.endsWith('/manifest.webmanifest')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const fallbackUrl = new URL('./index.html', self.registration.scope).href;
          return (
            (await cache.match(req)) ||
            (await cache.match(fallbackUrl)) ||
            (await cache.match(self.registration.scope)) ||
            Response.error()
          );
        }),
    );
    return;
  }

  // Same-origin static assets: cache-first with background refresh
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      const fresh = await networkFetch;
      return fresh || Response.error();
    }),
  );
});
`;

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), kigttsOrtWasmPlugin(), kigttsOfflineSwPlugin()],
  base: './',
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
