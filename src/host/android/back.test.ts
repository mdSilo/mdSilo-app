import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { store } from "@/state/store";
import { recordView, resetViewHistory } from "@/state/viewHistory";
import { openFilePath } from "@/workspace/open";
import { back } from "./back";

vi.mock("@/workspace/open", () => ({ openFilePath: vi.fn() }));

const dispatch = vi.fn();
const width = window.innerWidth;

const overlay = (role: string) => {
  const el = document.createElement("div");
  el.setAttribute("role", role);
  // jsdom has no layout
  el.getClientRects = () => [{}] as unknown as DOMRectList;
  document.body.append(el);
  return el;
};

beforeEach(() => {
  resetViewHistory();
  dispatch.mockReset();
  store.getState().setIsSidebarOpen(false);
  store.getState().setIsChatOpen(false);
});
afterEach(() => {
  document.body.replaceChildren();
  window.innerWidth = width;
});

describe("back", () => {
  test("closes the last overlay by Escape, and stays in the view", () => {
    recordView({ view: "graph" });
    const under = overlay("dialog");
    const top = overlay("menu");
    top.addEventListener("keydown", (e) => {
      if (e.key === "Escape") top.remove();
      e.stopPropagation();
    });
    expect(back(dispatch)).toBe(true);
    expect(top.isConnected).toBe(false);
    expect(under.isConnected).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
  });

  test("an overlay that does not close holds it once only", () => {
    recordView({ view: "graph" });
    overlay("dialog");
    back(dispatch);
    expect(back(dispatch)).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ view: "default" });
  });

  test("an overlay hidden, not removed, is closed again once shown again", () => {
    vi.useFakeTimers();
    recordView({ view: "graph" });
    const menu = overlay("menu");
    // after a slow animation
    menu.addEventListener("keydown", () =>
      setTimeout(() => (menu.style.visibility = "hidden"), 500),
    );
    back(dispatch);
    vi.runAllTimers();
    menu.style.visibility = "";
    expect(back(dispatch)).toBe(true);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(menu.style.visibility).toBe("hidden");
    expect(dispatch).not.toHaveBeenCalled();
  });

  test("Back twice: only the last note shows, also if read first", async () => {
    const reads: Record<string, (note: unknown) => void> = {};
    vi.mocked(openFilePath).mockImplementation(
      (id) => new Promise((r) => (reads[id] = r as never)),
    );
    for (const id of ["/a.md", "/b.md", "/c.md"])
      recordView({ view: "md", params: { noteId: id } });
    back(dispatch);
    back(dispatch);
    reads["/a.md"]({});
    reads["/b.md"]({});
    await new Promise((r) => setTimeout(r));
    expect(dispatch.mock.calls).toEqual([
      [{ view: "md", params: { noteId: "/a.md" } }],
    ]);
  });

  test("a note which can't be read is skipped", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    vi.mocked(openFilePath).mockRejectedValue(new Error("read"));
    recordView({ view: "library" });
    recordView({ view: "md", params: { noteId: "/bad.md" } });
    recordView({ view: "graph" });
    back(dispatch);
    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith({ view: "library" }),
    );
  });

  test("closes the panes over the view on a phone only", () => {
    store.getState().setIsSidebarOpen(true);
    window.innerWidth = 1200;
    expect(back(dispatch)).toBe(false);
    window.innerWidth = 400;
    expect(back(dispatch)).toBe(true);
    expect(store.getState().isSidebarOpen).toBe(false);
    expect(back(dispatch)).toBe(false);
  });

  test("a note deleted since is skipped", async () => {
    vi.mocked(openFilePath).mockResolvedValue(undefined);
    recordView({ view: "library" });
    recordView({ view: "md", params: { noteId: "/gone.md" } });
    recordView({ view: "graph" });
    expect(back(dispatch)).toBe(true);
    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith({ view: "library" }),
    );
  });
});
