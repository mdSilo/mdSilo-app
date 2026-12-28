import { invoke } from "@tauri-apps/api/core";
import {
  message,
  open,
  type OpenDialogOptions,
} from "@tauri-apps/plugin-dialog";
import { t } from "@/i18n";
import { pickFolder } from "./folderPicker";
import { askForStorage, isPrivateDir, markCopy } from "./storage";

const extensionOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
};

type Picked = { path: string; copied: boolean };

/**
 * The dialogs to open on Android. Folders: our own one, by their paths, with
 * the access to all files. Files: the picker of the system, which gives URIs;
 * their paths where the files are on the device and can be accessed, else (in
 * a cloud, no access) copies of them in the cache, see `isCopy`.
 */
export async function openOnAndroid(
  options: OpenDialogOptions,
): Promise<string | string[] | null> {
  if (options.directory) {
    const state = await askForStorage(
      t("mdSilo needs the access to files to open a folder of the device."),
    );
    if (!state.granted) return null;
    const from = options.defaultPath;
    const dir = await pickFolder(
      state.volumes,
      options.title ?? t("Open Folder"),
      from && !isPrivateDir(from, state) ? from : undefined,
    );
    return dir && options.multiple ? [dir] : dir;
  }
  // no filters: they become MIME types, and Android knows none for .md, .mobi
  // and others, which could not be chosen then. Checked below instead
  const { filters, defaultPath: _defaultPath, ...rest } = options;
  const answer = (await open(rest)) as string | string[] | null;
  const uris = typeof answer === "string" ? [answer] : (answer ?? []);
  if (!uris.length) return null;

  const extensions = (filters ?? []).flatMap((f) => f.extensions);
  // those of other types are not copied
  const picked = await invoke<Picked[]>("android_picked", { uris, extensions });
  const fit = picked.filter(
    ({ path }) =>
      !extensions.length ||
      extensions.some((e) => e.toLowerCase() === extensionOf(path)),
  );
  if (!fit.length) {
    await message(
      t("Choose a file of these types: {types}", {
        types: extensions.join(", "),
      }),
    );
    return null;
  }
  for (const { path, copied } of fit) if (copied) markCopy(path);
  return options.multiple ? fit.map((p) => p.path) : fit[0].path;
}
