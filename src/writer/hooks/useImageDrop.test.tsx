import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { useRef } from "react";

type Listener = (e: { payload: object }) => void;
let listener: Listener | undefined;
const unlisten = vi.fn();
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (fn: Listener) => {
      listener = fn;
      return unlisten;
    },
  }),
}));
vi.mock("@/workspace/util", async (original) => ({
  ...(await original<object>()),
  isTauri: true,
}));

import { useImageDrop } from "./useImageDrop";

const onDrop = vi.fn();
const Target = () => {
  const ref = useRef<HTMLDivElement>(null);
  useImageDrop(ref, onDrop);
  return (
    <>
      <div ref={ref}>
        <p id="in" />
      </div>
      <p id="out" />
    </>
  );
};
const drop = (on: string, paths: string[], type = "drop") => {
  document.elementFromPoint = () => document.getElementById(on);
  listener!({ payload: { type, paths, position: { x: 3, y: 4 } } });
};

beforeEach(() => {
  listener = undefined;
  onDrop.mockReset();
});

describe("image files dropped on the desktop", () => {
  test("only the images, only on the element", async () => {
    const { unmount } = render(<Target />);
    await waitFor(() => expect(listener).toBeDefined());
    drop("out", ["/a.png"]);
    drop("in", ["/a.txt"]);
    drop("in", ["/a.png"], "enter");
    expect(onDrop).not.toHaveBeenCalled();
    drop("in", ["/a.PNG", "/b.txt", "/c.jpg"]);
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(["/a.PNG", "/c.jpg"], {
      left: 3,
      top: 4,
    });
    unmount();
    expect(unlisten).toHaveBeenCalled();
  });
});
