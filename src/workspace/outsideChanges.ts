import { invoke } from "@tauri-apps/api/core";
import { store } from "@/state/store";
import { reloadOpenNote } from "./noteReloads";
import { cancelSave, flushSave, hasPendingSave } from "./pendingSaves";
import {
  conflictOf,
  knownText,
  readText,
  setConflict,
  setKnownText,
  useNoteConflicts,
} from "./savedText";
import { isInDir } from "./util";

/**
 * The notes open whose files another program changed: shown again if nothing
 * is unsaved here, or else the user chooses which text to keep.
 */

// the records of the notes open are read from their files, or were just
// written to them: what the files hold
store.subscribe((state, prev) => {
  if (state.currentNote === prev.currentNote) return;
  for (const [id, note] of Object.entries(state.currentNote)) {
    if (note !== prev.currentNote[id] && !note.is_dir)
      setKnownText(note.file_path, note.content);
  }
});

const isOpen = (path: string) => Boolean(store.getState().currentNote[path]);

/** Show the text of the file in the editor of the note, in place of its own. */
function showText(path: string, content: string) {
  cancelSave(path);
  setKnownText(path, content);
  store.getState().updateNote({ id: path, content });
  if (!isOpen(path)) return;
  store.setState((state) => ({
    currentNote: {
      ...state.currentNote,
      [path]: { ...state.currentNote[path], content },
    },
  }));
  reloadOpenNote([path]);
}

/** The file of a note may have been changed outside: load it if it was. */
export async function noteChangedOnDisk(path: string): Promise<void> {
  // twice at most: typed while the file was read
  for (let i = 0; i < 2; i++) {
    if (!isOpen(path)) return;
    // the edits not saved yet: the save finds the change, and asks
    await flushSave(path);
    if (conflictOf(path)) return;
    const text = await readText(path);
    if (text === undefined || !isOpen(path) || text === knownText(path)) return;
    if (!hasPendingSave(path)) {
      showText(path, text);
      return;
    }
  }
  await flushSave(path);
}

/** `Foo.md` -> `Foo (conflict 2026-12-22 1530).md`, as the sync names them. */
function conflictPath(path: string, n: number): string {
  const now = new Date();
  const two = (x: number) => String(x).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ` +
    `${two(now.getHours())}${two(now.getMinutes())}`;
  const dot = path.lastIndexOf(".");
  const [stem, ext] =
    dot > path.lastIndexOf("/") + 1
      ? [path.slice(0, dot), path.slice(dot)]
      : [path, ""];
  return `${stem} (conflict ${stamp}${n > 1 ? ` ${n}` : ""})${ext}`;
}

/** Write the text to a new file next to the note. */
async function saveCopy(path: string, text: string): Promise<string> {
  let copy = "";
  for (
    let n = 1;
    !copy || (await invoke("file_exist", { filePath: copy }));
    n++
  )
    copy = conflictPath(path, n);
  if (!(await invoke<boolean>("write_file", { filePath: copy, text })))
    throw new Error(`Could not write ${copy}`);
  return copy;
}

/** What to do with the text of the editor: write it over the file, drop it, copy it */
export type ConflictChoice = "mine" | "theirs" | "both";

// the conflicts being resolved or copied, by path: one at a time each
const resolving = new Map<string, Promise<void>>();

function resolveOnce(path: string, run: () => Promise<void>): Promise<void> {
  const promise = run().finally(() => {
    if (resolving.get(path) === promise) resolving.delete(path);
  });
  resolving.set(path, promise);
  return promise;
}

/**
 * The choice of the user for a note changed on both sides. Chosen again while
 * it is done (a double click): the first choice holds.
 */
export function resolveConflict(
  path: string,
  choice: ConflictChoice,
): Promise<void> {
  return (
    resolving.get(path) ?? resolveOnce(path, () => applyChoice(path, choice))
  );
}

/** The note is of the workspace open, or of the files open. */
function isListed(path: string): boolean {
  const { notes, initDir } = store.getState();
  return notes.has(path) || Boolean(initDir && isInDir(path, initDir));
}

async function applyChoice(
  path: string,
  choice: ConflictChoice,
): Promise<void> {
  // typed since: of the text of the editor too
  await flushSave(path);
  const conflict = conflictOf(path);
  if (!conflict) return;
  const { mine, theirs } = conflict;

  if (choice === "mine") {
    // the file as the user was told of: changed again since, it is asked again
    const now = await readText(path);
    if (now !== undefined && now !== theirs && now !== mine) {
      setConflict(path, { mine: conflictOf(path)?.mine ?? mine, theirs: now });
      return;
    }
    // the conflict is kept until the file is written: if it fails, the text
    // is still there, to choose again
    let text: string;
    do {
      text = conflictOf(path)?.mine ?? mine;
      if (!(await invoke<boolean>("write_file", { filePath: path, text })))
        throw new Error(`Could not write ${path}`);
      // saved meanwhile: to the conflict, see maySave
    } while ((conflictOf(path)?.mine ?? text) !== text);
    setConflict(path);
    showText(path, text);
    return;
  }

  if (choice === "both") {
    const copy = await saveCopy(path, mine);
    // in the tree now: the watcher does not tell the writes of the app. Not
    // in the tree of another workspace, opened before the choice
    if (isListed(path)) {
      try {
        const { openFilePaths } = await import("./open");
        await openFilePaths([copy]);
      } catch (e) {
        // the copy is written: choosing again would write one more
        console.error(`Failed to list ${copy}`, e);
      }
    }
  }
  const text = (await readText(path)) ?? theirs;
  setConflict(path);
  showText(path, text);
}

/** Before the app closes: the texts not chosen yet are kept as copies. */
export async function keepConflicts(): Promise<void> {
  // the choices being done first, their failures are of the prompt
  await Promise.allSettled(resolving.values());
  for (const path of Object.keys(useNoteConflicts.getState().conflicts)) {
    try {
      await (resolving.get(path) ??
        resolveOnce(path, async () => {
          const conflict = conflictOf(path);
          if (!conflict) return;
          await saveCopy(path, conflict.mine);
          setConflict(path);
        }));
    } catch (e) {
      // the other notes are kept all the same
      console.error(`Failed to keep the edits of ${path}`, e);
    }
  }
}
