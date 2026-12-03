import { store } from "@/state/store";
import { linkTitlesOf, rewriteNoteLinks } from "@/lib/mdlink";
import { writeFile } from "@/workspace/write";
import { flushSave } from "@/workspace/pendingSaves";
import { loadDir } from "@/workspace/open";
import { noteContent } from "@/lib/contentCache";

const LOAD_TIMEOUT_MS = 5000;

/**
 * Make sure all the notes are loaded (with content, or what they link to
 * from the index), otherwise the links in the notes not opened yet would be
 * missed.
 * Wait for the load at most `timeout` ms then go on with what we have.
 */
export const ensureNotesLoaded = async (timeout = LOAD_TIMEOUT_MS) => {
  const { isLoaded, initDir } = store.getState();
  if (isLoaded || !initDir) return;

  await new Promise<void>((resolve) => {
    let unsubscribe = () => {};
    const timer = setTimeout(() => done(), timeout);
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    unsubscribe = store.subscribe((state) => {
      if (state.isLoaded) done();
    });
    void loadDir(initDir);
  });
};

/**
 * Updates the backlinks of the note on its title changed or deleted.
 * the current note is the note other notes link to
 * @param noteTitle of current note
 * @param newTitle of current note, it is undefined on delete note
 */
const updateBacklinks = async (noteTitle: string, newTitle?: string) => {
  if (!noteTitle.trim()) return;
  await flushSave();
  await ensureNotesLoaded();

  const notes = store.getState().notes;
  const toTitle = newTitle?.trim();
  // on delete, the links still work if another note has the same title
  if (
    !toTitle &&
    notes.values().some((n) => !n.is_dir && n.title === noteTitle)
  ) {
    return;
  }

  // also update the legacy links, e.g. `a_b` for `a b`
  const oldTitles = linkTitlesOf(noteTitle, (t) =>
    notes.values().some((n) => !n.is_dir && n.title === t),
  );
  const updateNote = store.getState().updateNote;
  for (const note of notes.values()) {
    if (note.is_dir) continue;
    // not loaded: read if it links to the note, as the index tells
    if (note.parsed && !note.parsed.links.some((t) => oldTitles.includes(t)))
      continue;
    const old = note.parsed ? await noteContent(note.id) : note.content;
    if (!old) continue;
    const content = rewriteNoteLinks(old, noteTitle, toTitle, oldTitles);
    if (content === old) continue;
    try {
      await writeFile(note.file_path, content);
      updateNote({ id: note.id, content });
      const cur = store.getState().currentNote[note.id];
      if (cur) {
        store.getState().setCurrentNote({ [note.id]: { ...cur, content } });
      }
    } catch (e) {
      console.error(`Failed to update backlinks in ${note.file_path}`, e);
    }
  }
};

export default updateBacklinks;
