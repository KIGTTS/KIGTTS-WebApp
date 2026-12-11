// Lightweight LIFO back-handler registry shared by Modals, Onboarding, QuickTextEditor,
// Fullscreen Subtitle, Browser popstate, and iOS Lower-Edge Swipe-Back.

type BackHandler = () => boolean;

const handlers: Array<{ id: number; fn: BackHandler }> = [];
let nextId = 1;
let lastBackTimestamp = 0;

export function markBackHandled(): void {
  lastBackTimestamp = performance.now();
}

export function wasBackRecentlyHandled(windowMs = 180): boolean {
  return performance.now() - lastBackTimestamp < windowMs;
}

export function registerBackHandler(fn: BackHandler): () => void {
  const id = nextId++;
  handlers.push({ id, fn });
  return () => {
    const idx = handlers.findIndex((h) => h.id === id);
    if (idx >= 0) handlers.splice(idx, 1);
  };
}

export function hasCustomBackHandler(): boolean {
  return handlers.length > 0;
}

export function dispatchCustomBackHandler(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i].fn()) return true;
  }
  return false;
}
