import { create } from "zustand";

/**
 * Notes changed on disk under the editor, e.g. by a sync: bumped when the
 * note open changed, its editor is mounted again (see writer/MdView).
 */
export const useNoteReloads = create<{
  seq: number;
  allSeq: number;
  byNote: Record<string, number>;
}>(() => ({ seq: 0, allSeq: 0, byNote: {} }));

export const reloadOpenNote = (noteIds?: string[]) =>
  useNoteReloads.setState((s) => {
    const seq = s.seq + 1;
    if (!noteIds || noteIds.length === 0) return { seq, allSeq: s.allSeq + 1 };
    const byNote = { ...s.byNote };
    for (const id of noteIds) byNote[id] = (byNote[id] ?? 0) + 1;
    return { seq, byNote };
  });

/** How many times the note was shown again from its file. */
export const reloadsOf = (noteId: string): number => {
  const { allSeq, byNote } = useNoteReloads.getState();
  return allSeq + (byNote[noteId] ?? 0);
};
