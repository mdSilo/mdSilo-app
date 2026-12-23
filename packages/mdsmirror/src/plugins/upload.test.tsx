import * as React from "react";
import { act, render } from "@testing-library/react";
import { AllSelection, TextSelection } from "prosemirror-state";
import MsEditor, { Props } from "../index";

// images never load in jsdom: they do, or fail, at once
let loads = true;
const RealImage = globalThis.Image;

beforeEach(() => {
  loads = true;
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  // @ts-ignore
  globalThis.Image = class {
    onload: () => void = () => undefined;
    onerror: () => void = () => undefined;
    set src(_: string) {
      queueMicrotask(() => (loads ? this.onload() : this.onerror()));
    }
  };
});
afterEach(() => {
  globalThis.Image = RealImage;
  vi.restoreAllMocks();
});

const png = (name: string) => new File(["x"], name, { type: "image/png" });
const upload = async (file: File) => `./assets/${file.name}`;

const setup = async (props: Partial<Props>) => {
  const ref = React.createRef<MsEditor>();
  const result = render(<MsEditor ref={ref} {...props} />);
  await act(async () => undefined);
  const ed = ref.current as MsEditor;

  const send = async (type: string, key: string, data: object) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { clientX: 0, clientY: 0, [key]: data });
    await act(async () => {
      ed.view.dom.dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    return event;
  };
  return {
    ed,
    ...result,
    paste: (files: File[], text: Record<string, string> = {}) =>
      send("paste", "clipboardData", {
        files,
        items: [],
        types: Object.keys(text),
        getData: (type: string) => text[type] ?? "",
      }),
    drop: (files: File[]) =>
      send("drop", "dataTransfer", { files, types: [], getData: () => "" }),
    select: (from: number, to = from) =>
      act(async () => {
        const { tr } = ed.view.state;
        ed.view.dispatch(
          tr.setSelection(TextSelection.create(tr.doc, from, to))
        );
      }),
    placeholders: () => ed.view.dom.querySelectorAll(".placeholder img").length,
  };
};

describe("upload of images", () => {
  test("a pasted image is uploaded and put at the cursor", async () => {
    const onFileUploadStart = vi.fn();
    const onFileUploadStop = vi.fn();
    const { ed, paste, select, placeholders } = await setup({
      defaultValue: "before after",
      uploadFile: upload,
      onFileUploadStart,
      onFileUploadStop,
    });
    await select(8);
    const event = await paste([png("a.png")]);
    expect(event.defaultPrevented).toBe(true);
    expect(ed.text().trim()).toBe("before ![](./assets/a.png)after");
    expect(placeholders()).toBe(0);
    expect(onFileUploadStart).toHaveBeenCalledTimes(1);
    expect(onFileUploadStop).toHaveBeenCalledTimes(1);
  });

  describe("on WebKitGTK, where the paste tells nothing of the image", () => {
    const clipboard = (read: () => Promise<unknown>) =>
      Object.defineProperty(navigator, "clipboard", {
        value: { read },
        configurable: true,
      });
    afterEach(() => {
      Reflect.deleteProperty(navigator, "clipboard");
    });
    const run = async () => {
      const { ed, paste, select } = await setup({
        defaultValue: "before after",
        uploadFile: upload,
      });
      await select(8);
      await paste([]);
      return ed.text().trim();
    };

    test("it is read from the clipboard", async () => {
      clipboard(async () => [
        {
          types: ["image/png"],
          getType: async () => new Blob(["x"], { type: "image/png" }),
        },
      ]);
      expect(await run()).toBe("before ![](./assets/image.png)after");
    });

    test("nothing happens without one, or if not allowed", async () => {
      clipboard(async () => [{ types: ["text/plain"] }]);
      expect(await run()).toBe("before after");
      clipboard(async () => {
        throw new Error("NotAllowedError");
      });
      expect(await run()).toBe("before after");
    });
  });

  test("in a code block it goes after it, the code is kept", async () => {
    const { ed, paste, select } = await setup({
      defaultValue: "```js\nlet a;\n```\n\nend",
      uploadFile: upload,
    });
    await select(3, 5);
    await paste([png("a.png")]);
    expect(ed.text().trim()).toBe(
      "```js\nlet a;\n```\n\n![](./assets/a.png)\n\nend"
    );
  });

  test("it replaces the selection", async () => {
    const { ed, paste } = await setup({
      defaultValue: "one\n\ntwo",
      uploadFile: upload,
    });
    await act(async () => {
      const { tr } = ed.view.state;
      ed.view.dispatch(tr.setSelection(new AllSelection(tr.doc)));
    });
    await paste([png("a.png")]);
    expect(ed.text().trim()).toBe("![](./assets/a.png)");
  });

  test("several at once are all inserted", async () => {
    const { ed, paste, placeholders } = await setup({
      defaultValue: "text",
      uploadFile: upload,
    });
    await paste([png("a.png"), png("b.png"), png("c.png")]);
    for (const name of ["a", "b", "c"]) {
      expect(ed.text()).toContain(`![](./assets/${name}.png)`);
    }
    expect(placeholders()).toBe(0);
  });

  test("in a code block, the code is kept", async () => {
    const { ed, paste, select } = await setup({
      defaultValue: "```\nabcd\n```",
      uploadFile: upload,
    });
    await select(3);
    await paste([png("a.png")]);
    expect(ed.text()).toContain("![](./assets/a.png)");
    expect(ed.view.state.doc.textContent).toBe("abcd");
  });

  test("an uploaded image that does not load is inserted all the same", async () => {
    loads = false;
    const { ed, paste, placeholders } = await setup({
      defaultValue: "",
      uploadFile: upload,
    });
    await paste([png("a.png")]);
    expect(ed.text()).toContain("![](./assets/a.png)");
    expect(placeholders()).toBe(0);
  });

  test("a failed upload leaves nothing, and is told", async () => {
    const onShowToast = vi.fn();
    const { ed, paste, placeholders } = await setup({
      defaultValue: "text",
      uploadFile: () => Promise.reject(new Error("no space")),
      onShowToast,
    });
    await paste([png("a.png")]);
    expect(ed.text().trim()).toBe("text");
    expect(placeholders()).toBe(0);
    expect(onShowToast).toHaveBeenCalledWith("no space", expect.anything());
  });

  test("an upload ending after the editor is closed does nothing", async () => {
    const onShowToast = vi.fn();
    let done: (src: string) => void = () => undefined;
    const { paste, unmount } = await setup({
      defaultValue: "text",
      uploadFile: () => new Promise((resolve) => (done = resolve)),
      onShowToast,
    });
    await paste([png("a.png")]);
    unmount();
    await act(async () => {
      done("a.png");
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(onShowToast).not.toHaveBeenCalled();
  });

  test("text with a picture of itself, e.g. cells, is pasted as text", async () => {
    const uploadFile = vi.fn(upload);
    const { ed, paste } = await setup({ defaultValue: "", uploadFile });
    await paste([png("cells.png")], {
      "text/plain": "cell",
      "text/html": "<p>cell</p>",
    });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(ed.text()).toContain("cell");
  });

  test("other files, and no callback: nothing is uploaded", async () => {
    const uploadFile = vi.fn(upload);
    const some = await setup({ defaultValue: "text", uploadFile });
    await some.paste([new File(["x"], "a.zip", { type: "application/zip" })]);
    expect(uploadFile).not.toHaveBeenCalled();

    const none = await setup({ defaultValue: "text" });
    await none.paste([png("a.png")]);
    expect(none.ed.text().trim()).toBe("text");
  });

  test("the callback of the last render is used", async () => {
    const ref = React.createRef<MsEditor>();
    const { rerender } = render(<MsEditor ref={ref} defaultValue="" />);
    const uploadFile = vi.fn(upload);
    rerender(<MsEditor ref={ref} defaultValue="" uploadFile={uploadFile} />);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, {
      clipboardData: { files: [png("a.png")], getData: () => "" },
    });
    await act(async () => {
      ref.current?.view.dom.dispatchEvent(event);
    });
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });

  test("a dropped image is put where dropped, a moved one not uploaded", async () => {
    const uploadFile = vi.fn(upload);
    const { ed, drop } = await setup({
      defaultValue: "one\n\ntwo",
      uploadFile,
    });
    vi.spyOn(ed.view, "posAtCoords").mockReturnValue({
      pos: 9,
      inside: 5,
      affinity: 1,
    });
    const event = await drop([png("a.png")]);
    expect(event.defaultPrevented).toBe(true);
    expect(ed.text().trim()).toBe("one\n\ntwo![](./assets/a.png)");

    uploadFile.mockClear();
    ed.view.dragging = { slice: ed.view.state.doc.slice(0, 5), move: true };
    await drop([png("a.png")]);
    expect(uploadFile).not.toHaveBeenCalled();
  });
});
