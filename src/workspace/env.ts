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

/** has a file system backend: disk on Tauri, IndexedDB on web */
export const hasFs = isTauri || isWeb;
