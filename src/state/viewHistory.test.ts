import { beforeEach, describe, expect, test } from "vitest";
import { store } from "@/state/store";
import { previousView, recordView, resetViewHistory } from "./viewHistory";

beforeEach(() => {
  resetViewHistory();
  store.getState().setInitDir("/ws");
});

describe("viewHistory", () => {
  test("goes back through the views, and stops at the first", () => {
    recordView({ view: "library" });
    recordView({ view: "issue", number: 2 });
    expect(previousView()).toEqual({ view: "library" });
    expect(previousView()).toEqual({ view: "default" });
    expect(previousView()).toBeUndefined();
    // still there: the next view goes back to it
    recordView({ view: "graph" });
    expect(previousView()).toEqual({ view: "default" });
  });

  test("the same view again is one", () => {
    recordView({ view: "book", path: "/ws/a.epub" });
    recordView({ view: "book", path: "/ws/a.epub", cfi: "x" });
    expect(previousView()).toEqual({ view: "default" });
  });

  test("a book opens where it was left", () => {
    recordView({ view: "book", path: "/ws/a.epub", cfi: "x" });
    recordView({ view: "graph" });
    expect(previousView()).toEqual({ view: "book", path: "/ws/a.epub" });
  });

  test("leaves out the views of another folder", () => {
    recordView({ view: "md", params: { noteId: "/ws/a.md" } });
    store.getState().setInitDir("/other");
    recordView({ view: "library" });
    expect(previousView()).toEqual({ view: "default" });
  });
});
