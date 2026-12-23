import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type Mock,
} from "vitest";
import { NoteMap } from "@/lib/noteMap";
import {
  enterTauri,
  leaveTauri,
  makeFileMeta,
  makeNote,
  mockInvoke,
} from "@/testUtils";

const joinPaths = ({ root, parts }: Record<string, unknown>) =>
  [root, ...(parts as string[])].join("/").replace(/\/+/g, "/");

describe("useOpen (tauri)", () => {
  let useOpen: typeof import("./useOpen");
  let store: typeof import("@/state/store").store;
  let invoke: Mock;
  let dialog: { open: Mock; save: Mock };

  const files = [
    makeFileMeta({ file_path: "/picked/a.md", file_name: "a.md" }),
    makeFileMeta({ file_path: "/picked/b.md", file_name: "b.md" }),
  ];
  const metaByPath = Object.fromEntries(files.map((f) => [f.file_path, f]));

  beforeEach(async () => {
    enterTauri();
    invoke = (await import("@tauri-apps/api/core")).invoke as Mock;
    dialog = (await import("@tauri-apps/plugin-dialog")) as never;
    mockInvoke(invoke, {
      get_data: { status: false },
      file_exist: true,
      get_dirpath: ({ path }: Record<string, unknown>) =>
        (path as string).endsWith(".md") || (path as string).endsWith(".json")
          ? (path as string).substring(0, (path as string).lastIndexOf("/"))
          : path,
      get_parent_dir: ({ path }: Record<string, unknown>) =>
        (path as string).substring(0, (path as string).lastIndexOf("/")) || "/",
      get_basename: ({ filePath }: Record<string, unknown>) => [
        (filePath as string).substring(
          (filePath as string).lastIndexOf("/") + 1,
        ),
        true,
      ],
      get_file_meta: ({ filePath }: Record<string, unknown>) =>
        metaByPath[filePath as string],
      list_directory: files,
      read_directory: { files, number_of_files: files.length },
      join_paths: joinPaths,
      index_open: [],
    });
    useOpen = await import("./useOpen");
    store = (await import("@/state/store")).store;
  });

  afterEach(() => {
    leaveTauri();
  });

  const dirty = () => {
    const stale = makeNote({ id: "/old/x.md" });
    store.getState().setNotes(NoteMap.from({ [stale.id]: stale }));
    store.getState().setCurrentNoteId(stale.id);
    store.getState().setIsLoaded(true);
  };

  test("onOpenFile opens picked files into a clean store", async () => {
    dirty();
    dialog.open.mockResolvedValueOnce(["/picked/a.md", "/picked/b.md"]);
    await useOpen.onOpenFile();
    const s = store.getState();
    expect(s.notes.keys().sort()).toEqual(["/picked/a.md", "/picked/b.md"]);
    expect(s.currentDir).toBe("/picked");
    expect(s.recentDir).toEqual(["/picked"]);
    // shown in the sidebar
    expect(s.noteTree["/picked"].map((item) => item.id)).toEqual([
      "/picked/a.md",
      "/picked/b.md",
    ]);
    expect(s.currentNoteId).toBe("");
    expect(s.isLoaded).toBe(false);
  });

  describe("the note open", () => {
    let closed: string[];
    let stop: () => void;
    beforeEach(async () => {
      closed = [];
      stop = (await import("./noteReloads")).onNoteClosed((id) =>
        closed.push(id),
      );
    });
    afterEach(() => stop());

    const show = async (id: string) => {
      const note = makeNote({ id });
      store.getState().setNotes(NoteMap.from({ [id]: note }));
      store.getState().setCurrentNote({ [id]: note });
      const { viewEffects } = await import("@/state/viewReducer");
      viewEffects({ view: "md", params: { noteId: id } });
      return viewEffects;
    };

    test("is left when not among the files or in the folder opened", async () => {
      for (const open of ["onOpenFile", "onOpenDir", "onListDir"] as const) {
        await show("/picked-not/x.md");
        closed = [];
        dialog.open.mockResolvedValueOnce(
          open === "onOpenFile" ? ["/picked/a.md"] : "/picked",
        );
        await useOpen[open]();
        expect(closed, open).toEqual(["/picked-not/x.md"]);
        expect(store.getState().currentNoteId, open).toBe("");
      }
    });

    test("stays when opened again", async () => {
      for (const open of ["onOpenFile", "onOpenDir", "onListDir"] as const) {
        await show("/picked/a.md");
        dialog.open.mockResolvedValueOnce(
          open === "onOpenFile" ? ["/picked/b.md", "/picked/a.md"] : "/picked",
        );
        await useOpen[open]();
        expect(closed, open).toEqual([]);
        const s = store.getState();
        expect(s.currentNoteId, open).toBe("/picked/a.md");
        expect(s.notes.has("/picked/a.md"), open).toBe(true);
      }
      await useOpen.reopenWorkspace("/picked");
      expect(store.getState().currentNoteId).toBe("/picked/a.md");
      expect(closed).toEqual([]);
    });

    test("stays when in a folder inside, not listed yet", async () => {
      const id = "/picked/sub/c.md";
      metaByPath[id] = makeFileMeta({ file_path: id, file_name: "c.md" });
      await show(id);
      dialog.open.mockResolvedValueOnce("/picked");
      await useOpen.onOpenDir();
      expect(store.getState().notes.has(id)).toBe(true);
      expect(store.getState().currentNoteId).toBe(id);
      delete metaByPath[id];
    });

    test("is not shown again over a view gone to meanwhile", async () => {
      const viewEffects = await show("/picked/a.md");
      dialog.open.mockResolvedValueOnce("/picked");
      // as soon as the store is cleaned
      const stopWatching = store.subscribe((s) => {
        if (s.currentNoteId) return;
        stopWatching();
        viewEffects({ view: "feed" });
      });
      await useOpen.onOpenDir();
      expect(store.getState().currentNoteId).toBe("");
      expect(closed).toEqual([]);
    });

    test("failing to show again: the error of the opening is thrown", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      await show("/picked/sub/c.md");
      const open = await import("./open");
      const read = vi
        .spyOn(open, "openFilePath")
        .mockRejectedValue(new Error("meta"));
      const list = vi
        .spyOn(open, "listDir")
        .mockRejectedValue(new Error("boom"));
      await expect(useOpen.reopenWorkspace("/picked")).rejects.toThrow("boom");
      expect(closed).toEqual(["/picked/sub/c.md"]);
      read.mockRestore();
      list.mockRestore();
      // forgotten: not left once more by the next opening
      await useOpen.reopenWorkspace("/other");
      expect(closed).toEqual(["/picked/sub/c.md"]);
      err.mockRestore();
    });

    test("is left when another folder is opened before it shows again", async () => {
      await show("/picked/a.md");
      const first = useOpen.reopenWorkspace("/picked");
      const second = useOpen.reopenWorkspace("/other");
      await Promise.allSettled([first, second]);
      expect(closed).toEqual(["/picked/a.md"]);
      expect(store.getState().currentNoteId).toBe("");
    });
  });

  test("onOpenFile accepts a single path and ignores cancel", async () => {
    dialog.open.mockResolvedValueOnce("/picked/a.md");
    await useOpen.onOpenFile();
    expect(store.getState().notes.keys()).toEqual(["/picked/a.md"]);

    dialog.open.mockResolvedValueOnce(null);
    await useOpen.onOpenFile();
    expect(store.getState().notes.keys()).toEqual(["/picked/a.md"]);
  });

  test("onOpenDir opens all files of the folder", async () => {
    dirty();
    dialog.open.mockResolvedValueOnce("/picked");
    await useOpen.onOpenDir();
    const s = store.getState();
    expect(s.initDir).toBe("/picked");
    expect(s.currentDir).toBe("/picked");
    expect(s.notes.keys().sort()).toEqual(["/picked/a.md", "/picked/b.md"]);
    expect(invoke).toHaveBeenCalledWith("read_directory", { dir: "/picked" });
  });

  test("onListDir lists the folder and triggers a background load", async () => {
    dialog.open.mockResolvedValueOnce("/picked");
    await useOpen.onListDir();
    const s = store.getState();
    expect(s.initDir).toBe("/picked");
    expect(s.noteTree["/picked"]).toHaveLength(2);
    expect(invoke).toHaveBeenCalledWith("list_directory", { dir: "/picked" });
    expect(invoke).toHaveBeenCalledWith("index_open", { dir: "/picked" });
    // in the background: the notes with content come after the listing
    await vi.waitFor(() => expect(store.getState().isLoaded).toBe(true));
    expect(store.getState().isLoading).toBe(false);
  });

  test("onOpenDir and onListDir ignore cancel", async () => {
    dialog.open.mockResolvedValue(null);
    await useOpen.onOpenDir();
    await useOpen.onListDir();
    expect(store.getState().initDir).toBeUndefined();
  });

  test("listDirPath resets the tree unless cached", async () => {
    store
      .getState()
      .upsertTree("/elsewhere", [makeNote({ id: "/elsewhere/z.md" })]);
    await useOpen.listDirPath("/picked");
    expect(Object.keys(store.getState().noteTree)).toEqual(["/picked"]);
    expect(store.getState().currentDir).toBe("/picked");

    invoke.mockClear();
    await useOpen.listDirPath("/picked", false);
    expect(invoke).not.toHaveBeenCalledWith(
      "list_directory",
      expect.anything(),
    );

    await useOpen.listDirPath("/other", false);
    expect(invoke).toHaveBeenCalledWith("list_directory", { dir: "/other" });
  });

  test("openJsonFile writes notes to a sibling folder and opens it", async () => {
    const note = makeNote({ id: "x", title: "hello", content: "world" });
    mockInvoke(invoke, {
      file_exist: true,
      read_file: JSON.stringify({
        isloaded: true,
        notesobj: { x: note },
        notetree: {},
      }),
      get_dirpath: "/backup",
      get_basename: ["data.json", true],
      join_paths: joinPaths,
      list_directory: [],
    });
    dialog.open.mockResolvedValueOnce("/backup/data.json");
    await useOpen.openJsonFile();
    expect(invoke).toHaveBeenCalledWith("write_file", {
      filePath: "/backup/data/hello.md",
      text: "world",
    });
    expect(store.getState().initDir).toBe("/backup/data");
  });

  test("onSave writes everything to the chosen dir", async () => {
    const note = makeNote({ id: "/n/a.md", title: "a", content: "A" });
    store.getState().setNotes(NoteMap.from({ [note.id]: note }));
    dialog.save.mockResolvedValueOnce("C:\\out\\");
    await useOpen.onSave();
    expect(invoke).toHaveBeenCalledWith("write_file", {
      filePath: "C:/out/a.md",
      text: "A",
    });
    expect(store.getState().currentDir).toBe("C:/out");
  });

  test("onSave does nothing on cancel", async () => {
    dialog.save.mockResolvedValueOnce(null);
    await useOpen.onSave();
    expect(invoke).not.toHaveBeenCalledWith("write_file", expect.anything());
  });

  test("describes an error with where it was thrown, a frame once", () => {
    const e = new RangeError("Maximum call stack size exceeded");
    e.stack = [
      "RangeError: Maximum call stack size exceeded",
      "    at walk (a.js:1:10)",
      "    at walk (a.js:1:10)",
      "    at walk (a.js:1:10)",
      "    at open (b.js:2:20)",
    ].join("\n");
    expect(useOpen.describeError(e)).toBe(
      "RangeError: Maximum call stack size exceeded [at walk (a.js:1:10) | at open (b.js:2:20)]",
    );
    // Safari: no message line
    e.stack = "walk@a.js:1:10\nwalk@a.js:1:10\nopen@b.js:2:20";
    expect(useOpen.describeError(e)).toBe(
      "RangeError: Maximum call stack size exceeded [walk@a.js:1:10 | open@b.js:2:20]",
    );
    expect(useOpen.describeError("boom")).toBe("boom");
  });

  describe("openWebWorkspace", () => {
    const withDirs = (dirs: string[]) =>
      mockInvoke(invoke, {
        get_data: { status: false },
        file_exist: true,
        is_dir: ({ path }: Record<string, unknown>) =>
          dirs.includes(path as string),
        create_mdsilo_dir: "/mdSilo",
        get_dirpath: ({ path }: Record<string, unknown>) => path,
        list_directory: [],
        join_paths: joinPaths,
      });

    test("opens the default workspace on first visit", async () => {
      withDirs(["/mdSilo"]);
      expect(await useOpen.openWebWorkspace()).toBe("/mdSilo");
      expect(invoke).toHaveBeenCalledWith("create_mdsilo_dir");
      expect(store.getState().initDir).toBe("/mdSilo");
      expect(store.getState().currentDir).toBe("/mdSilo");
    });

    test("reopens the previous folder, else the pinned one", async () => {
      withDirs(["/mdSilo", "/work", "/pinned"]);
      store.getState().setRecentDir(["/old", "/work"]);
      store.getState().setPinnedDir("/pinned");
      expect(await useOpen.openWebWorkspace()).toBe("/work");

      store.getState().setCurrentDir(undefined);
      store.getState().setRecentDir(["/gone"]);
      expect(await useOpen.openWebWorkspace()).toBe("/pinned");

      store.getState().setCurrentDir(undefined);
      store.getState().setOpenOnStartup("none");
      store.getState().setRecentDir(["/work"]);
      store.getState().setPinnedDir("");
      expect(await useOpen.openWebWorkspace()).toBe("/mdSilo");
    });

    test("opens the pinned folder if set so", async () => {
      withDirs(["/mdSilo", "/work", "/pinned"]);
      store.getState().setRecentDir(["/work"]);
      store.getState().setPinnedDir("/pinned");
      store.getState().setOpenOnStartup("pinned");
      expect(await useOpen.openWebWorkspace()).toBe("/pinned");
    });

    test("does nothing if a folder is open", async () => {
      withDirs(["/mdSilo"]);
      store.getState().setInitDir("/opened");
      store.getState().setCurrentDir("/opened");
      expect(await useOpen.openWebWorkspace()).toBeUndefined();
      expect(invoke).not.toHaveBeenCalledWith(
        "create_mdsilo_dir",
        expect.anything(),
      );
    });

    test("tries again if opening fails", async () => {
      withDirs(["/mdSilo"]);
      let failures = 1;
      const base = invoke.getMockImplementation();
      invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "list_directory" && failures-- > 0) {
          throw new Error("The database connection is closing");
        }
        return base?.(cmd, args);
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await useOpen.openWebWorkspace()).toBe("/mdSilo");
      expect(store.getState().currentDir).toBe("/mdSilo");
    });

    test("tells in the explorer what failed opening a folder", async () => {
      withDirs(["/mdSilo"]);
      const base = invoke.getMockImplementation();
      invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "list_directory") throw new TypeError("boom");
        return base?.(cmd, args);
      });
      await expect(useOpen.listInitDir("/mdSilo")).rejects.toThrow("boom");
      // with where it was thrown
      expect(store.getState().openProblem).toMatch(
        /^Opening \/mdSilo failed: TypeError: boom \[.+useOpen\.test\.ts/,
      );
      invoke.mockImplementation(base!);
      await useOpen.listInitDir("/mdSilo");
      expect(store.getState().openProblem).toBeUndefined();
    });

    test("tells in the explorer that opening hangs", async () => {
      vi.useFakeTimers();
      try {
        withDirs(["/mdSilo"]);
        const base = invoke.getMockImplementation();
        let answer: () => void = () => {};
        invoke.mockImplementation((cmd: string, args?: unknown) =>
          cmd === "list_directory"
            ? new Promise((r) => (answer = () => r([])))
            : base?.(cmd, args),
        );
        const opening = useOpen.listInitDir("/mdSilo");
        await vi.advanceTimersByTimeAsync(useOpen.OPEN_SLOW_MS);
        expect(store.getState().openProblem).toBe(
          "Opening /mdSilo is taking long.",
        );
        answer();
        invoke.mockImplementation(base!);
        await opening;
        expect(store.getState().openProblem).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });

    test("a folder that fails to list is not left open and empty", async () => {
      withDirs(["/mdSilo"]);
      const base = invoke.getMockImplementation();
      invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "list_directory") throw new Error("boom");
        return base?.(cmd, args);
      });
      await expect(useOpen.listInitDir("/mdSilo")).rejects.toThrow("boom");
      expect(store.getState().initDir).toBeUndefined();
      expect(store.getState().currentDir).toBeUndefined();
    });
  });
});
