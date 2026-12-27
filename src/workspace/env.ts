/* eslint-disable @typescript-eslint/no-explicit-any */

export const isTauri = Boolean(
  typeof window !== "undefined" &&
  window !== undefined &&
  ((window as any).__TAURI_INTERNALS__ !== undefined ||
    (window as any).__TAURI__ !== undefined) &&
  (window as any).promisified !== null,
);

/** web version, built by vite.web.config.ts, files are stored in IndexedDB */
export const isWeb =
  typeof __MDSILO_WEB__ !== "undefined" && __MDSILO_WEB__ === true;

/** the Android app: one window, files picked by the system's picker */
export const isAndroid =
  isTauri && !isWeb && /\bAndroid\b/.test(navigator.userAgent);

/** the desktop app: windows, folders picked anywhere, the self updater */
export const isDesktop = isTauri && !isWeb && !isAndroid;

/** has a file system backend: disk on Tauri, IndexedDB on web */
export const hasFs = isTauri || isWeb;
