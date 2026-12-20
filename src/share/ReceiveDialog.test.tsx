import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "@/testUtils";
import { RELAY_LIMIT, RELAY_STOP, type Preview, type Received } from "./api";
import ReceiveDialog from "./ReceiveDialog";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const { importBookFile, library } = vi.hoisted(() => ({
  importBookFile: vi.fn(),
  // the books of the library, by hash
  library: { books: {} as Record<string, { file?: string }> },
}));
vi.mock("@/reader/library/library", () => ({
  importBookFile: (ws: string, src: string) => importBookFile(ws, src),
  readLibrary: async () => ({ version: 1, books: library.books }),
  bookIdOf: (lib: { books: Record<string, unknown> }, hash: string) =>
    lib.books[hash] ? hash : undefined,
}));

const CODE = `mdsilo:blob${"a".repeat(40)}`;

const previewOf = (
  path: Preview["path"],
  size: number,
  extra: Preview["manifest"]["items"] = [],
): Preview => ({
  id: "1f",
  peer: "abcdef0123456789",
  path,
  manifest: {
    version: 1,
    from: { name: "Bo" },
    createdAt: "",
    items: [
      {
        kind: "book",
        name: "a.epub",
        size,
        title: "A Book",
        bookHash: "owned",
      },
      ...extra,
    ],
  },
});

const book: Received = {
  kind: "book",
  name: "a.epub",
  path: "/inbox/a.epub",
  size: 1,
};

async function preview() {
  render(<ReceiveDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
  await userEvent.type(screen.getByLabelText("Share code"), CODE);
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
}

describe("ReceiveDialog", () => {
  beforeEach(() => {
    library.books = {};
    importBookFile.mockClear();
    importBookFile.mockImplementation(async (_ws: string, src: string) =>
      src.replace("/inbox/", "/ws/reading/"),
    );
  });

  it("asks before getting a big share through a relay", async () => {
    const starts: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("relay", RELAY_LIMIT + 1),
      receive_start: (args: Record<string, unknown>) => {
        starts.push(args.relayOk);
        return [book];
      },
      receive_clear: undefined,
    });
    await preview();
    expect(await screen.findByText("A Book")).toBeTruthy();
    expect(screen.getByText(/cannot be reached directly/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Receive anyway" }),
    );
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeTruthy();
    expect(starts).toEqual([true]);
  });

  it("gets a share reached directly, and asks if it falls back to a relay", async () => {
    const starts: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("direct", RELAY_LIMIT + 1),
      receive_start: (args: Record<string, unknown>) => {
        starts.push(args.relayOk);
        if (starts.length === 1) throw RELAY_STOP;
        return [book];
      },
      receive_clear: undefined,
    });
    await preview();
    expect(screen.queryByText(/cannot be reached directly/)).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: "Receive" }),
    );
    expect(await screen.findByText(/cannot be reached directly/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Receive anyway" }),
    );
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeTruthy();
    expect(starts).toEqual([false, true]);
  });

  it("leaves out a book in the library, unless chosen", async () => {
    library.books = { owned: { file: "reading/a.epub" } };
    const starts: unknown[] = [];
    mockInvoke(invoke, {
      file_exist: (args: Record<string, unknown>) =>
        args.filePath === "/ws/reading/a.epub",
      receive_preview: previewOf("relay", RELAY_LIMIT + 1),
      receive_start: (args: Record<string, unknown>) => {
        starts.push([args.relayOk, args.items]);
        return [book];
      },
      receive_clear: undefined,
    });
    await preview();
    expect(await screen.findByText("In your library")).toBeTruthy();
    const box = screen.getByLabelText("Receive A Book");
    expect((box as HTMLInputElement).checked).toBe(false);
    // nothing to get, so nothing to ask about
    expect(screen.queryByText(/cannot be reached directly/)).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Receive" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await userEvent.click(box);
    expect(screen.getByText(/cannot be reached directly/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Receive anyway" }),
    );
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeTruthy();
    expect(starts).toEqual([[true, ["a.epub"]]]);
  });

  it("gets only the annotations of a book in the library", async () => {
    library.books = { owned: { file: "reading/a.epub" } };
    const starts: unknown[] = [];
    const copies: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("lan", 10, [
        { kind: "annotations", name: "a.epub.md", size: 5, for: "a.epub" },
      ]),
      receive_start: (args: Record<string, unknown>) => {
        starts.push(args.items);
        return [
          {
            kind: "annotations",
            name: "a.epub.md",
            path: "/inbox/a.epub.md",
            size: 5,
            forName: null,
            book: "a.epub",
          },
        ];
      },
      file_exist: (args: Record<string, unknown>) =>
        args.filePath === "/ws/reading/a.epub",
      copy_file: (args: Record<string, unknown>) => {
        copies.push(args.toPath);
        return true;
      },
      receive_clear: undefined,
    });
    await preview();
    expect(await screen.findByText("Its annotations only")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Receive" }));
    expect(
      await screen.findByText(/Annotations of 1 book received/),
    ).toBeTruthy();
    expect(starts).toEqual([["a.epub.md"]]);
    expect(copies).toEqual(["/ws/reading/a.epub.md"]);
    expect(importBookFile).not.toHaveBeenCalled();
  });

  it("puts annotations beside their book, not over the reader's", async () => {
    const copies: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("lan", 10, [
        { kind: "annotations", name: "a.epub.md", size: 5, for: "a.epub" },
      ]),
      receive_start: [
        book,
        {
          kind: "annotations",
          name: "a.epub.md",
          path: "/inbox/a.epub.md",
          size: 5,
          forName: "a.epub",
        },
      ],
      file_exist: (args: Record<string, unknown>) =>
        args.filePath === "/ws/reading/a.epub.md",
      copy_file: (args: Record<string, unknown>) => {
        copies.push(args.toPath);
        return true;
      },
      receive_clear: undefined,
    });
    await preview();
    expect(await screen.findByText(/With annotations/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Receive" }));
    expect(
      await screen.findByText(/Annotations of 1 book received/),
    ).toBeTruthy();
    expect(copies).toEqual(["/ws/reading/a.epub.from-Bo.md"]);
  });

  it("gets a book of the library whose file is not on this device", async () => {
    // in library.json, synced from another device, its file not here
    library.books = { owned: { file: "reading/a.epub" } };
    const starts: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("lan", 10),
      receive_start: (args: Record<string, unknown>) => {
        starts.push(args.items);
        return [book];
      },
      file_exist: false,
      receive_clear: undefined,
    });
    await preview();
    expect(await screen.findByText("A Book")).toBeTruthy();
    expect(screen.queryByText("In your library")).toBeNull();
    const box = screen.getByLabelText("Receive A Book");
    expect((box as HTMLInputElement).checked).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Receive" }));
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeTruthy();
    expect(starts).toEqual([["a.epub"]]);
  });

  it("forgets a preview come after the dialog closed", async () => {
    let answer: (p: Preview) => void = () => {};
    const canceled: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: () => new Promise<Preview>((r) => (answer = r)),
      receive_cancel: (args: Record<string, unknown>) => {
        canceled.push(args.id);
      },
    });
    const { unmount } = render(
      <ReceiveDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />,
    );
    await userEvent.type(screen.getByLabelText("Share code"), CODE);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    unmount();
    answer(previewOf("lan", 10));
    await vi.waitFor(() => expect(canceled).toEqual(["1f"]));
  });

  it("refuses what is not a share code", async () => {
    mockInvoke(invoke, {});
    render(<ReceiveDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    await userEvent.type(screen.getByLabelText("Share code"), "hello");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      await screen.findByText("This is not a share code of mdSilo."),
    ).toBeTruthy();
  });
});
