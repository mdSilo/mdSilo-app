import { describe, expect, test, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { makeNote } from "../testUtils";
import {
  store,
  useStore,
  getNoteTreeItem,
  onStoreHydrated,
  SidebarTab,
  type NoteTreeItem,
} from "./store";

describe("store defaults", () => {
  test("has sensible initial values", () => {
    const s = store.getState();
    expect(s.notes.toRecord()).toEqual({});
    expect(s.noteTree).toEqual({});
    expect(s.currentNoteId).toBe("");
    expect(s.sidebarTab).toBe(SidebarTab.Silo);
    expect(s.sidebarSearchType).toBe("content");
    expect(s.isLoading).toBe(false);
    expect(s.isLoaded).toBe(false);
    expect(s.currentArticle).toBeNull();
    expect(s.currentPod).toBeNull();
  });
});

describe("setter", () => {
  test("accepts a value", () => {
    store.getState().setCurrentNoteId("a");
    expect(store.getState().currentNoteId).toBe("a");
  });

  test("accepts an updater function", () => {
    store.getState().setIsSidebarOpen((open) => !open);
    expect(store.getState().isSidebarOpen).toBe(false);
  });
});

describe("note operations", () => {
  test("upsertNote inserts and then merges", () => {
    const note = makeNote({ id: "/a.md", title: "a", content: "one" });
    store.getState().upsertNote(note);
    expect(store.getState().notes.get("/a.md")).toEqual(note);

    store.getState().upsertNote({ ...note, content: "two" });
    expect(store.getState().notes.get("/a.md")?.content).toBe("two");
    expect(store.getState().notes.keys()).toHaveLength(1);
  });

  test("upsertNotes inserts and merges many notes at once", () => {
    const a = makeNote({ id: "/a.md", title: "a", content: "one" });
    store.getState().upsertNote(a);
    const before = store.getState();
    store
      .getState()
      .upsertNotes([
        { ...a, content: "two" },
        makeNote({ id: "/b.md", title: "b" }),
      ]);
    expect(store.getState().notes.get("/a.md")?.content).toBe("two");
    expect(store.getState().notes.get("/b.md")?.title).toBe("b");
    // empty list is a no-op
    const after = store.getState();
    store.getState().upsertNotes([]);
    expect(store.getState()).toBe(after);
    expect(after).not.toBe(before);
  });

  test("updateNote changes existing notes and bumps updated_at", () => {
    const note = makeNote({
      id: "/a.md",
      updated_at: "2000-01-01T00:00:00.000Z",
    });
    store.getState().upsertNote(note);
    store.getState().updateNote({ id: "/a.md", title: "renamed" });
    const updated = store.getState().notes.get("/a.md");
    expect(updated?.title).toBe("renamed");
    expect((updated?.updated_at ?? "") > note.updated_at).toBe(true);
  });

  test("updateNote ignores unknown notes", () => {
    store.getState().updateNote({ id: "/missing.md", title: "x" });
    expect(store.getState().notes.toRecord()).toEqual({});
  });

  test("upsertTree appends unique items to a dir", () => {
    const a = makeNote({ id: "/d/a.md", title: "a" });
    const b = makeNote({ id: "/d/b", title: "b", is_dir: true });
    store.getState().upsertTree("/d", [a]);
    store.getState().upsertTree("/d", [a, b]);
    const items = store.getState().noteTree["/d"];
    expect(items.map((i) => i.id)).toEqual(["/d/a.md", "/d/b"]);
    expect(items[0]).toEqual({
      id: "/d/a.md",
      title: "a",
      created_at: a.created_at,
      updated_at: a.updated_at,
      is_dir: false,
      children: [],
      collapsed: true,
    });
    expect(items[1].is_dir).toBe(true);
  });

  test("deleteNote removes the note and its tree item", () => {
    const a = makeNote({ id: "/d/a.md" });
    const b = makeNote({ id: "/d/b.md" });
    store.getState().upsertNote(a);
    store.getState().upsertNote(b);
    store.getState().upsertTree("/d", [a, b]);
    store.getState().deleteNote("/d/a.md");
    expect(store.getState().notes.keys()).toEqual(["/d/b.md"]);
    expect(store.getState().noteTree["/d"].map((i) => i.id)).toEqual([
      "/d/b.md",
    ]);
  });

  test("deleteNote of a dir removes its descendants", () => {
    const dir = makeNote({ id: "/d/sub", is_dir: true });
    const a = makeNote({ id: "/d/sub/a.md" });
    const b = makeNote({ id: "/d/sub/deep/b.md" });
    const other = makeNote({ id: "/d/sub2.md" });
    for (const note of [dir, a, b, other]) store.getState().upsertNote(note);
    store.getState().upsertTree("/d", [dir, other]);
    store.getState().upsertTree("/d/sub", [a]);
    store.getState().upsertTree("/d/sub/deep", [b]);
    store.getState().deleteNote("/d/sub");
    expect(store.getState().notes.keys()).toEqual(["/d/sub2.md"]);
    expect(Object.keys(store.getState().noteTree)).toEqual(["/d"]);
    expect(store.getState().noteTree["/d"].map((i) => i.id)).toEqual([
      "/d/sub2.md",
    ]);
  });

  test("deleteNote tolerates ids missing from the tree", () => {
    store.getState().deleteNote("/nope");
    expect(store.getState().notes.toRecord()).toEqual({});
  });
});

describe("getNoteTreeItem", () => {
  const item = (id: string, children: NoteTreeItem[] = []): NoteTreeItem => ({
    id,
    title: id,
    created_at: "",
    updated_at: "",
    is_dir: children.length > 0,
    children,
    collapsed: false,
  });

  test("finds items at any depth", () => {
    const deep = item("c");
    const tree = [item("a"), item("b", [item("b1", [deep])])];
    expect(getNoteTreeItem(tree, "a")?.id).toBe("a");
    expect(getNoteTreeItem(tree, "c")).toBe(deep);
    expect(getNoteTreeItem(tree, "x")).toBeNull();
    expect(getNoteTreeItem([], "a")).toBeNull();
  });
});

describe("useStore", () => {
  test("re-renders on state change", () => {
    const { result } = renderHook(() => useStore((s) => s.currentDir));
    expect(result.current).toBeUndefined();
    act(() => store.getState().setCurrentDir("/notes"));
    expect(result.current).toBe("/notes");
  });
});

describe("persistence", () => {
  test("persists user settings but not session state", async () => {
    store.getState().setTheme("nord");
    store.getState().setCurrentNoteId("/a.md");
    await new Promise((r) => setTimeout(r, 0));
    const saved = JSON.parse(
      JSON.parse(localStorage.getItem("mdsilo-storage") as string),
    );
    expect(saved.state.theme).toBe("nord");
    expect(saved.state).not.toHaveProperty("currentNoteId");
    expect(saved.state).not.toHaveProperty("notes");
    expect(saved.version).toBe(5);
  });

  test("writes storage only when persisted settings change", async () => {
    store.getState().setDarkMode(true);
    await new Promise((r) => setTimeout(r, 0));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    // session state changes: nothing to write
    store
      .getState()
      .upsertNotes([makeNote({ id: "/a.md" }), makeNote({ id: "/b.md" })]);
    store.getState().setCurrentNoteId("/a.md");
    await new Promise((r) => setTimeout(r, 0));
    expect(setItem).not.toHaveBeenCalled();
    // a setting changes: written once
    store.getState().setSidebarWidth(300);
    await new Promise((r) => setTimeout(r, 0));
    expect(setItem).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(
      JSON.parse(localStorage.getItem("mdsilo-storage") as string),
    );
    expect(saved.state.sidebarWidth).toBe(300);
    setItem.mockRestore();
  });

  test("an update while loading does not write over the saved settings", async () => {
    const saved = JSON.stringify({
      state: { fontSize: 1.7, theme: "nord" },
      version: 5,
    });
    localStorage.setItem("mdsilo-storage", JSON.stringify(saved));
    const persist = (
      store as unknown as { persist: { rehydrate: () => Promise<void> } }
    ).persist;
    const hydrating = persist.rehydrate();
    // e.g. the app starting up, before the settings are loaded
    store.getState().setSidebarWidth(111);
    await hydrating;
    await new Promise((r) => setTimeout(r, 0));
    const stored = JSON.parse(
      JSON.parse(localStorage.getItem("mdsilo-storage") as string),
    );
    expect(stored.state.fontSize).toBe(1.7);
    expect(stored.state.theme).toBe("nord");
    expect(store.getState().fontSize).toBe(1.7);
  });

  test("loads settings saved by the previous version", async () => {
    // as written by zustand 3 persist: a JSON string, stored as JSON
    const saved = JSON.stringify({
      state: { darkMode: false, fontSize: 1.3, sidebarWidth: 320 },
      version: 1,
    });
    localStorage.setItem("mdsilo-storage", JSON.stringify(saved));
    const persist = (
      store as unknown as { persist: { rehydrate: () => Promise<void> } }
    ).persist;
    await persist.rehydrate();
    expect(store.getState().darkMode).toBe(false);
    // the dark mode switch of v1 becomes the mdSilo theme
    expect(store.getState().theme).toBe("mdsilo-light");
    expect(store.getState().fontSize).toBe(1.3);
    expect(store.getState().sidebarWidth).toBe(320);
    // unknown or broken data is ignored
    localStorage.setItem("mdsilo-storage", JSON.stringify("not json"));
    await persist.rehydrate();
    expect(store.getState().fontSize).toBe(1.3);
  });

  test("keeps the switch of v2 to open the previous folder", async () => {
    const persist = (
      store as unknown as { persist: { rehydrate: () => Promise<void> } }
    ).persist;
    localStorage.setItem(
      "mdsilo-storage",
      JSON.stringify(
        JSON.stringify({ state: { isOpenPreOn: false }, version: 2 }),
      ),
    );
    await persist.rehydrate();
    expect(store.getState().openOnStartup).toBe("none");
    expect(store.getState()).not.toHaveProperty("isOpenPreOn");
    localStorage.setItem(
      "mdsilo-storage",
      JSON.stringify(
        JSON.stringify({ state: { isOpenPreOn: true }, version: 2 }),
      ),
    );
    await persist.rehydrate();
    expect(store.getState().openOnStartup).toBe("previous");
  });

  test("shows the contents of the reader, hidden by default in v3", async () => {
    const persist = (
      store as unknown as { persist: { rehydrate: () => Promise<void> } }
    ).persist;
    const readerSettings = { showSidebar: false, fontSize: 20 };
    localStorage.setItem(
      "mdsilo-storage",
      JSON.stringify(JSON.stringify({ state: { readerSettings }, version: 3 })),
    );
    await persist.rehydrate();
    expect(store.getState().readerSettings).toEqual({ fontSize: 20 });
  });

  test("keeps the fonts of version 4 on this device", async () => {
    const persist = (
      store as unknown as { persist: { rehydrate: () => Promise<void> } }
    ).persist;
    const customFonts = [{ id: "a", family: "A", fileName: "a.ttf" }];
    localStorage.setItem(
      "mdsilo-storage",
      JSON.stringify(JSON.stringify({ state: { customFonts }, version: 4 })),
    );
    await persist.rehydrate();
    expect(store.getState().customFonts).toEqual([
      { ...customFonts[0], where: "device" },
    ]);
  });

  test("finishes hydrating on first launch w/o saved settings", async () => {
    localStorage.clear();
    const persist = (
      store as unknown as {
        persist: { rehydrate: () => Promise<void>; hasHydrated: () => boolean };
      }
    ).persist;
    await persist.rehydrate();
    expect(persist.hasHydrated()).toBe(true);
    let called = 0;
    onStoreHydrated(() => {
      called += 1;
    });
    expect(called).toBe(1);
  });

  test("hydrates saved settings even when storage/ErrorBoundary is imported before store", async () => {
    const saved = JSON.stringify({
      state: { fontSize: 22, pinnedDir: "/my-vault" },
      version: 5,
    });
    localStorage.setItem("mdsilo-storage", JSON.stringify(saved));
    vi.resetModules();
    // Same order as src/index.tsx: ErrorBoundary -> storage -> (later) store
    await import("@/ui/ErrorBoundary");
    const fresh = await import("@/state/store");
    await new Promise<void>((resolve) => {
      fresh.onStoreHydrated(() => resolve());
    });
    expect(fresh.store.getState().fontSize).toBe(22);
    expect(fresh.store.getState().pinnedDir).toBe("/my-vault");
  });
});
