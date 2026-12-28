import { invoke } from "@tauri-apps/api/core";
import { ask, message, open } from "@tauri-apps/plugin-dialog";
import { store } from "@/state/store";
import { openOnAndroid } from "./dialog";
import {
  androidStartupDir,
  bringIn,
  isCopy,
  needsAccessAgain,
} from "./storage";

const PRIVATE = "/storage/emulated/0/Android/data/com.mdsilo.app/files/mdSilo";
const SHARED = "/storage/emulated/0/Documents/mdSilo";
const volumes = [{ name: "Phone", path: "/storage/emulated/0" }];

const picks = (uris: unknown, picked: { path: string; copied: boolean }[]) => {
  vi.mocked(open).mockResolvedValue(uris as never);
  vi.mocked(invoke).mockResolvedValue(picked);
};

/** the device: the access given or not, and what the settings page gives */
const device = (granted: boolean, grants = false, dirs: string[] = []) => {
  const state = (g: boolean) => ({
    granted: g,
    volumes,
    privateWorkspace: PRIVATE,
  });
  vi.mocked(invoke).mockImplementation((async (
    cmd: string,
    args: Record<string, string>,
  ) => {
    if (cmd === "android_storage") return state(granted);
    if (cmd === "android_request_storage") return state((granted = grants));
    if (cmd === "android_workspace") return granted ? SHARED : PRIVATE;
    if (cmd === "is_dir") return dirs.includes(args.path);
    if (cmd === "list_directory")
      return args.dir === "/storage/emulated/0"
        ? [
            { file_name: "a.md", file_path: `${args.dir}/a.md`, is_dir: false },
            {
              file_name: "Download",
              file_path: `${args.dir}/Download`,
              is_dir: true,
            },
          ]
        : [];
    return true;
  }) as never);
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe("openOnAndroid", () => {
  test("files on the device by their paths, others as copies", async () => {
    picks(
      ["content://a", "content://b"],
      [
        { path: "/s/a.md", copied: false },
        { path: "/c/2/b.MD", copied: true },
      ],
    );
    const filters = [{ name: "file", extensions: ["md"] }];
    expect(await openOnAndroid({ multiple: true, filters })).toEqual([
      "/s/a.md",
      "/c/2/b.MD",
    ]);
    expect(isCopy("/s/a.md")).toBe(false);
    expect(isCopy("/c/2/b.MD")).toBe(true);
    // Android would hide the files of types it does not know
    expect(vi.mocked(open).mock.calls[0][0]).not.toHaveProperty("filters");
    expect(invoke).toHaveBeenCalledWith("android_picked", {
      uris: ["content://a", "content://b"],
      extensions: ["md"],
    });
  });

  test("the extension is of the name, not of a folder", async () => {
    const filters = [{ name: "file", extensions: ["md", "0/readme"] }];
    for (const path of ["/s/v1.0/README", "/s/md", "/s/.md"]) {
      picks("content://a", [{ path, copied: false }]);
      expect(await openOnAndroid({ filters }), path).toBeNull();
    }
  });

  test("a file of another type is refused, saying so", async () => {
    picks("content://a", [{ path: "/c/1/a.exe", copied: true }]);
    const filters = [{ name: "file", extensions: ["md"] }];
    expect(await openOnAndroid({ filters })).toBeNull();
    expect(message).toHaveBeenCalled();
  });

  test("cancelled: nothing", async () => {
    picks(null, []);
    expect(await openOnAndroid({})).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  test("a folder is chosen in our own dialog, Download too", async () => {
    device(true);
    const picked = openOnAndroid({ directory: true });
    const button = (text: string) =>
      vi.waitFor(() => {
        const found = [...document.querySelectorAll("button")].find((b) =>
          b.textContent?.includes(text),
        );
        if (!found) throw new Error(`no ${text}`);
        return found;
      });
    const folder = await button("Download");
    // the storage itself is no workspace; files are not listed
    expect((await button("Select Folder")).disabled).toBe(true);
    expect(document.body.textContent).not.toContain("a.md");
    folder.click();
    await vi.waitFor(async () =>
      expect((await button("Select Folder")).disabled).toBe(false),
    );
    (await button("Select Folder")).click();
    expect(await picked).toBe("/storage/emulated/0/Download");
    expect(document.querySelector("[data-testid=folder-picker]")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  test("a folder not readable, or not created, is not chosen", async () => {
    device(true);
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((async (cmd: string, args: never) => {
      if (cmd === "create_dir_recursive") return false;
      if (cmd === "android_can_read_dir")
        return !(args as { dir: string }).dir.endsWith("/Download");
      return base(cmd, args);
    }) as never);
    const picked = openOnAndroid({ directory: true });
    const picker = () =>
      document.querySelector<HTMLElement>("[data-testid=folder-picker]")!;
    const button = (text: string) =>
      [...picker().querySelectorAll("button")].find((b) =>
        b.textContent?.includes(text),
      )!;
    await vi.waitFor(() => expect(button("Download")).toBeTruthy());

    const input = picker().querySelector("input")!;
    input.value = "a:b";
    picker()
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() =>
      expect(picker().querySelector("[role=alert]")?.textContent).toContain(
        "a:b",
      ),
    );
    // still in the folder before
    button("Download").click();
    await vi.waitFor(() =>
      expect(picker().textContent).toContain("no access to this folder"),
    );
    expect(button("Select Folder").disabled).toBe(true);
    expect(button("New Folder").disabled).toBe(true);
    button("Cancel").click();
    expect(await picked).toBeNull();
  });

  test("a folder created after going to another one is not shown", async () => {
    device(true);
    const base = vi.mocked(invoke).getMockImplementation()!;
    let created = (_ok: boolean) => {};
    vi.mocked(invoke).mockImplementation(((cmd: string, args: never) =>
      cmd === "create_dir_recursive"
        ? new Promise((r) => (created = r))
        : base(cmd, args)) as never);
    const picked = openOnAndroid({ directory: true });
    const picker = () =>
      document.querySelector<HTMLElement>("[data-testid=folder-picker]")!;
    const button = (text: string) =>
      [...picker().querySelectorAll("button")].find((b) =>
        b.textContent?.includes(text),
      )!;
    await vi.waitFor(() => expect(button("Download")).toBeTruthy());
    picker().querySelector("input")!.value = "new";
    picker()
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    button("Download").click();
    await vi.waitFor(() =>
      expect(button("Select Folder").disabled).toBe(false),
    );
    created(true);
    await new Promise((r) => setTimeout(r));
    button("Select Folder").click();
    expect(await picked).toBe("/storage/emulated/0/Download");
  });

  test("no folder without the access to files", async () => {
    device(false);
    vi.mocked(ask).mockResolvedValue(false);
    expect(await openOnAndroid({ directory: true })).toBeNull();
    expect(document.querySelector("[data-testid=folder-picker]")).toBeNull();
  });
});

describe("androidStartupDir", () => {
  test("asks once on the first start; refused: the private folder", async () => {
    device(false);
    vi.mocked(ask).mockResolvedValue(false);
    expect(await androidStartupDir([])).toBe(PRIVATE);
    expect(await androidStartupDir([PRIVATE])).toBe(PRIVATE);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  test("given: Documents/mdSilo, also in place of the private one", async () => {
    device(false, true, [PRIVATE]);
    vi.mocked(ask).mockResolvedValue(true);
    expect(await androidStartupDir([PRIVATE])).toBe(SHARED);
  });

  test("the private notes are copied out also if another folder opens", async () => {
    device(true, true, [PRIVATE, "/storage/emulated/0/Notes"]);
    expect(await androidStartupDir(["/storage/emulated/0/Notes"])).toBe(
      "/storage/emulated/0/Notes",
    );
    expect(invoke).toHaveBeenCalledWith("android_workspace");
  });

  test("the folder they were copied to is opened, asked for once", async () => {
    device(true, true, [PRIVATE]);
    expect(await androidStartupDir([PRIVATE])).toBe(SHARED);
    const made = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "android_workspace");
    // a second call gives Documents/mdSilo, not the one copied to beside it
    expect(made).toHaveLength(1);
  });

  test("asks again for a folder which needs the access", async () => {
    device(false, true, ["/storage/emulated/0/Notes"]);
    localStorage.setItem("mdsilo-storage-asked", "1");
    vi.mocked(ask).mockResolvedValue(true);
    expect(await androidStartupDir(["/storage/emulated/0/Notes"])).toBe(
      "/storage/emulated/0/Notes",
    );
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

test("a folder is asked for again only if the access was refused", async () => {
  device(false);
  expect(await needsAccessAgain("/storage/emulated/0/Notes", PRIVATE)).toBe(
    true,
  );
  expect(await needsAccessAgain(PRIVATE, PRIVATE)).toBe(false);
  device(true);
  expect(await needsAccessAgain("/storage/emulated/0/Notes", SHARED)).toBe(
    false,
  );
});

test("bringIn copies only the copies, not over a file there", async () => {
  picks("content://b", [{ path: "/c/9/b.md", copied: true }]);
  await openOnAndroid({});
  store.setState({ initDir: "/n" });
  vi.mocked(invoke).mockImplementation((async (
    cmd: string,
    args: { filePath: string; root: string; parts: string[] },
  ) => {
    if (cmd === "join_paths") return [args.root, ...args.parts].join("/");
    return cmd === "file_exist" ? args.filePath === "/n/b.md" : true;
  }) as never);
  expect(await bringIn(["/s/a.md", "/c/9/b.md"])).toEqual([
    "/s/a.md",
    "/n/b-1.md",
  ]);
});
