import type { Event, UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { store } from "@/state/store";
import { emitCustomEvent } from "@/lib/helper";
import { openFilePaths } from "./open";
import { hasFs, normalizeSlash, joinPath } from "./util";

interface SystemTime {
  nanos_since_epoch: number; // locale
  secs_since_epoch: number;
}

export interface FileMetaData {
  file_path: string;
  file_name: string;
  //file_type: string;
  file_text: string;
  created: SystemTime;
  last_modified: SystemTime;
  last_accessed: SystemTime;
  size: number;
  readonly: boolean;
  is_dir: boolean;
  is_file: boolean;
  is_hidden: boolean;
}

export interface SimpleFileMeta {
  file_name: string;
  file_path: string;
  created: SystemTime;
  last_modified: SystemTime;
  last_accessed: SystemTime;
  size: number;
  readonly: boolean;
  is_dir: boolean;
  is_file: boolean;
  is_hidden: boolean;
}

interface DirectoryData {
  files: FileMetaData[];
  number_of_files: number;
}

interface EventPayload {
  paths: string[];
  event: string;
}

/** A path in the dir with a hidden file or dir on the way: `.mdsilo/x` */
export function isHiddenIn(dir: string, path: string): boolean {
  const root = normalizeSlash(dir);
  const p = normalizeSlash(path);
  const rel = p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p;
  return rel.split("/").some((part) => part.startsWith("."));
}

// the only listener of dir changes: listening again replaces it
let listener: UnlistenFn | undefined;
let listenSeq = 0;
// the changes handled one after the other, as they came: a rename is
// followed once the store has its new path
let changes: Promise<void> = Promise.resolve();

/** Invoke Rust command to handle directory */
class DirectoryAPI {
  readonly dirPath: string; // path
  readonly parentDir: string | undefined;
  files: FileMetaData[] | SimpleFileMeta[] | undefined;

  constructor(dirName: string, parentDir?: string) {
    if (parentDir) {
      this.parentDir = normalizeSlash(parentDir);
      this.dirPath = normalizeSlash(joinPath(parentDir, dirName));
    } else {
      this.dirPath = normalizeSlash(dirName);
    }
  }

  /**
   * Get files with simple metadata, w/o content
   * @returns {Promise<DirectoryData>}
   */
  async listDirectory(): Promise<SimpleFileMeta[]> {
    if (!hasFs) return [];
    // an error rejects: a promise that never settles would hang the caller
    const files = await invoke<SimpleFileMeta[]>("list_directory", {
      dir: this.dirPath,
    });
    this.files = files;
    return files;
  }

  /**
   * Get files with metadata and content
   * @returns {Promise<DirectoryData>}
   */
  async getFiles(): Promise<DirectoryData> {
    if (!hasFs) return { files: [], number_of_files: 0 };
    const data = await invoke<DirectoryData>("read_directory", {
      dir: this.dirPath,
    });
    this.files = data.files;
    return data;
  }

  /**
   * Check if given path is directory
   * @returns {Promise<boolean>}
   */
  async isDir(): Promise<boolean> {
    if (!hasFs) return false;
    return await invoke<boolean>("is_dir", { path: this.dirPath });
  }

  /**
   * Return true if folder exist
   * @returns {boolean}
   */
  async exists(): Promise<boolean> {
    return await invoke("file_exist", { filePath: this.dirPath });
  }

  /**
   * Listen to changes event in a directory emited from backend
   * backend: src-tauir/src/files.rs/listen_dir
   * @param {() => void} callbackFn - callback
   * @returns {any}
   */
  async listen(callbackFn: () => void): Promise<void> {
    if (hasFs) {
      // emit
      // the backend replaces the previous watcher, if any
      invoke("listen_dir", { dir: this.dirPath }).catch((e) =>
        console.error("Failed to watch dir:", e),
      );
      // listen, replacing the previous listener: otherwise every change
      // would be handled once more each time a folder is opened
      const seq = ++listenSeq;
      listener?.();
      listener = undefined;
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const onChange = async (e: Event<EventPayload>) => {
        // console.log("listen event: ", e);
        // sync the change on listen
        const payload: EventPayload = e.payload;
        const event = payload.event;
        // FULL PATH; skip mdsilo.json, the data of Save As / Import JSON, and
        // the hidden files and dirs (.mdsilo/, .git/...), never listed
        const filePaths = payload.paths.filter(
          (f) => !f.endsWith("/mdsilo.json") && !isHiddenIn(this.dirPath, f),
        );
        if (filePaths.length === 0 && payload.paths.length > 0) return;
        // console.log("event kind: ", event);
        // console.log("file paths: ", filePaths);
        if (event === "write" || event === "close_write") {
          // the notes open (shown, beside): not under the edits, see below
          const { currentNoteId, besideNoteId } = store.getState();
          const open = [currentNoteId, besideNoteId];
          const wrotePaths = filePaths.filter((f) => !open.includes(f));
          if (wrotePaths.length > 0) await openFilePaths(wrotePaths);
        } else if (event === "renameFrom" || event === "remove") {
          // The file is gone from the path already (on Linux, delete is
          // renameFrom): only sync the store, never touch the disk here.
          // A file may already be there again, e.g. vim saves by renaming
          // the original away and then writing a new file at the path, so
          // deleting it on disk would silently delete the saved file.
          const backPaths: string[] = [];
          for (const filePath of filePaths) {
            if (await invoke<boolean>("file_exist", { filePath })) {
              backPaths.push(filePath);
              continue;
            }
            store.getState().deleteNote(filePath);
            const { currentNoteId, besideNoteId } = store.getState();
            if (
              besideNoteId &&
              (filePath === besideNoteId ||
                besideNoteId.startsWith(`${filePath}/`))
            )
              store.setState({ besideNoteId: "", notePane: "main" });
            if (
              filePath === currentNoteId ||
              currentNoteId.startsWith(`${filePath}/`)
            ) {
              store.getState().setCurrentNoteId("");
            }
          }
          if (backPaths.length > 0) await openFilePaths(backPaths);
        } else if (event === "renameTo") {
          await openFilePaths(filePaths);
          // for (const filePath of filePaths) {
          //   const res = await openFilePaths([filePath]);
          //   console.log("open rename file", filePath, res, event)
          // }
        } else if (event === "renamed") {
          // [from, to], after renameFrom and renameTo: links, issues, the
          // notes of a book follow it, as on a rename in the app
          const [from, to] = filePaths;
          if (filePaths.length === 2) {
            // apart: it may write many notes, the changes go on meanwhile
            void import("./renames").then((m) => m.followRename(from, to));
          }
          return;
        } else if (event === "create") {
          // console.log("create: ", filePaths)
          // files and dir moved into a watch folder on Linux will now be reported as rename to events instead of create events
          // open, upsert
          await openFilePaths(filePaths);
        } else {
          // CANNOT LISTEN on load
          // console.log("custom event: ", filePaths, event);
          // TODO: to handle some event
          emitCustomEvent(event, filePaths.pop() || "");
        }
        // the notes open: shown again, or asked about if edited here too
        const { currentNote } = store.getState();
        const changedOpen = filePaths.filter((f) => currentNote[f]);
        if (changedOpen.length > 0) {
          const { noteChangedOnDisk } = await import("./outsideChanges");
          for (const f of changedOpen) await noteChangedOnDisk(f);
        }
        callbackFn();
      };
      const unlisten = await getCurrentWindow().listen(
        "changes",
        (e: Event<EventPayload>) =>
          (changes = changes
            .then(() => onChange(e))
            .catch((err: unknown) =>
              console.error("Failed to handle a change of the files:", err),
            )),
      );
      if (seq !== listenSeq) {
        // listened again meanwhile
        unlisten();
      } else {
        listener = unlisten;
      }
    }
  }

  /**
   * Unlisten to previous listener
   * @returns {Promise<void>}
   */
  async unlisten(): Promise<void> {
    listenSeq++;
    listener?.();
    listener = undefined;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().emit("unlisten_dir");
  }
}

export default DirectoryAPI;
