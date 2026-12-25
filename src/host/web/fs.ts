/**
 * Virtual file system on IndexedDB for the web version.
 * Every file or directory is a record in the `files` store keyed by its path.
 */
import {
  FILES,
  getAll,
  getAllKeys,
  getMany,
  get,
  hasKey,
  reqToPromise,
  tx,
} from "./idb";
import {
  ROOT,
  basename,
  isHidden,
  isTextFile,
  isWithin,
  normalize,
  parent,
} from "./path";
import { emitFsChange } from "./watch";
import { loadDemo } from "./demo";

export type FileData = string | Blob;

export interface FsEntry {
  path: string;
  parent: string;
  name: string;
  is_dir: boolean;
  data?: FileData;
  size: number;
  created: number; // ms since epoch
  modified: number;
  accessed: number;
}

export const DEFAULT_DIR = "/mdSilo";

const WELCOME = `# Welcome to mdSilo

This is the **web version** of mdSilo. Your notes are stored in this browser (IndexedDB).

- Create a note with \`Ctrl/Cmd + N\`
- Open another folder, or import a folder from your device, via the **Open Folder** dialog
- Export notes via the note menu, files will be downloaded by your browser

Clearing site data in your browser will delete the notes, please back up regularly.
`;

function sizeOf(data?: FileData): number {
  if (data === undefined) return 0;
  return typeof data === "string" ? new Blob([data]).size : data.size;
}

function newEntry(
  path: string,
  isDir: boolean,
  data?: FileData,
  now = Date.now(),
): FsEntry {
  return {
    path,
    parent: parent(path),
    name: basename(path),
    is_dir: isDir,
    data: isDir ? undefined : (data ?? ""),
    size: isDir ? 0 : sizeOf(data),
    created: now,
    modified: now,
    accessed: now,
  };
}

/** key range of all descendants of dir */
function descendantsRange(dir: string): IDBKeyRange {
  const prefix = dir === ROOT ? "/" : `${dir}/`;
  // lower bound open: excludes the root `/` itself, no other path ends with `/`
  return IDBKeyRange.bound(prefix, `${prefix}\uffff`, true, false);
}

let initialized: Promise<void> | null = null;

/** make sure the root dir and the default workspace exist */
export function initFs(): Promise<void> {
  if (!initialized) {
    initialized = (async () => {
      const root = await get<FsEntry>(FILES, ROOT);
      if (root) {
        // the book of the demo, if it could not be fetched then; once this
        // init is done (it uses the files), not waited for
        if (import.meta.env.MODE !== "test")
          void import("./demoBook")
            .then((m) => m.addMissingDemoBook())
            .catch(() => undefined);
        return;
      }
      // the demo of the first run: the manual, a book and some issues; not in tests
      const demo =
        import.meta.env.MODE === "test" ? [] : await loadDemo().catch(() => []);
      await tx(FILES, "readwrite", (t) => {
        const s = t.objectStore(FILES);
        s.put(newEntry(ROOT, true));
        s.put(newEntry(DEFAULT_DIR, true));
        // in the workspace layout, see src/workspace/layout.ts
        for (const dir of ["reading", "writing", ".mdsilo", ".mdsilo/local"]) {
          s.put(newEntry(`${DEFAULT_DIR}/${dir}`, true));
        }
        s.put(newEntry(`${DEFAULT_DIR}/.mdsilo/.gitignore`, false, "local/\n"));
        const meta = { version: 1, createdAt: new Date().toISOString() };
        s.put(
          newEntry(
            `${DEFAULT_DIR}/.mdsilo/workspace.json`,
            false,
            JSON.stringify(meta, null, 2),
          ),
        );
        if (demo.length === 0) {
          s.put(newEntry(`${DEFAULT_DIR}/writing/Welcome.md`, false, WELCOME));
        }
        const dirs = new Set<string>();
        for (const file of demo) {
          const path = `${DEFAULT_DIR}/${file.path}`;
          // the parent dirs, up to the workspace
          for (
            let dir = parent(path);
            dir !== DEFAULT_DIR && !dirs.has(dir);
            dir = parent(dir)
          ) {
            dirs.add(dir);
            s.put(newEntry(dir, true));
          }
          s.put(newEntry(path, false, file.data));
        }
      });
    })().catch((e) => {
      initialized = null;
      throw e;
    });
  }
  return initialized;
}

/** for test */
export function resetFsInit() {
  initialized = null;
}

export async function stat(path: string): Promise<FsEntry | undefined> {
  await initFs();
  return get<FsEntry>(FILES, normalize(path));
}

export async function exists(path: string): Promise<boolean> {
  await initFs();
  // the key only: the content of a large file is not read
  return hasKey(FILES, normalize(path));
}

/** Those of the paths which exist: by the keys of their dirs, for many. */
export async function existing(paths: string[]): Promise<Set<string>> {
  const wanted = new Set(paths.map(normalize));
  const dirs = new Set([...wanted].map(parent));
  const listed = await Promise.all([...dirs].map(listPaths));
  return new Set(listed.flat().filter((path) => wanted.has(path)));
}

/** The texts of the files which exist, by their paths, read at once. */
export async function readTexts(paths: string[]): Promise<Map<string, string>> {
  await initFs();
  const entries = await getMany<FsEntry>(FILES, paths.map(normalize));
  return new Map(
    await Promise.all(
      entries
        .filter((e) => !e.is_dir)
        .map(async ({ path, data = "" }) => {
          const text = typeof data === "string" ? data : await data.text();
          return [path, text] as const;
        }),
    ),
  );
}

export async function isDir(path: string): Promise<boolean> {
  return Boolean((await stat(path))?.is_dir);
}

export async function isFile(path: string): Promise<boolean> {
  const entry = await stat(path);
  return Boolean(entry && !entry.is_dir);
}

/**
 * direct children of dir; with skipHidden, the hidden ones are left out by
 * their path, never read
 */
export async function readDir(
  dir: string,
  skipHidden = false,
): Promise<FsEntry[]> {
  await initFs();
  const d = normalize(dir);
  if (!skipHidden) {
    const entries = await getAll<FsEntry>(FILES, d, "parent");
    return entries.filter((e) => e.path !== ROOT);
  }
  const paths = (await listPaths(d)).filter(
    (p) => !basename(p).startsWith("."),
  );
  return getMany<FsEntry>(FILES, paths);
}

/** the paths of the direct children of dir, no record read */
export async function listPaths(dir: string): Promise<string[]> {
  await initFs();
  const keys = await getAllKeys(FILES, normalize(dir), "parent");
  return (keys as string[]).filter((p) => p !== ROOT);
}

/** all descendants of dir, recursively */
export async function walk(
  dir: string,
  skipHidden = false,
): Promise<FsEntry[]> {
  await initFs();
  const d = normalize(dir);
  if (!skipHidden) return getAll<FsEntry>(FILES, descendantsRange(d));
  // skip hidden entries and everything inside a hidden dir, by their keys:
  // the content under them (e.g. `.mdsilo`) is never read
  const base = d === ROOT ? 0 : d.length;
  const keys = (await getAllKeys(FILES, descendantsRange(d))) as string[];
  const visible = keys.filter(
    (p) =>
      !p
        .slice(base)
        .split("/")
        .some((seg) => seg.startsWith(".")),
  );
  return getMany<FsEntry>(FILES, visible);
}

/**
 * Whether a descendant of dir is as asked: the records read one by one, up to
 * the first found, not all at once (their content with them).
 */
export async function someEntry(
  dir: string,
  test: (entry: FsEntry) => boolean,
): Promise<boolean> {
  await initFs();
  return tx(FILES, "readonly", (t) => {
    const req = t
      .objectStore(FILES)
      .openCursor(descendantsRange(normalize(dir)));
    return new Promise<boolean>((resolve, reject) => {
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(false);
        if (test(cursor.value as FsEntry)) return resolve(true);
        cursor.continue();
      };
    });
  });
}

export async function readText(path: string): Promise<string> {
  const entry = await stat(path);
  if (!entry || entry.is_dir) throw new Error(`No such file: ${path}`);
  const data = entry.data ?? "";
  return typeof data === "string" ? data : await data.text();
}

export async function readBlob(path: string): Promise<Blob> {
  const entry = await stat(path);
  if (!entry || entry.is_dir) throw new Error(`No such file: ${path}`);
  const data = entry.data ?? "";
  return typeof data === "string" ? new Blob([data]) : data;
}

/**
 * create dir and all missing ancestors
 * @returns false if any of the ancestors is a file
 */
export async function mkdirp(dir: string): Promise<boolean> {
  await initFs();
  const d = normalize(dir);
  const created: string[] = [];
  const ok = await tx(FILES, "readwrite", async (t) => {
    const s = t.objectStore(FILES);
    const chain: string[] = [];
    for (let p = d; p !== ROOT; p = parent(p)) chain.unshift(p);
    for (const p of chain) {
      const entry = await reqToPromise<FsEntry | undefined>(s.get(p));
      if (entry) {
        if (!entry.is_dir) return false;
        continue;
      }
      await reqToPromise(s.put(newEntry(p, true)));
      created.push(p);
    }
    return true;
  });
  if (created.length) emitFsChange("create", created);
  return ok;
}

/** create an empty file if it does not already exist (never truncates existing files) */
export async function createFile(path: string): Promise<boolean> {
  const p = normalize(path);
  if (p === ROOT) return false;
  if (!(await mkdirp(parent(p)))) return false;
  let created = false;
  const ok = await tx(FILES, "readwrite", async (t) => {
    const s = t.objectStore(FILES);
    const old = await reqToPromise<FsEntry | undefined>(s.get(p));
    if (old) return !old.is_dir;
    created = true;
    await reqToPromise(s.put(newEntry(p, false, "")));
    return true;
  });
  if (ok && created) emitFsChange("create", [p]);
  return ok;
}

/** write file, create parent dirs if needed */
export async function writeFile(
  path: string,
  data: FileData,
): Promise<boolean> {
  const p = normalize(path);
  if (p === ROOT) return false;
  if (!(await mkdirp(parent(p)))) return false;
  // keep text files as string, so they are searchable and cheap to read
  const content =
    typeof data !== "string" && isTextFile(p) ? await data.text() : data;
  let isNew = false;
  const ok = await tx(FILES, "readwrite", async (t) => {
    const s = t.objectStore(FILES);
    const old = await reqToPromise<FsEntry | undefined>(s.get(p));
    if (old?.is_dir) return false;
    isNew = !old;
    const now = Date.now();
    const entry = newEntry(p, false, content, now);
    if (old) entry.created = old.created;
    await reqToPromise(s.put(entry));
    return true;
  });
  if (ok) emitFsChange(isNew ? "create" : "write", [p]);
  return ok;
}

/** delete files or dirs recursively */
export async function remove(paths: string[]): Promise<boolean> {
  await initFs();
  const removed: string[] = [];
  await tx(FILES, "readwrite", async (t) => {
    const s = t.objectStore(FILES);
    for (const path of paths) {
      const p = normalize(path);
      if (p === ROOT) continue;
      const entry = await reqToPromise<FsEntry | undefined>(s.get(p));
      if (!entry) continue;
      if (entry.is_dir) await reqToPromise(s.delete(descendantsRange(p)));
      await reqToPromise(s.delete(p));
      removed.push(p);
    }
  });
  if (removed.length) emitFsChange("remove", removed);
  return removed.length === paths.length;
}

/** rename or move file or dir, overwrite the target file if any */
export async function rename(
  fromPath: string,
  toPath: string,
): Promise<boolean> {
  const from = normalize(fromPath);
  const to = normalize(toPath);
  if (from === ROOT || to === ROOT) return false;
  if (from === to) return exists(from);
  if (isWithin(to, from)) return false; // can not move a dir into itself
  if (!(await mkdirp(parent(to)))) return false;
  const ok = await tx(FILES, "readwrite", async (t) => {
    const s = t.objectStore(FILES);
    const entry = await reqToPromise<FsEntry | undefined>(s.get(from));
    if (!entry) return false;
    const target = await reqToPromise<FsEntry | undefined>(s.get(to));
    if (target && (target.is_dir || entry.is_dir)) return false;
    const moving = entry.is_dir
      ? [
          entry,
          ...(await reqToPromise<FsEntry[]>(s.getAll(descendantsRange(from)))),
        ]
      : [entry];
    if (entry.is_dir) await reqToPromise(s.delete(descendantsRange(from)));
    await reqToPromise(s.delete(from));
    for (const item of moving) {
      const newPath = to + item.path.slice(from.length);
      await reqToPromise(
        s.put({
          ...item,
          path: newPath,
          parent: parent(newPath),
          name: basename(newPath),
          modified: item.path === from ? Date.now() : item.modified,
        }),
      );
    }
    return true;
  });
  if (ok) {
    emitFsChange("renameFrom", [from]);
    emitFsChange("renameTo", [to]);
    emitFsChange("renamed", [from, to]);
  }
  return ok;
}

/** copy a file */
export async function copyFile(
  srcPath: string,
  toPath: string,
): Promise<boolean> {
  const entry = await stat(srcPath);
  if (!entry || entry.is_dir) return false;
  return writeFile(toPath, entry.data ?? "");
}

/** simple metadata, the shape of Rust FileMetaData */
export function toMeta(entry: FsEntry, withText: boolean) {
  const time = (ms: number) => ({
    secs_since_epoch: Math.floor(ms / 1000),
    nanos_since_epoch: (ms % 1000) * 1e6,
  });
  return {
    file_path: entry.path,
    file_name: entry.name,
    file_text: withText && typeof entry.data === "string" ? entry.data : "",
    created: time(entry.created),
    last_modified: time(entry.modified),
    last_accessed: time(entry.accessed),
    size: entry.size,
    readonly: false,
    is_dir: entry.is_dir,
    is_file: !entry.is_dir,
    is_hidden: isHidden(entry.path),
  };
}
