import { afterEach, describe, expect, test, vi } from "vitest";
import { forwardRef, useImperativeHandle } from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  cleanup,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import * as dialog from "@tauri-apps/plugin-dialog";
import copy from "copy-to-clipboard";
import { NoteMap } from "@/lib/noteMap";
import { store, SidebarTab } from "@/state/store";
import {
  ProvideCurrentView,
  useCurrentViewContext,
} from "@/state/useCurrentView";
import { writeFile, deleteFile } from "@/workspace/write";
import { SAVE_DELAY_MS } from "@/workspace/pendingSaves";
import { setConflict } from "@/workspace/savedText";
import * as issueOps from "@/issue/issueOps";
import { issueStore, resetIssueStore } from "@/issue/issueStore";
import { makeFileMeta, makeNote, mockInvoke } from "@/testUtils";
import { parseManifest } from "@/plugins/manifest";
import type { InstalledPlugin } from "@/plugins/registry";
import Note from "./Note";

// The real editor is exercised elsewhere; here we capture the props Note wires into it.
type EditorProps = Record<string, (...args: never[]) => unknown> & {
  value: string;
  readOnly: boolean;
  dir: string;
};
const editor = vi.hoisted(() => ({
  props: undefined as unknown as EditorProps,
  focusFromBelow: vi.fn(),
}));

vi.mock("mdsmirror", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mdsmirror")>();
  const MockEditor = forwardRef(function MockEditor(
    props: Record<string, unknown>,
    ref,
  ) {
    editor.props = props as EditorProps;
    useImperativeHandle(ref, () => ({
      getHeadings: () => [{ title: "Heading", level: 1, id: "heading" }],
      focusFromBelow: editor.focusFromBelow,
    }));
    return <div data-testid="ms-editor">{props.value as string}</div>;
  });
  return { ...actual, default: MockEditor };
});
vi.mock("@/writer/mindmap/mindmap", () => ({
  Mindmap: (props: { title: string }) => (
    <div data-testid="mindmap">{props.title}</div>
  ),
}));
vi.mock("@/workspace/write", () => ({
  writeFile: vi.fn(async () => undefined),
  deleteFile: vi.fn(async () => undefined),
  writeJsonFile: vi.fn(async () => undefined),
}));
vi.mock("copy-to-clipboard", () => ({ default: vi.fn() }));

const joinPaths = ({ root, parts }: Record<string, unknown>) =>
  [root, ...(parts as string[])].join("/");
const dirOf = (p: string) => p.substring(0, p.lastIndexOf("/"));

const ViewProbe = () => {
  const { state } = useCurrentViewContext();
  return <p data-testid="view">{JSON.stringify(state)}</p>;
};
const viewState = () =>
  JSON.parse(screen.getByTestId("view").textContent as string);

/** Call an editor callback inside act, since most of them update the store. */
async function callEditor(name: string, ...args: unknown[]) {
  let result: unknown;
  await act(async () => {
    result = await (editor.props[name] as (...a: unknown[]) => unknown)(
      ...args,
    );
  });
  return result;
}

const note = makeNote({
  id: "/root/sub/My Note.md",
  title: "My Note",
  content: "# Heading\n\nbody",
});
const other = makeNote({
  id: "/root/Other.md",
  title: "Other",
  content: "links [[My Note]]",
});

function setup({ withInitDir = true } = {}) {
  store
    .getState()
    .setNotes(NoteMap.from({ [note.id]: note, [other.id]: other }));
  store.getState().setCurrentNote({ [note.id]: note });
  store.getState().setInitDir(withInitDir ? "/root" : undefined);
  store.getState().setIsLoaded(true);
  mockInvoke(invoke, {
    join_paths: joinPaths,
    get_dirpath: ({ path }: Record<string, unknown>) =>
      (path as string).endsWith(".md") ? dirOf(path as string) : path,
    get_basename: ({ filePath }: Record<string, unknown>) => [
      (filePath as string).split("/").pop(),
      false,
    ],
    get_parent_dir: ({ path }: Record<string, unknown>) =>
      dirOf(path as string),
    file_exist: ({ filePath }: Record<string, unknown>) =>
      !(filePath as string).endsWith(".md") ||
      filePath === note.id ||
      filePath === other.id ||
      vi
        .mocked(writeFile)
        .mock.calls.some(([writtenPath]) => writtenPath === filePath),
    get_file_meta: ({ filePath }: Record<string, unknown>) =>
      makeFileMeta({
        file_path: filePath as string,
        file_name: (filePath as string).split("/").pop(),
        file_text: "disk content",
        size: 42,
      }),
  });
  return render(
    <ProvideCurrentView>
      <div id="app-container">
        <Note noteId={note.id} />
        <ViewProbe />
      </div>
    </ProvideCurrentView>,
  );
}

describe("Note", () => {
  test("reads the note again when its record is gone, no empty editor", async () => {
    setup();
    expect(screen.getByTestId("ms-editor")).toHaveTextContent("body");
    // what opening its folder again does (cleanStore)
    act(() => {
      store.setState({ currentNote: {} });
    });
    // an empty editor here would save nothing of what is typed
    expect(screen.queryByTestId("ms-editor")).toBeNull();
    expect(await screen.findByTestId("ms-editor")).toHaveTextContent(
      "disk content",
    );
    vi.mocked(writeFile).mockClear();
    await callEditor("onChange", "disk content typed");
    await waitFor(
      () =>
        expect(writeFile).toHaveBeenCalledWith(note.id, "disk content typed\n"),
      { timeout: SAVE_DELAY_MS + 1000 },
    );
  });

  test("saves what was typed before the note is read again", async () => {
    setup();
    vi.mocked(writeFile).mockClear();
    await callEditor("onChange", "typed just before");
    vi.mocked(invoke).mockClear();
    let readAfterSave: boolean | undefined;
    const answer = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((cmd, args, options) => {
      if (cmd === "get_file_meta")
        readAfterSave ??= vi.mocked(writeFile).mock.calls.length > 0;
      return answer(cmd, args, options);
    });
    act(() => {
      store.setState({ currentNote: {} });
    });
    await screen.findByTestId("ms-editor");
    expect(writeFile).toHaveBeenCalledWith(note.id, "typed just before\n");
    expect(readAfterSave).toBe(true);
  });

  test("tells when the note without a record can not be read", async () => {
    setup();
    mockInvoke(invoke, { file_exist: false });
    act(() => {
      store.setState({ currentNote: {} });
    });
    expect(
      await screen.findByText(`The note does not exist: ${note.id}`),
    ).toBeInTheDocument();
  });

  test("a dialog for the errors of the editor only, not for Copied", async () => {
    setup();
    await callEditor("onShowToast", "Copied", "info");
    expect(invoke).not.toHaveBeenCalledWith("msg_dialog", expect.anything());
    await callEditor("onShowToast", "no space", "error");
    expect(invoke).toHaveBeenCalledWith("msg_dialog", {
      title: "Error",
      msg: "no space",
    });
  });

  test("shows a message for unknown notes", () => {
    render(
      <ProvideCurrentView>
        <Note noteId="/nope.md" />
      </ProvideCurrentView>,
    );
    expect(
      screen.getByText("The note does not exist: /nope.md"),
    ).toBeInTheDocument();
  });

  test("renders title, relative path, editor and toc", async () => {
    setup();
    expect(screen.getByRole("textbox")).toHaveTextContent("My Note");
    expect(screen.getByText("root/sub/My Note.md")).toBeInTheDocument();
    expect(screen.getByTestId("ms-editor")).toHaveTextContent("# Heading");
    expect(editor.props.dir).toBe("ltr");
    expect(editor.props.readOnly).toBe(false);
    await userEvent.click(
      screen.getByRole("button", { name: /Table of Contents/ }),
    );
    expect(screen.getByText("Heading").closest("a")).toHaveAttribute(
      "href",
      "#heading",
    );
  });

  test("a click below the text goes to the editor, not the end of a selection", () => {
    setup();
    const content = screen.getByTestId("ms-editor").parentElement as Element;
    const selection = vi.spyOn(window, "getSelection");
    selection.mockReturnValue({ isCollapsed: false } as Selection);
    fireEvent.click(content, { clientY: 300 });
    expect(editor.focusFromBelow).not.toHaveBeenCalled();
    selection.mockReturnValue({ isCollapsed: true } as Selection);
    fireEvent.click(content, { clientY: 300 });
    expect(editor.focusFromBelow).toHaveBeenCalledExactlyOnceWith(300);
    selection.mockRestore();
  });

  test("emits PageLoaded for the note", () => {
    const handler = vi.fn();
    document.addEventListener("PageLoaded", handler);
    setup();
    document.removeEventListener("PageLoaded", handler);
    expect((handler.mock.calls[0][0] as CustomEvent).detail).toEqual({
      id: note.id,
    });
  });

  test("switches to raw markdown and mindmap modes", async () => {
    store.getState().setDarkMode(true);
    setup();
    act(() => store.getState().setRawMode("raw"));
    // loaded on use; the editor stays hidden meanwhile
    await waitFor(() =>
      expect(document.querySelector(".cm-theme-dark")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("ms-editor")).not.toBeInTheDocument();
    act(() => store.getState().setRawMode("mindmap"));
    expect(await screen.findByTestId("mindmap")).toHaveTextContent("My Note");
  });

  const cards: InstalledPlugin = {
    id: "cards",
    dir: "/data/cards",
    where: "device",
    hash: "",
    manifest: parseManifest({
      id: "cards",
      name: "Cards",
      version: "1.0.0",
      contributes: { noteModes: [{ id: "cards", title: "Cards" }] },
    }),
  };

  test("switches to the note mode of a plugin", async () => {
    store.setState({
      installedPlugins: [cards],
      pluginStates: { cards: { enabled: true, granted: [] } },
    });
    try {
      setup();
      // the header offers it; switching as the header does, without reloading the file
      expect(screen.getByRole("button", { name: "Cards" })).toBeInTheDocument();
      act(() => store.getState().setRawMode("plugin:cards:cards"));
      expect(await screen.findByTestId("plugin-note-mode")).toBeInTheDocument();
      expect(screen.queryByTestId("ms-editor")).not.toBeInTheDocument();
    } finally {
      store.setState({ installedPlugins: [], pluginStates: {} });
      store.getState().setRawMode("wysiwyg");
    }
  });

  test("shows the icon of the plugin of a mode; many modes in a list", async () => {
    const modeOf = (id: string, icon?: string): InstalledPlugin => ({
      ...cards,
      id,
      manifest: parseManifest({
        id,
        name: id.toUpperCase(),
        version: "1.0.0",
        ...(icon ? { icon } : {}),
        contributes: { noteModes: [{ id: "m", title: `Mode ${id}` }] },
      }),
    });
    const a = modeOf("a", "icon.svg");
    const enabled = { enabled: true, granted: [] };
    store.setState({ installedPlugins: [a], pluginStates: { a: enabled } });
    try {
      const { unmount } = setup();
      const button = screen.getByRole("button", { name: "Mode a" });
      expect(button.querySelector("img")?.getAttribute("src")).toMatch(
        /a\/icon\.svg$/,
      );
      unmount();
      // three: in a list under one button
      store.setState({
        installedPlugins: [a, modeOf("b"), modeOf("c")],
        pluginStates: { a: enabled, b: enabled, c: enabled },
      });
      setup();
      expect(screen.queryByRole("button", { name: "Mode a" })).toBeNull();
      await userEvent.click(
        screen.getByRole("button", { name: /Modes of plugins/ }),
      );
      await userEvent.click(await screen.findByText("Mode c"));
      expect(store.getState().rawMode).toBe("plugin:c:m");
    } finally {
      store.setState({ installedPlugins: [], pluginStates: {} });
      store.getState().setRawMode("wysiwyg");
    }
  });

  test("shows the editor for the mode of a plugin not enabled", async () => {
    store.setState({ installedPlugins: [cards], pluginStates: {} });
    store.getState().setRawMode("plugin:cards:cards");
    try {
      setup();
      expect(await screen.findByTestId("ms-editor")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cards" })).toBeNull();
      // kept, for when it is enabled again
      expect(store.getState().rawMode).toBe("plugin:cards:cards");
    } finally {
      store.setState({ installedPlugins: [] });
      store.getState().setRawMode("wysiwyg");
    }
  });

  test("writes content changes to disk once the typing pauses", async () => {
    vi.useFakeTimers();
    try {
      setup();
      await callEditor("onChange", "new", {});
      await callEditor("onChange", "new text", {});
      expect(writeFile).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(SAVE_DELAY_MS);
      });
      // the last text only, the file ends with a newline
      expect(writeFile).toHaveBeenCalledTimes(1);
      expect(writeFile).toHaveBeenCalledWith(note.id, "new text\n");
    } finally {
      vi.useRealTimers();
    }
  });

  test("writes the last changes at once when the note is closed", async () => {
    const { unmount } = setup();
    await callEditor("onChange", "line\n", {});
    expect(writeFile).not.toHaveBeenCalled();
    unmount();
    await act(async () => {});
    expect(writeFile).toHaveBeenCalledWith(note.id, "line\n");
  });

  test("edits reach the notes in the store, debounced and on leaving", async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = setup();
      await callEditor("onChange", "typed #todo#", {});
      expect(store.getState().notes.get(note.id)?.content).toBe(note.content);
      await act(async () => {
        vi.advanceTimersByTime(800);
      });
      expect(store.getState().notes.get(note.id)?.content).toBe("typed #todo#");
      await callEditor("onChange", "last words", {});
      unmount();
      expect(store.getState().notes.get(note.id)?.content).toBe("last words");
    } finally {
      vi.useRealTimers();
    }
  });

  test("search callbacks open the sidebar search", () => {
    setup();
    act(() => {
      editor.props.onSearchSelectText("needle" as never);
    });
    expect(store.getState().sidebarTab).toBe(SidebarTab.Search);
    expect(store.getState().sidebarSearchQuery).toBe("needle");
    expect(store.getState().sidebarSearchType).toBe("content");
    act(() => {
      editor.props.onClickHashtag("tag" as never);
    });
    expect(store.getState().sidebarSearchType).toBe("hashtag");
    expect(store.getState().isSidebarOpen).toBe(true);
  });

  test("onSearchLink returns encoded note titles", async () => {
    setup();
    const results = await callEditor("onSearchLink", "My");
    expect(results).toEqual([{ title: "My Note", url: "My%20Note" }]);
  });

  test("onCreateLink reuses existing notes and creates new ones", async () => {
    setup();
    await expect(callEditor("onCreateLink", " Other ")).resolves.toBe("Other");
    await expect(callEditor("onCreateLink", "Brand New")).resolves.toBe(
      "Brand%20New",
    );
    const created = store.getState().notes.get("/root/sub/Brand New.md");
    expect(created).toMatchObject({
      title: "Brand New",
      file_path: "/root/sub/Brand New.md",
    });
    expect(writeFile).toHaveBeenCalledWith("/root/sub/Brand New.md", " ");
  });

  test("onOpenLink opens urls externally", async () => {
    setup();
    await callEditor("onOpenLink", "https://mdsilo.com");
    expect(invoke).toHaveBeenCalledWith("open_url", {
      url: "https://mdsilo.com",
    });
  });

  test("onOpenLink navigates to existing notes", async () => {
    setup();
    await callEditor("onOpenLink", "Other");
    expect(viewState()).toEqual({ view: "md", params: { noteId: other.id } });
  });

  test("onOpenLink resolves legacy links with `_` for spaces", async () => {
    setup();
    await callEditor("onOpenLink", "My_Note");
    expect(viewState()).toEqual({ view: "md", params: { noteId: note.id } });
    expect(store.getState().notes.get("/root/sub/My_Note.md")).toBeUndefined();
  });

  test("onOpenLink creates missing notes", async () => {
    setup();
    await callEditor("onOpenLink", "Fresh%20One");
    expect(viewState()).toEqual({
      view: "md",
      params: { noteId: "/root/sub/Fresh One.md" },
    });
  });

  test("onClickAttachment resolves relative paths against init dir", async () => {
    setup();
    await callEditor("onClickAttachment", "./assets/a%20b.pdf");
    expect(invoke).toHaveBeenCalledWith("open_url", {
      url: "/root/assets/a b.pdf",
    });
  });

  test("attachFile copies into assets and describes the file", async () => {
    setup();
    vi.mocked(dialog.open).mockResolvedValueOnce("/pics/cat.png" as never);
    const base = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === "copy_file_to_assets"
        ? ["/root/assets/cat.png", "./assets/cat.png"]
        : base?.(cmd, args as never),
    );
    const attaches = await callEditor("attachFile", "image/*");
    expect(invoke).toHaveBeenCalledWith("copy_file_to_assets", {
      srcPath: "/pics/cat.png",
      workDir: "/root",
    });
    expect(attaches).toEqual([
      { type: "image/png", name: "cat.png", size: 42, src: "./assets/cat.png" },
    ]);
    // in the tree at once
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("get_file_meta", {
        filePath: "/root/assets/cat.png",
      }),
    );
  });

  test("uploadFile saves a pasted image in the assets", async () => {
    setup();
    const base = vi.mocked(invoke).getMockImplementation();
    const written: string[] = [];
    vi.mocked(invoke).mockImplementation(
      async (cmd: string, args?: unknown, options?: unknown) => {
        if (cmd === "file_exist")
          return written.includes((args as { filePath: string }).filePath);
        if (cmd === "write_file_raw" || cmd === "write_file_bytes") {
          const headers = (options as { headers?: Record<string, string> })
            ?.headers;
          written.push(
            headers
              ? decodeURIComponent(headers["file-path"])
              : (args as { filePath: string }).filePath,
          );
          return true;
        }
        return base?.(cmd, args as never);
      },
    );
    const file = Object.assign(new File(["x"], "my cat (1).png"), {
      arrayBuffer: async () => new ArrayBuffer(1),
    });
    const upload = editor.props.uploadFile as unknown as (
      f: File,
    ) => Promise<string>;
    let hrefs: string[] = [];
    await act(async () => {
      hrefs = await Promise.all([upload(file), upload(file)]);
    });
    expect(hrefs).toEqual([
      "./assets/my%20cat%20%281%29.png",
      "./assets/my%20cat%20%281%29-1.png",
    ]);
    expect(written).toEqual([
      "/root/assets/my cat (1).png",
      "/root/assets/my cat (1)-1.png",
    ]);
  });

  test("attachFile returns nothing when cancelled", async () => {
    setup();
    await expect(callEditor("attachFile", "*")).resolves.toEqual([]);
  });

  test("onSaveDiagram writes the decoded svg when path chosen and skips on cancel", async () => {
    setup();
    vi.mocked(dialog.save).mockResolvedValueOnce(null);
    await callEditor("onSaveDiagram", "<svg>&copy;</svg>", "mermaid");
    expect(writeFile).not.toHaveBeenCalled();
    vi.mocked(dialog.save).mockResolvedValueOnce(
      "/root/mindmap/My-Note-mermaid.svg",
    );
    await callEditor("onSaveDiagram", "<svg>&copy;</svg>", "mermaid");
    expect(writeFile).toHaveBeenCalledWith(
      "/root/mindmap/My-Note-mermaid.svg",
      "<svg>©</svg>",
    );
  });

  test("onCopyHash copies title plus hash", () => {
    setup();
    editor.props.onCopyHash("#intro" as never);
    expect(copy).toHaveBeenCalledWith("My Note#intro");
  });

  test("renaming the title moves the file and updates backlinks", async () => {
    setup({ withInitDir: false });
    const title = screen.getByRole("textbox");
    title.textContent = "Renamed";
    await act(async () => {
      fireEvent.blur(title);
    });
    await waitFor(() =>
      expect(viewState().params?.noteId).toBe("/root/sub/Renamed.md"),
    );
    expect(deleteFile).toHaveBeenCalledWith(note.id);
    expect(writeFile).toHaveBeenCalledWith(
      "/root/sub/Renamed.md",
      "disk content",
    );
    expect(store.getState().notes.get(note.id)).toBeUndefined();
    expect(store.getState().notes.get("/root/sub/Renamed.md")?.title).toBe(
      "Renamed",
    );
    expect(store.getState().notes.get(other.id)?.content).toBe(
      "links [[Renamed]]",
    );
  });

  test("does not rename to an existing title", async () => {
    setup();
    const title = screen.getByRole("textbox");
    title.textContent = "Other";
    await act(async () => {
      fireEvent.blur(title);
    });
    expect(deleteFile).not.toHaveBeenCalled();
  });

  test("edits in conflict with the file: no other mode, not renamed", async () => {
    setup();
    act(() => {
      store.getState().setCurrentNoteId(note.id);
      setConflict(note.id, { mine: "mine", theirs: "theirs" });
    });
    const shown = store.getState().currentNote[note.id];
    const mode = store.getState().rawMode;
    await act(async () => {
      fireEvent.click(document.querySelectorAll("#note-header-btns button")[2]);
    });
    expect(store.getState().rawMode).toBe(mode);

    const title = screen.getByRole("textbox");
    title.textContent = "Renamed";
    await act(async () => {
      fireEvent.blur(title);
    });
    expect(writeFile).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveTextContent("My Note");
    // not read again from the file
    expect(store.getState().currentNote[note.id]).toBe(shown);
    act(() => {
      store.getState().setCurrentNoteId("");
      setConflict(note.id);
    });
  });

  test("toggles backlinks", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /BackLinks/ }));
    expect(
      await screen.findByText(/BackLinks$/, { selector: "p" }),
    ).toBeInTheDocument();
  });

  describe("issues", () => {
    function seedIssues() {
      let d = issueOps.createIssue(issueOps.defaultIssueData(), {
        title: "Linked bug",
        notes: [note.id],
      });
      d = issueOps.createIssue(d, {
        title: "Mentions it",
        body: "see [[My Note]]",
      });
      d = issueOps.createIssue(d, { title: "Unrelated" });
      issueStore.setState({ data: d, dir: "/root", isLoaded: true });
    }
    afterEach(() => {
      cleanup(); // unmount before resetting the store
      resetIssueStore();
    });

    test("onSearchLink also offers issues", async () => {
      seedIssues();
      setup();
      const results = await callEditor("onSearchLink", "Linked");
      expect(results).toEqual([{ title: "@1 Linked bug", url: "issue:1" }]);
      await expect(callEditor("onSearchLink", "@3")).resolves.toEqual([
        { title: "@3 Unrelated", url: "issue:3" },
      ]);
      // as written before
      await expect(callEditor("onSearchLink", "#3")).resolves.toEqual([
        { title: "@3 Unrelated", url: "issue:3" },
      ]);
    });

    test("onOpenLink opens issue links", async () => {
      seedIssues();
      setup();
      await callEditor("onOpenLink", "issue:2");
      expect(viewState()).toEqual({ view: "issue", issueNumber: 2 });
    });

    test("shows issues referencing the note", async () => {
      seedIssues();
      setup();
      const refs = await screen.findByTestId("issue-refs");
      expect(refs).toHaveTextContent("Referenced by issues");
      expect(refs).toHaveTextContent("@1 Linked bug");
      expect(refs).toHaveTextContent("@2 Mentions itmentioned");
      expect(refs).not.toHaveTextContent("Unrelated");
      await userEvent.click(
        screen.getByRole("button", { name: "@1 Linked bug" }),
      );
      expect(viewState()).toEqual({ view: "issue", issueNumber: 1 });
    });

    test("renaming the note updates issue links", async () => {
      seedIssues();
      setup();
      const title = screen.getByRole("textbox");
      title.textContent = "Renamed";
      await act(async () => {
        fireEvent.blur(title);
      });
      await waitFor(() =>
        expect(viewState().params?.noteId).toBe("/root/sub/Renamed.md"),
      );
      const issues = issueStore.getState().data.issues;
      expect(issues[0].notes).toEqual(["/root/sub/Renamed.md"]);
      expect(issues[1].body).toBe("see [[Renamed]]");
    });
  });

  test("clicking the path lists the parent dir", async () => {
    setup();
    store.getState().setCurrentDir("/root");
    await act(async () => {
      fireEvent.click(screen.getByText("root/sub/My Note.md"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(store.getState().currentDir).toBe("/root/sub");
    expect(invoke).toHaveBeenCalledWith("get_parent_dir", { path: note.id });
  });
});
