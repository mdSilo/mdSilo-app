import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { movedPath } from "./util";

/**
 * What the files of the notes open are known to hold, by path: as read, or as
 * last saved. A file with something else was changed by another program (a
 * sync drive, git, an editor): a save does not write over it, the user is
 * asked first (see outsideChanges.ts).
 */
const known = new Map<string, string>();

export const knownText = (path: string) => known.get(path);
export const setKnownText = (path: string, text: string) =>
  void known.set(path, text);

export type NoteConflict = {
  /** the text of the editor, not saved */
  mine: string;
  /** the text of the file */
  theirs: string;
};

/** The notes edited here and changed outside too, by path, to be asked about */
export const useNoteConflicts = create<{
  conflicts: Record<string, NoteConflict>;
}>(() => ({ conflicts: {} }));

export const conflictOf = (path: string): NoteConflict | undefined =>
  useNoteConflicts.getState().conflicts[path];

export const setConflict = (path: string, conflict?: NoteConflict) =>
  useNoteConflicts.setState(({ conflicts }) => {
    const next = { ...conflicts };
    if (conflict) next[path] = conflict;
    else delete next[path];
    return { conflicts: next };
  });

/**
 * A file or dir renamed or moved: the notes to be asked about are at their new
 * paths, or a choice would write the file at the old one again.
 */
export function moveConflicts(from: string, to: string) {
  for (const [path, conflict] of Object.entries(
    useNoteConflicts.getState().conflicts,
  )) {
    const moved = movedPath(path, from, to);
    // one there already: its text is not to be lost either
    if (!moved || moved === path || conflictOf(moved)) continue;
    setConflict(moved, conflict);
    setConflict(path);
  }
}

/** The text of the file now, undefined if it is gone or can not be read. */
export async function readText(path: string): Promise<string | undefined> {
  try {
    const text = await invoke<unknown>("read_file", { filePath: path });
    if (typeof text !== "string") return undefined;
    // a file that is not there reads as an empty one
    if (!text && !(await invoke("file_exist", { filePath: path })))
      return undefined;
    return text;
  } catch {
    return undefined;
  }
}

/**
 * Before `text` is saved to `path`: false if the file was changed outside.
 * The text is kept in the conflict then, to be written once the user chose.
 */
export async function maySave(path: string, text: string): Promise<boolean> {
  const asked = conflictOf(path);
  if (asked) {
    setConflict(path, { ...asked, mine: text });
    return false;
  }
  const before = known.get(path);
  if (before === undefined) return true;
  const theirs = await readText(path);
  if (theirs === undefined || theirs === before || theirs === text) return true;
  setConflict(path, { mine: text, theirs });
  return false;
}
