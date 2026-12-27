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
