import { invoke } from "@tauri-apps/api/core";
import { t } from "@/i18n";
import type { Volume } from "./storage";

/**
 * A dialog to choose a folder of the device by its path. The picker of Android
 * gives no path, and refuses the storage itself and Download.
 */

type Entry = { file_name: string; file_path: string; is_dir: boolean };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
const rootOf = (volumes: Volume[], dir: string) =>
  volumes.find((v) => dir === v.path || dir.startsWith(`${v.path}/`));

export function pickFolder(
  volumes: Volume[],
  title: string,
  from?: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = el(
      "div",
      "fixed inset-0 z-[9998] flex items-center justify-center bg-base-300/80",
    );
    overlay.dataset.testid = "folder-picker";
    const box = el(
      "div",
      "flex flex-col w-[92vw] max-w-lg h-[80vh] overflow-hidden rounded-lg bg-base-100 text-base-content shadow-popover",
    );
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", title);
    const head = el("div", "px-4 pt-3 text-lg font-semibold", title);
    const bar = el("div", "flex items-center gap-2 px-4 py-2");
    const up = el("button", "btn btn-sm", "↑");
    up.setAttribute("aria-label", t("Parent folder"));
    const where = el("div", "flex-1 min-w-0 text-sm break-words opacity-70");
    const add = el("button", "btn btn-sm", t("New Folder"));
    bar.append(up, where, add);
    const naming = el("form", "hidden items-center gap-2 px-4 pb-2");
    const nameInput = el("input", "input input-sm flex-1");
    nameInput.placeholder = t("New folder name");
    nameInput.setAttribute("aria-label", t("New folder name"));
    naming.append(nameInput, el("button", "btn btn-sm", t("Create")));
    const problem = el("div", "hidden px-4 pb-2 text-sm text-error");
    problem.setAttribute("role", "alert");
    const list = el("div", "flex-1 overflow-y-auto border-y border-base-300");
    const foot = el("div", "flex justify-end gap-2 px-4 py-3");
    const cancel = el("button", "btn btn-sm", t("Cancel"));
    const ok = el("button", "btn btn-sm btn-primary", t("Select Folder"));
    foot.append(cancel, ok);
    box.append(head, bar, naming, problem, list, foot);
    overlay.append(box);

    // "": the list of the volumes
    let dir = "";
    let shown = 0;

    const close = (picked: string | null) => {
      shown++; // what is still being read or made is not shown any more
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      resolve(picked);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close(null);
    };
    const showNaming = (show: boolean) => {
      naming.classList.toggle("hidden", !show);
      naming.classList.toggle("flex", show);
      nameInput.value = "";
      if (show) nameInput.focus();
    };
    const showProblem = (text: string) => {
      problem.textContent = text;
      problem.classList.toggle("hidden", !text);
    };

    const show = async (next: string) => {
      const seq = ++shown;
      let folders: Volume[] = volumes;
      let readable = true;
      if (next) {
        const [entries, canRead] = await Promise.all([
          invoke<Entry[]>("list_directory", { dir: next }).catch(() => []),
          invoke<boolean>("android_can_read_dir", { dir: next }).catch(
            () => false,
          ),
        ]);
        readable = canRead;
        folders = entries
          .filter((e) => e.is_dir)
          .map((e) => ({ name: e.file_name, path: e.file_path }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      if (seq !== shown) return; // another one tapped meanwhile
      dir = next;
      showNaming(false);
      showProblem("");
      const root = rootOf(volumes, dir);
      where.textContent = root ? root.name + dir.slice(root.path.length) : "";
      up.disabled = !dir || (dir === root?.path && volumes.length === 1);
      // the storage itself is not a workspace: all the files of the device
      ok.disabled = !dir || dir === root?.path || !readable;
      add.disabled = !dir || !readable;
      list.replaceChildren(
        ...folders.map(({ name, path }) => {
          const row = el(
            "button",
            "flex items-center w-full gap-2 px-4 py-3 text-left hover:bg-base-200",
          );
          row.append(
            el("span", "", "📁"),
            el("span", "min-w-0 truncate", name),
          );
          row.onclick = () => void show(path);
          return row;
        }),
      );
      if (!folders.length)
        list.append(
          el(
            "div",
            "p-4 text-sm opacity-70",
            readable
              ? t("No folders in it")
              : t("Android gives no access to this folder"),
          ),
        );
      list.scrollTop = 0;
    };

    up.onclick = () =>
      void show(dir === rootOf(volumes, dir)?.path ? "" : parentOf(dir));
    add.onclick = () => showNaming(naming.classList.contains("hidden"));
    naming.onsubmit = (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name || name.startsWith(".") || name.includes("/")) return;
      const made = `${dir}/${name}`;
      showProblem("");
      const seq = shown;
      void invoke<boolean>("create_dir_recursive", { dirPath: made })
        .catch(() => false)
        .then((ok) => {
          if (seq !== shown) return; // gone to another folder, or closed
          if (ok) void show(made);
          else
            showProblem(t("The folder {name} can't be created here", { name }));
        });
    };
    cancel.onclick = () => close(null);
    ok.onclick = () => close(dir);
    overlay.onclick = (e) => {
      if (e.target === overlay) close(null);
    };
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);

    const start = from && rootOf(volumes, from) ? parentOf(from) : "";
    void show(rootOf(volumes, start) ? start : (volumes[0]?.path ?? ""));
  });
}
