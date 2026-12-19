import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "@/testUtils";
import { RELAY_LIMIT, RELAY_STOP, type Preview, type Received } from "./api";
import ReceiveDialog from "./ReceiveDialog";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const { importBookFile } = vi.hoisted(() => ({ importBookFile: vi.fn() }));
vi.mock("@/reader/library/library", () => ({
  importBookFile: (ws: string, src: string) => importBookFile(ws, src),
  readLibrary: async () => ({ version: 1, books: { owned: {} } }),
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
    expect(screen.getByText("In your library")).toBeTruthy();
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

  it("puts annotations beside their book, not over the reader's", async () => {
    const copies: unknown[] = [];
    mockInvoke(invoke, {
      receive_preview: previewOf("lan", 10, [
        { kind: "annotations", name: "a.epub.md", size: 5 },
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
