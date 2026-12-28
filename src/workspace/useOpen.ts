import { invoke } from "@tauri-apps/api/core";
import { NoteMap, store, type Store } from "@/state/store";
import { shownViewType } from "@/state/viewReducer";
import {
  openDirDilog,
  openDir,
  listDir,
  openFilePath,
  openFilePaths,
  openFileDilog,
  saveDilog,
  loadDir,
  openJSONFilePath,
} from "@/workspace/open";
import {
  normalizeSlash,
  getDirPath,
  getParentDir,
  getBaseName,
  joinPaths,
  isInDir,
  isAndroid,
  isWeb,
} from "@/workspace/util";
import {
  androidStartupDir,
  androidWorkspace,
  bringIn,
  isCopy,
  needsAccessAgain,
} from "@/host/android/storage";
import DirectoryAPI from "@/workspace/directory";
import { flushSave } from "@/workspace/pendingSaves";
import { noteClosed } from "@/workspace/noteReloads";
import { writeAllFile, writeFile } from "@/workspace/write";
import { rmFileNameExt } from "@/workspace/process";
import { READING_DIR, WRITING_DIR, resolveLayout } from "@/workspace/layout";
import { syncFeeds } from "@/feed/feedSync";
import { t } from "@/i18n";

const openFiles = async (multi = true) => {
  const filePaths = await openFileDilog(["md"], multi);
  // console.log("file path", filePaths);
  const openPaths = typeof filePaths === "string" ? [filePaths] : filePaths;
  if (openPaths?.some(isCopy)) {
    // Android, files not on the device: copied into the folder open, which
    // stays open, shown in the explorer; none open: the default one
    if (!store.getState().initDir) await listInitDir(await androidWorkspace());
    const brought = await bringIn(openPaths);
    const { initDir } = store.getState();
    if (initDir) await listDir(initDir, false);
    await openFilePaths(brought);
    store.getState().setIsSidebarOpen(true);
    return;
  }
  if (openPaths && openPaths.length > 0) {
    const onePath = openPaths[0];
    const parentDir = await getDirPath(onePath);
    // console.log("dir path", parentDir);
    const opened = openPaths.map(normalizeSlash);
    await keepOpenNote(
      (id) => opened.includes(id),
      async () => {
        cleanStore();
        store.getState().setCurrentDir(parentDir);
        store.getState().upsertRecentDir(parentDir);
        // these files alone are shown: their dirs are not listed, and files
        // are only added to a listed one (addToListedDir)
        for (const path of openPaths) {
          store.getState().upsertTree(await getParentDir(path), []);
        }
        await openFilePaths(openPaths);
      },
    );
    // a phone has it closed, and the files are only shown there
    if (isAndroid) store.getState().setIsSidebarOpen(true);
  }
};

export const onOpenFile = async () => await openFiles();

export const onOpenDir = async () => {
  const dirPath = await openDirDilog();
  // console.log("dir path", dirPath);
  if (dirPath && typeof dirPath === "string") {
    await keepOpenNote(isIn(dirPath), async () => {
      cleanStore();
      const normalizedDir = await getDirPath(dirPath);
      await setWorkspace(normalizedDir);
      store.getState().setCurrentDir(normalizedDir);
      store.getState().upsertRecentDir(normalizedDir);
      // console.log("rencent dir path", store.getState().recentDir);
      await openDir(normalizedDir);
      await expandLayoutRoots(normalizedDir);
    });
  }
};

/** Set the folder as the workspace, with its layout (see workspace/layout). */
async function setWorkspace(dir: string) {
  const layout = await resolveLayout(dir);
  store.getState().setLayout(layout);
  store.getState().setInitDir(dir);
  // the feeds of the workspace, e.g. subscribed on another device
  if (layout === "workspace") void syncFeeds();
}

/** In the workspace layout, the sidebar shows reading/ and writing/ expanded. */
async function expandLayoutRoots(dir: string) {
  if (store.getState().layout !== "workspace") return;
  for (const name of [READING_DIR, WRITING_DIR]) {
    const root = await joinPaths(dir, [name]);
    await listDir(root, false);
    store.getState().toggleExpandedDir(normalizeSlash(root), true);
  }
}

// used for list init dir:
// SidebarNotes init Open Folder,
// File Drop(SidebarNotesBar Dropdown-Folder, SideMenu/FileButton Dropdown-Folder)
export const onListDir = async () => {
  const dirPath = await openDirDilog();
  // console.log("dir path", dirPath);
  if (dirPath && typeof dirPath === "string") {
    await keepOpenNote(isIn(dirPath), async () => {
      cleanStore();
      const normalizedDir = await getDirPath(dirPath);
      // console.log("rencent dir path", store.getState().recentDir);
      await listInitDir(normalizedDir);
    });
  }
};

// use for list init dir
// onListDir
// SidebarHistory, to recent dir
/** Opening a folder taking longer than this shows what it waits on. */
export const OPEN_SLOW_MS = 8000;
let reporting = 0;

/**
 * Run an opening of a folder, telling in the explorer (openProblem) what
 * fails, or what it waits on if it takes long: on a phone, there is no
 * console to look at.
 */
export async function reportOpening<T>(
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  // within another one: that one tells
  if (reporting > 0) return run();
  reporting += 1;
  const { setOpenProblem } = store.getState();
  setOpenProblem(undefined);
  const slow = setTimeout(() => {
    void stuckOn().then((on) =>
      setOpenProblem(
        on
          ? t("{action} is taking long, waiting on {on}.", {
              action: label,
              on,
            })
          : t("{action} is taking long.", { action: label }),
      ),
    );
  }, OPEN_SLOW_MS);
  try {
    const result = await run();
    setOpenProblem(undefined);
    return result;
  } catch (e) {
    setOpenProblem(
      t("{action} failed: {error}", { action: label, error: describeError(e) }),
    );
    throw e;
  } finally {
    clearTimeout(slow);
    reporting -= 1;
  }
}

/**
 * The settings loading for long (web: from IndexedDB): the folder is opened
 * once they are, tell what it waits on. Cancel once loaded.
 */
export function reportSlowSettings(): { cancel: () => void } {
  const slow = setTimeout(() => {
    void stuckOn().then((on) =>
      store.getState().setOpenProblem(
        on
          ? t("{action} is taking long, waiting on {on}.", {
              action: t("Loading the settings"),
              on,
            })
          : t("{action} is taking long.", {
              action: t("Loading the settings"),
            }),
      ),
    );
  }, OPEN_SLOW_MS);
  return { cancel: () => clearTimeout(slow) };
}

/**
 * An error, with where it was thrown: the first frames of its stack, for a
 * report from a phone (no console there). A stack overflow repeats one frame:
 * shown once.
 */
export function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const frames = (e.stack ?? "")
    .split("\n")
    .map((line) => line.trim())
    // V8 repeats the message as the first line
    .filter((line) => line && !line.startsWith(`${e.name}:`));
  const unique = frames.filter((line, i) => frames.indexOf(line) === i);
  const at = unique.slice(0, 6).join(" | ");
  return `${e.name}: ${e.message}${at ? ` [${at}]` : ""}`;
}

/** The commands running for long, web: the store in the browser. */
async function stuckOn(): Promise<string> {
  if (!isWeb) return "";
  const { stuckCommands } = await import("@/host/web/core");
  return stuckCommands(OPEN_SLOW_MS / 2)
    .slice(0, 3)
    .map((c) => `${c.cmd} (${Math.round(c.ms / 1000)}s)`)
    .join(", ");
}

export const listInitDir = async (dirPath: string) => {
  store.setState({ isStartupDone: true });
  // shown in the explorer until the folder shows, or fails
  store.getState().setOpeningDir(dirPath);
  try {
    return await reportOpening(t("Opening {dir}", { dir: dirPath }), () =>
      listInitDirNow(dirPath),
    );
  } finally {
    if (store.getState().openingDir === dirPath)
      store.getState().setOpeningDir(undefined);
  }
};

let initDirSeq = 0;

const listInitDirNow = async (dirPath: string) => {
  const seq = ++initDirSeq;
  try {
    await setWorkspace(dirPath);
    if (seq !== initDirSeq) return;
    store.getState().upsertRecentDir(dirPath);
    // listen on init dir only
    await listDir(dirPath);
    if (seq !== initDirSeq) return;
    await expandLayoutRoots(dirPath);
    if (seq !== initDirSeq) return;
    // the folder shows (the explorer, the views of a folder) once it is
    // listed: not as an empty one meanwhile, or for good if listing fails
    store.getState().setCurrentDir(dirPath);
  } catch (e) {
    // back to no folder, where the history can be clicked again
    if (seq === initDirSeq && store.getState().initDir === dirPath) {
      store.getState().setInitDir(undefined);
      store.getState().setLayout(undefined);
      store.getState().setCurrentDir(undefined);
    }
    throw e;
  }
  // all notes with content, e.g. for backlinks and search
  void loadDir(dirPath);
};

/** Open the workspace again from scratch, e.g. once its layout changed. */
export const reopenWorkspace = async (dirPath: string) => {
  await keepOpenNote(isIn(dirPath), async () => {
    cleanStore();
    await listInitDir(dirPath);
  });
};

/** The folder to open on startup as the setting says, '' for none. */
export const startupDir = (
  state: Pick<Store, "openOnStartup" | "recentDir" | "pinnedDir">,
): string => {
  if (state.openOnStartup === "previous") {
    const recent = state.recentDir ?? [];
    return recent[recent.length - 1] ?? "";
  }
  return state.openOnStartup === "pinned" ? state.pinnedDir : "";
};

let isWebWorkspaceOpening = false;

const OPEN_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Web, Android: there is always a folder to work in, notes live in IndexedDB or
 * in Documents/mdSilo. Open the folder of the setting (previous or pinned), the
 * pinned folder, or the default workspace `mdSilo`, so the views depending on a folder (issues,
 * chronicle, graph...) are available on startup. A failure (e.g. the browser
 * closed the database meanwhile) is tried again.
 */
export const openWebWorkspace = async (): Promise<string | undefined> => {
  if (store.getState().currentDir || isWebWorkspaceOpening) return;
  isWebWorkspaceOpening = true;
  try {
    return await reportOpening(t("Opening the workspace"), retryOpening);
  } finally {
    isWebWorkspaceOpening = false;
  }
};

async function retryOpening(): Promise<string | undefined> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openWebWorkspaceOnce();
    } catch (e) {
      console.error(`Failed to open the workspace (${attempt}):`, e);
      if (attempt >= OPEN_ATTEMPTS) throw e;
      await sleep(500 * attempt);
      // opened meanwhile, e.g. by a click on the history
      if (store.getState().currentDir) return;
    }
  }
}

async function openWebWorkspaceOnce(): Promise<string | undefined> {
  const state = store.getState();
  const candidates = [startupDir(state), state.pinnedDir].filter(
    (d): d is string => Boolean(d),
  );
  if (isAndroid) {
    const dir = await androidStartupDir(candidates.map(normalizeSlash));
    if (store.getState().currentDir) return dir;
    await listInitDir(dir);
    // refused now: still the previous folder, to ask for on the next start;
    // not if the user opened another one meanwhile
    const { openOnStartup, upsertRecentDir } = store.getState();
    if (
      openOnStartup === "previous" &&
      candidates[0] &&
      (await needsAccessAgain(normalizeSlash(candidates[0]), dir)) &&
      store.getState().initDir === dir
    )
      upsertRecentDir(candidates[0]);
    return dir;
  }
  for (const dir of candidates) {
    let isDir = false;
    try {
      isDir = await new DirectoryAPI(dir).isDir();
    } catch (e) {
      console.error(`Failed to check ${dir}:`, e);
    }
    if (isDir) {
      await listInitDir(normalizeSlash(dir));
      return dir;
    }
  }
  // create the default workspace if missing
  const dir = await invoke<string>("create_mdsilo_dir");
  if (dir && !store.getState().currentDir) {
    await listInitDir(normalizeSlash(dir));
    return dir;
  }
}

// use for list sub-dir:
// SidebarNoteLink, to sub-dir
// SidebarNotesBar, to upper-dir
export const listDirPath = async (dirPath: string, noCache = true) => {
  // console.log("dir path", dirPath);
  const normalizedDir = await getDirPath(dirPath);
  store.getState().setCurrentDir(normalizedDir);
  if (noCache) {
    store.getState().setNoteTree({});
    store.getState().setExpandedDirs({});
    // console.log("rencent dir path", store.getState().recentDir);
    await listDir(normalizedDir, false);
  } else {
    const itemList = store.getState().noteTree[normalizedDir];
    if (!itemList) {
      await listDir(normalizedDir, false);
    }
  }
};

export const openJsonFile = async () => {
  const onePath = await openFileDilog(["json"], false);
  // console.log("json file path", onePath, typeof onePath);
  if (onePath && typeof onePath === "string") {
    // workflow:
    // 0- open json file
    const jsonData = await openJSONFilePath(onePath);
    // console.log('json data: ', jsonData);
    if (jsonData) {
      // 1- build a folder to save markdown files
      // Android: it may be a copy in the cache, no place for notes
      const parentDir = isCopy(onePath)
        ? await androidWorkspace()
        : await getDirPath(onePath);
      const jsonName = (await getBaseName(onePath))[0];
      const dirName = await joinPaths(parentDir, [rmFileNameExt(jsonName)]);
      // 2- json to markdown files and save
      const notes = Object.values(jsonData.notesobj);
      const usedNames = new Set<string>();
      for (const note of notes) {
        const rawTitle =
          String(note.title ?? "Untitled")
            .replace(/[\\/:*?"<>|\0]+/g, "_")
            .replace(/^\.+/, "")
            .trim() || "Untitled";
        let name = rawTitle;
        for (let i = 1; usedNames.has(name.toLowerCase()); i++)
          name = `${rawTitle}-${i}`;
        usedNames.add(name.toLowerCase());
        const content = note.content;
        const filePath = await joinPaths(dirName, [`${name}.md`]);
        await writeFile(filePath, content);
      }
      // 3- open that folder
      await listInitDir(dirName);
    }
  }
};

export const onSave = async () => {
  const dir = await saveDilog("mdsiloFolder");
  if (!dir) return;
  const normalizedDir = normalizeSlash(dir);
  // console.log("save dir path", dir, normalizedDir);
  const notesObj = store.getState().notes;
  await writeAllFile(normalizedDir, notesObj);
  store.getState().setCurrentDir(normalizedDir);
};

const isIn = (dir: string) => (id: string) => isInDir(id, dir);

// the note to show again once what is being opened is
let reopening: { id: string } | undefined;

/**
 * Open other files or another folder by `open`, which cleans the store. The
 * note open is shown again, from its file, if it is among them; its view is
 * left otherwise: there is no record of it any more to edit and save it by.
 */
async function keepOpenNote(
  isOpened: (noteId: string) => boolean,
  open: () => Promise<void>,
) {
  // still being opened again by the opening before: this one takes over
  const id = store.getState().currentNoteId || reopening?.id || "";
  const mine = id && isOpened(normalizeSlash(id)) ? { id } : undefined;
  reopening = mine;
  if (id && !mine) noteClosed(id);
  try {
    await open();
  } finally {
    // failed too: the note is what is left to work on
    if (mine && reopening === mine) {
      try {
        await showAgain(id);
      } catch (e) {
        // not thrown: it would hide the error of the opening
        console.error(`Failed to show ${id} again`, e);
        noteClosed(id);
      } finally {
        if (reopening === mine) reopening = undefined;
      }
    }
  }
}

async function showAgain(id: string) {
  // gone to another note or view meanwhile
  const isLeft = () =>
    shownViewType() !== "md" || store.getState().currentNoteId !== "";
  if (isLeft()) return;
  // a note of a folder inside is not listed yet
  const known =
    store.getState().notes.has(id) || (await openFilePath(id, false));
  if (isLeft()) return;
  // the editor is made again by the view of the note (writer/Note)
  if (known) store.getState().setCurrentNoteId(id);
  else noteClosed(id);
}

function cleanStore() {
  initDirSeq++;
  // before the folder is unset: the history shows meanwhile, and would open
  // the previous folder over the one being opened
  store.setState({ isStartupDone: true });
  void flushSave().catch(() => undefined);
  // cleaning store, *first tree then notes*
  store.getState().setNoteTree({});
  store.getState().setExpandedDirs({});
  store.getState().setNotes(NoteMap.EMPTY);
  store.getState().setCurrentDir(undefined);
  store.getState().setCurrentNoteId("");
  store.setState({
    currentNote: {},
    besideNoteId: "",
    besideDrawing: "",
    notePane: "main",
  });
  store.getState().setLayout(undefined);
  store.getState().setIsLoaded(false);
  store.getState().setIsLoading(false);
}
