import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { store } from "@/state/store";
import { t } from "@/i18n";
import { isInDir, joinPaths, normalizeSlash } from "@/workspace/util";

export type Volume = { name: string; path: string };

export type Storage = {
  /** the app has the access to all files: any folder opens, as on desktop */
  granted: boolean;
  /** the storage of the device, then e.g. an SD card */
  volumes: Volume[];
  /** the workspace without the access, deleted with the app */
  privateWorkspace: string;
};

/** in the dir of the app, where folders of the user are not */
export const isPrivateDir = (dir: string, state: Storage) =>
  dir === state.privateWorkspace || isInDir(dir, state.privateWorkspace);

const ASKED_KEY = "mdsilo-storage-asked";

export const storageState = () => invoke<Storage>("android_storage");

/**
 * Explain and ask for the access to all files; Android shows a page of its
 * settings for it.
 */
export async function askForStorage(reason: string): Promise<Storage> {
  const state = await storageState();
  if (state.granted) return state;
  localStorage.setItem(ASKED_KEY, "1");
  const ok = await ask(
    `${reason}\n\n${t("On the next page, turn on the access to all files for mdSilo.")}`,
    { title: t("Access to files") },
  );
  return ok ? invoke<Storage>("android_request_storage") : state;
}

/** the default workspace, see android_workspace; created if missing */
export const androidWorkspace = async (): Promise<string> =>
  normalizeSlash(await invoke<string>("android_workspace"));

/**
 * The folder to open on startup: that of the setting (`wanted`, the first one
 * to be opened), else the default workspace.
 *
 * Asks for the access on the first start, and again if the folder needs it:
 * without it Android shows the folder as an empty one.
 */
export async function androidStartupDir(wanted: string[]): Promise<string> {
  let state = await storageState();
  const isPrivate = (dir: string) => isPrivateDir(dir, state);
  const needsAccess = wanted.length > 0 && !isPrivate(wanted[0]);
  if (!state.granted && (needsAccess || !localStorage.getItem(ASKED_KEY))) {
    state = await askForStorage(
      needsAccess
        ? t("mdSilo needs the access to files to open {dir}.", {
            dir: wanted[0],
          })
        : t(
            "Notes and books are kept as files in Documents/mdSilo, or in any folder you open, also when mdSilo is uninstalled. Without the access to files they are deleted with the app.",
          ),
    );
  }
  // notes made without the access are copied out now, also if another folder is
  // opened: they would be deleted with the app
  // maybe beside a Documents/mdSilo with other notes: opened in their place
  let movedTo: string | undefined;
  if (
    state.granted &&
    (await invoke<boolean>("is_dir", { path: state.privateWorkspace }))
  )
    movedTo = await androidWorkspace();
  for (const dir of wanted) {
    if (movedTo && isPrivate(dir)) return movedTo;
    if (isPrivate(dir) === state.granted) continue;
    if (await invoke<boolean>("is_dir", { path: dir })) return dir;
  }
  return movedTo ?? androidWorkspace();
}

/**
 * The folder `wanted` was not opened as the access to files is not given: the
 * private one is, in its place.
 */
export async function needsAccessAgain(
  wanted: string,
  opened: string,
): Promise<boolean> {
  const state = await storageState();
  return (
    !state.granted &&
    isPrivateDir(opened, state) &&
    !isPrivateDir(wanted, state)
  );
}

/** the paths of files which are only copies in the cache, see `openOnAndroid` */
const copies = new Set<string>();
export const markCopy = (path: string) => copies.add(normalizeSlash(path));
export const isCopy = (path: string) => copies.has(normalizeSlash(path));

/**
 * Copy the files picked which are only copies in the cache into the folder
 * open, not over those there: edits would be lost in the cache.
 * @returns the paths of all, in the same order
 */
export async function bringIn(paths: string[]): Promise<string[]> {
  const dir = store.getState().initDir || (await androidWorkspace());
  const brought: string[] = [];
  for (const path of paths) {
    if (!isCopy(path)) {
      brought.push(path);
      continue;
    }
    const name = path.split("/").pop() ?? "file";
    const dot = name.lastIndexOf(".");
    const [stem, ext] =
      dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let to = await joinPaths(dir, [name]);
    for (let i = 1; await invoke<boolean>("file_exist", { filePath: to }); i++)
      to = await joinPaths(dir, [`${stem}-${i}${ext}`]);
    if (!(await invoke<boolean>("copy_file", { srcPath: path, toPath: to })))
      throw new Error(`Failed to copy ${name}`);
    brought.push(normalizeSlash(to));
  }
  return brought;
}
