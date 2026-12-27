/**
 * The dialogs of the system to choose files, for all the platforms: import
 * `open` and `save` from here, not from `@tauri-apps/plugin-dialog`.
 */
import * as dialog from "@tauri-apps/plugin-dialog";
import { isAndroid } from "@/workspace/env";
import { openOnAndroid } from "./android/dialog";

export const open = <T extends dialog.OpenDialogOptions>(
  options: T,
): Promise<dialog.OpenDialogReturn<T>> =>
  isAndroid
    ? (openOnAndroid(options) as Promise<dialog.OpenDialogReturn<T>>)
    : dialog.open(options);

/** Android: the URI of the file created, which the commands writing files take */
export const save = (options?: dialog.SaveDialogOptions) =>
  dialog.save(options);
