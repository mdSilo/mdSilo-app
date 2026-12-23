import { invoke } from "@tauri-apps/api/core";
import { writeBytes } from "@/reader/library/library";
import { openFilePaths } from "@/workspace/open";
import { createDirRecursive, joinPath } from "@/workspace/util";

/** The link of a file in `assets/`, as written in the notes */
const assetHref = (name: string) =>
  encodeURI(`./assets/${name}`).replace(/\(/g, "%28").replace(/\)/g, "%29");

// one after the other: two pasted at once do not get the same name
let last: Promise<unknown> = Promise.resolve();

/**
 * Saves a file in `assets/` of the notes, as attached files are, by a name no
 * other file there has.
 */
export function saveToAssets(
  root: string,
  fileName: string,
  data: () => Promise<Uint8Array>,
): Promise<{ path: string; href: string }> {
  const save = async () => {
    const dir = joinPath(root, "assets");
    await createDirRecursive(dir);
    const dot = fileName.lastIndexOf(".");
    const [stem, ext] =
      dot > 0 ? [fileName.slice(0, dot), fileName.slice(dot)] : [fileName, ""];
    for (let i = 0; ; i++) {
      const name = i === 0 ? fileName : `${stem}-${i}${ext}`;
      const path = joinPath(dir, name);
      if (await invoke<boolean>("file_exist", { filePath: path })) continue;
      if (!(await writeBytes(path, await data())))
        throw new Error(`Can't write ${path}`);
      // in the tree now, not once the watcher tells
      void openFilePaths([path]);
      return { path, href: assetHref(name) };
    }
  };
  const saved = last.then(save, save);
  last = saved;
  return saved;
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * The name to save an image as: its own; by the time for one of the clipboard,
 * they are all named `image.png`.
 */
export function imageNameOf(file: File, now = new Date()): string {
  const name = file.name
    // not in a file name, or read as a part of a link
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, "-")
    .replace(/^[.\s]+/, "")
    .trim();
  if (name && !/^image\.\w+$/i.test(name)) return name;
  const ext =
    file.type === "image/jpeg"
      ? "jpg"
      : (/^image\/(\w+)/.exec(file.type)?.[1] ?? "png");
  const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `image-${day}-${time}.${ext}`;
}
