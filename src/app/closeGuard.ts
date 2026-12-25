import { isTauri } from '@tauri-apps/api/core';

/**
 * Work that must finish before the app closes or locks, such as an editor's unsaved text
 * (JRN-4) and queued habit and duty writes (SAVE-1). Each flusher returns a promise that
 * resolves `false` when it couldn't save. The window closes once they all settle, or after
 * `CLOSE_TIMEOUT_MS`, so a stuck save can never keep the app from closing; Lock now locks only
 * when they all saved in time.
 */
type Flusher = () => Promise<boolean | void>;
const flushers = new Set<Flusher>();
export const CLOSE_TIMEOUT_MS = 3000;

/** Registers `fn` to run before the app closes. Returns the unregister function. */
export function onAppClose(fn: Flusher): () => void {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}

/**
 * Runs every registered flusher; resolves when all settle or the timeout passes. `ok` is false
 * when a flusher resolved `false` or failed, or the timeout came first.
 */
export function flushBeforeClose(timeoutMs = CLOSE_TIMEOUT_MS): Promise<{ ok: boolean }> {
  const all = Promise.allSettled([...flushers].map(async (f) => f())).then((results) => ({
    ok: results.every((r) => r.status === 'fulfilled' && r.value !== false),
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: boolean }>((r) => {
    timer = setTimeout(() => r({ ok: false }), timeoutMs);
  });
  return Promise.race([all, timeout]).finally(() => clearTimeout(timer));
}

/**
 * In Tauri, holds the window's close until pending saves finish (needs the
 * `core:window:allow-destroy` permission). In a plain browser, `pagehide` is best effort.
 */
let installed = false;
export async function installCloseGuard(): Promise<void> {
  if (installed) return; // StrictMode runs effects twice in development
  installed = true;
  if (!isTauri()) {
    window.addEventListener('pagehide', () => void flushBeforeClose());
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().onCloseRequested(async () => {
    await flushBeforeClose();
  });
}
