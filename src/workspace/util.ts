/* eslint-disable @typescript-eslint/no-explicit-any */
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { store, NotesData } from "@/state/store";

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

/**
 * URL prefix to load local assets, e.g. `${protocol}${dir}/assets/a.png`
 */
export const getAssetProtocol = (): string => {
  if (isWeb) {
    // the web stand-in of convertFileSrc returns an URL served from IndexedDB
    return new URL(convertFileSrc("/"), window.location.href).href.replace(
      /\/$/,
      "",
    );
  }
  return navigator.platform.startsWith("Win")
    ? "https://asset.localhost/"
    : "asset://";
};

export const setWindowTitle = (title: string, inLoading?: boolean): void => {
  if (hasFs) {
    const isLoading = inLoading ?? store.getState().isLoading;
    void getCurrentWindow()
      .setTitle(`${title} ${isLoading ? " --- Loading ---" : ""}`)
      .catch(() => undefined);
  }
};

/**
 * Normalize slashes of a file path, sync version
 * @param {string} path
 * @returns {string}
 */
export const normalizeSlash = (path: string): string => {
  // replace all '\' to '/'
  path = path.replace(/\\/g, "/");
  // not end with '/', consistent with rust end: paths::normalize_slash
  return trimSlash(path, "end") || "/";
};

/**
 * Join multi path parts into a string. sync version
 * @param {string[]} ...args paths
 * @returns {string}
 */
/** an absolute path: /a, C:/a, C:\\a, //host/a */
export const isAbsolutePath = (path: string): boolean =>
  /^([a-zA-Z]:)?[\\/]/.test(path);

/**
 * The path relative to dir, with `/`, if in it; others as they are.
 * Stored in the workspace (e.g. issues.json), so it moves with it.
 */
export const toWorkspacePath = (dir: string, path: string): string => {
  const root = normalizeSlash(dir);
  const p = normalizeSlash(path);
  const prefix = root === "/" ? "/" : `${root}/`;
  return p.startsWith(prefix) && p.length > prefix.length
    ? p.slice(prefix.length)
    : path;
};

/**
 * The path after `from` (a file or dir) moved to `to`: `path` itself, or a
 * path in it; undefined if not moved.
 */
export const movedPath = (
  path: string,
  from: string,
  to: string,
): string | undefined =>
  path === from
    ? to
    : from && path.startsWith(`${from}/`)
      ? to + path.slice(from.length)
      : undefined;

/** The absolute path of a path stored relative to dir; absolute as is. */
export const fromWorkspacePath = (dir: string, path: string): string =>
  !path || isAbsolutePath(path)
    ? path
    : `${trimSlash(normalizeSlash(dir), "end")}/${path}`;

export const joinPath = (...args: string[]): string => {
  if (args.length === 0) {
    return ".";
  }

  let joined: string | undefined = undefined;
  for (const arg of args) {
    if (arg.length > 0) {
      if (joined === undefined) {
        joined = trimSlash(normalizeSlash(arg), "end");
      } else {
        joined += `/${trimSlashAll(arg)}`;
      }
    }
  }
  return joined || ".";
};

/**
 * Join multi path parts to a string as path, async, invoke rust end
 * @param {string} root path root
 * @param {string[]} parts path parts
 * @returns {Promise<string>} joined path
 */
export const joinPaths = async (
  root: string,
  parts: string[],
): Promise<string> => {
  return await invoke("join_paths", { root, parts });
};

/**
 * create dir
 * @param {string} dirPath
 * @returns {Promise<boolean>}
 */
export const createDirRecursive = async (dirPath: string): Promise<boolean> => {
  return await invoke("create_dir_recursive", { dirPath });
};

/**
 * delete dir or file
 * @param {string[]} paths
 * @returns {Promise<boolean>}
 */
export const deleteFiles = async (paths: string[]): Promise<boolean> => {
  return await invoke("delete_files", { paths });
};

/**
 * rename dir or file
 * @param {string} fromPath
 * @param {string} toPath
 * @returns {Promise<boolean>}
 */
export const renameFile = async (
  fromPath: string,
  toPath: string,
): Promise<boolean> => {
  return await invoke("rename_file", { fromPath, toPath });
};

/**
 * Get dir path of the file path, the path must be existing on disk
 * parent dir for file, and self for dir
 * @param {string} path
 * @returns {Promise<string>}
 */
export const getDirPath = async (path: string): Promise<string> => {
  return await invoke("get_dirpath", { path });
};

/**
 * Get parent dir path of the file/dir path
 * @param {string} path
 * @returns {Promise<string>}
 */
export const getParentDir = async (path: string): Promise<string> => {
  return await invoke("get_parent_dir", { path });
};

/**
 * get basename of file or dir
 * @returns {Promise<[string, boolean]>} [name, is_file]
 */
export const getBaseName = async (
  filePath: string,
): Promise<[string, boolean]> => {
  return await invoke<[string, boolean]>("get_basename", { filePath });
};

/**
 * trim slash or backslash
 * @param txt
 * @param mode start or end
 * @returns triemed txt
 */
function trimSlash(txt: string, mode = "start") {
  if (mode === "start") {
    while (txt.startsWith("/") || txt.startsWith("\\")) {
      txt = txt.substring(1);
    }
    return txt;
  } else {
    while (txt.endsWith("/") || txt.endsWith("\\")) {
      txt = txt.substring(0, txt.length - 1);
    }
    return txt;
  }
}
// export for test
export function trimSlashAll(txt: string) {
  const txt0 = trimSlash(txt);
  const txt1 = trimSlash(txt0, "end");
  return txt1;
}

//
export const buildNotesJson = () => {
  const isloaded = store.getState().isLoaded;
  const notesobj = store.getState().notes.toRecord();
  const notetree = store.getState().noteTree;
  const activities = store.getState().activities;
  const notesData: NotesData = { isloaded, notesobj, notetree, activities };
  const notesJson = JSON.stringify(notesData);
  return notesJson;
};
