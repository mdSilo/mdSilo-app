import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type Mock,
} from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { store } from "@/state/store";
import { makeNote, mockInvoke } from "@/testUtils";
import { cancelSave, flushSave, scheduleSave } from "./pendingSaves";
import { useNoteReloads } from "./noteReloads";
import {
  keepConflicts,
  noteChangedOnDisk,
  resolveConflict,
} from "./outsideChanges";
import { conflictOf, setConflict, useNoteConflicts } from "./savedText";

vi.mock("./util", async (original) => ({
  ...(await original<typeof import("./util")>()),
  hasFs: true,
}));

const P = "/ws/Open.md";
let disk: Record<string, string>;
const reloads = () => useNoteReloads.getState().byNote[P] ?? 0;
const shown = () => store.getState().currentNote[P]?.content;
const copies = () => Object.keys(disk).filter((p) => p.includes("(conflict "));

beforeEach(() => {
  disk = { [P]: "old" };
  mockInvoke(invoke as Mock, {
    read_file: ({ filePath }: { filePath: string }) => disk[filePath] ?? "",
    file_exist: ({ filePath }: { filePath: string }) => filePath in disk,
    write_file: ({ filePath, text }: { filePath: string; text: string }) => {
      disk[filePath] = text;
      return true;
    },
    get_file_meta: () => ({ file_name: "", is_file: true }),
  });
  const note = makeNote({ id: P, file_path: P, title: "Open", content: "old" });
  store.getState().upsertNote(note);
  store.setState({ currentNote: { [P]: note }, currentNoteId: P });
});

afterEach(() => {
  cancelSave(P);
  setConflict(P);
  store.setState({ currentNote: {}, currentNoteId: "" });
});

describe("the file of the note open changed by another program", () => {
  test("nothing unsaved: shown again, then saved over as usual", async () => {
    const before = reloads();
    disk[P] = "outside";
    await noteChangedOnDisk(P);
    expect(shown()).toBe("outside");
    expect(store.getState().notes.get(P)?.content).toBe("outside");
    expect(reloads()).toBe(before + 1);
    scheduleSave(P, "outside+");
    await flushSave(P);
    expect(disk[P]).toBe("outside+");
  });

  test("saved by the app, or the same text: not shown again", async () => {
    const before = reloads();
    scheduleSave(P, "mine");
    await flushSave(P);
    await noteChangedOnDisk(P);
    expect(disk[P]).toBe("mine");
    expect(reloads()).toBe(before);
  });

  test("a save does not write over it, the watcher telling or not", async () => {
    disk[P] = "outside";
    scheduleSave(P, "mine");
    await flushSave(P);
    expect(disk[P]).toBe("outside");
    expect(conflictOf(P)).toEqual({ mine: "mine", theirs: "outside" });
    // the edits go on: not written, not lost
    scheduleSave(P, "mine 2");
    await flushSave(P);
    expect(disk[P]).toBe("outside");
    expect(conflictOf(P)?.mine).toBe("mine 2");
  });

  test("unsaved edits when it is told: asked, not shown over them", async () => {
    const before = reloads();
    scheduleSave(P, "mine");
    disk[P] = "outside";
    await noteChangedOnDisk(P);
    expect(conflictOf(P)?.mine).toBe("mine");
    expect(reloads()).toBe(before);
  });

  test("the text of before put back outside is a change too", async () => {
    scheduleSave(P, "mine");
    await flushSave(P);
    disk[P] = "old";
    scheduleSave(P, "mine 2");
    await flushSave(P);
    expect(conflictOf(P)?.theirs).toBe("old");
  });

  test("deleted outside: written again, as before", async () => {
    delete disk[P];
    scheduleSave(P, "mine");
    await flushSave(P);
    expect(disk[P]).toBe("mine");
  });
});

describe("the choice", () => {
  beforeEach(async () => {
    disk[P] = "outside";
    scheduleSave(P, "mine");
    await flushSave(P);
  });

  test("mine", async () => {
    await resolveConflict(P, "mine");
    expect([disk[P], shown(), copies()]).toEqual(["mine", "mine", []]);
    expect(conflictOf(P)).toBeUndefined();
    scheduleSave(P, "mine 2");
    await flushSave(P);
    expect(disk[P]).toBe("mine 2");
  });

  test("mine, but the file changed once more: asked again", async () => {
    disk[P] = "outside 2";
    await resolveConflict(P, "mine");
    expect(disk[P]).toBe("outside 2");
    expect(conflictOf(P)).toEqual({ mine: "mine", theirs: "outside 2" });
  });

  test("theirs", async () => {
    await resolveConflict(P, "theirs");
    expect([disk[P], shown(), copies()]).toEqual(["outside", "outside", []]);
    expect(conflictOf(P)).toBeUndefined();
  });

  test("both: mine in a copy next to it", async () => {
    await resolveConflict(P, "both");
    expect([disk[P], shown()]).toEqual(["outside", "outside"]);
    expect(copies()).toHaveLength(1);
    expect(copies()[0]).toMatch(/^\/ws\/Open \(conflict [\d-]+ \d{4}\)\.md$/);
    expect(disk[copies()[0]]).toBe("mine");
  });

  test("the app closes before it: mine is kept in a copy", async () => {
    await keepConflicts();
    expect(disk[P]).toBe("outside");
    expect(disk[copies()[0]]).toBe("mine");
    expect(useNoteConflicts.getState().conflicts).toEqual({});
  });
});
