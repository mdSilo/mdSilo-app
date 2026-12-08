import { store } from "@/state/store";
import { clearMarks } from "@/reader/marks";
import { createHost, type PluginHost } from "./host";
import {
  enabledPlugins,
  grantedPermissions,
  loadOf,
  pluginUrl,
  type InstalledPlugin,
} from "./registry";
import { askTrusted, dispatchView } from "./trusted";
import { workspaceMethods } from "./workspaceApi";
import { readerMethods } from "./readerApi";
import { clearEditorMarks, editorMethods } from "./editorApi";

/**
 * The main page of a plugin running in the background, in a hidden sandboxed
 * frame, to be asked: to draw a code block, to act on the text selected...
 * One frame per plugin, loaded on its first use, closed when it is disabled.
 * It has the methods of the workspace as views do (`notes.read`…), and of
 * the book open (`reader.*`) and the note open (`editor.*`), each with its
 * permission: to read the note it
 * is given, say.
 */
type Background = {
  plugin: InstalledPlugin;
  hasNet: boolean;
  frame: HTMLIFrameElement;
  host: PluginHost;
  ready: Promise<void>;
  cancelReady: () => void;
};

const backgrounds = new Map<string, Background>();

const READY_TIMEOUT_MS = 15_000;

function backgroundOf(plugin: InstalledPlugin): Background {
  const hasNet = grantedPermissions(plugin).includes("net");
  const old = backgrounds.get(plugin.id);
  if (old?.plugin === plugin && old.hasNet === hasNet) return old;
  if (old) closeBackground(plugin.id);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:absolute;width:0;height:0;border:0;visibility:hidden";
  // the scripts of the page run before its load event: then it listens
  let cancelReady = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(`${plugin.manifest?.name ?? plugin.id} did not load in time`),
      );
    }, READY_TIMEOUT_MS);
    const onLoad = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    frame.addEventListener("load", onLoad, { once: true });
    cancelReady = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      frame.removeEventListener("load", onLoad);
    };
  });
  // avoid unhandled rejection if timed out before anyone awaits ready
  ready.catch(() => undefined);
  // its own load: installed again, the page is read anew
  frame.src = `${pluginUrl(plugin.id, plugin.manifest?.main ?? "index.html")}?v=${loadOf(plugin)}`;
  document.body.append(frame);
  const host = createHost(
    plugin,
    frame,
    () => ({
      ...workspaceMethods(dispatchView),
      ...readerMethods(plugin),
      ...editorMethods(plugin),
    }),
    { hidden: true },
  );
  const background = { plugin, hasNet, frame, host, ready, cancelReady };
  backgrounds.set(plugin.id, background);
  return background;
}

function closeBackground(id: string) {
  const background = backgrounds.get(id);
  if (!background) return;
  background.cancelReady();
  background.host.dispose();
  background.frame.remove();
  backgrounds.delete(id);
}

/** Closes the frames of the plugins no longer enabled, changed, or with updated net permission. */
export function syncBackgrounds() {
  const enabled = new Map(
    enabledPlugins().map((plugin) => [plugin.id, plugin]),
  );
  for (const [id, background] of backgrounds) {
    const current = enabled.get(id);
    const hasNet = current
      ? grantedPermissions(current).includes("net")
      : false;
    if (current !== background.plugin || hasNet !== background.hasNet)
      closeBackground(id);
  }
}

// the plugins enabled: those no longer, their marks taken away
let enabledIds = new Set<string>();

/** The marks of the plugins disabled or uninstalled since, in the books and the notes, taken away. */
export function clearMarksOfDisabled() {
  const now = new Set(enabledPlugins().map((plugin) => plugin.id));
  for (const id of enabledIds)
    if (!now.has(id)) {
      clearMarks({ owner: id });
      clearEditorMarks(id);
    }
  enabledIds = now;
}

store.subscribe((state, prev) => {
  if (
    state.installedPlugins !== prev.installedPlugins ||
    state.pluginStates !== prev.pluginStates
  ) {
    syncBackgrounds();
    clearMarksOfDisabled();
  }
});

/** Asks the main page of the plugin, loaded in the background if not yet. */
export async function askPlugin(
  plugin: InstalledPlugin,
  method: string,
  params?: unknown,
): Promise<unknown> {
  // in the app itself, no frame
  if (plugin.manifest?.mode === "trusted")
    return askTrusted(plugin, method, params);
  const { host, ready } = backgroundOf(plugin);
  await ready;
  return host.call(method, params);
}
