import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "@/testUtils";
import type { NearbyDevice } from "./api";
import ShareDialog from "./ShareDialog";

const ID = "d".repeat(64);
const nearby: NearbyDevice[] = [
  { id: ID, name: "Laptop", accepting: true, mine: false },
  { id: "e".repeat(64), name: "Desk", accepting: false, mine: false },
];

async function sendToLaptop() {
  render(
    <ShareDialog
      books={[{ path: "/ws/reading/a.epub", title: "A Book" }]}
      onClose={() => {}}
    />,
  );
  await userEvent.click(screen.getByRole("tab", { name: "Send to a device" }));
  expect(await screen.findByText("Laptop")).toBeInTheDocument();
  const sends = screen.getAllByRole("button", { name: "Send" });
  // the device not receiving: not to send to
  expect(sends[1]).toBeDisabled();
  await userEvent.click(sends[0]);
}

describe("ShareDialog: sent to a device", () => {
  it("sends the books, and tells they were accepted", async () => {
    const sent: unknown[] = [];
    mockInvoke(invoke, {
      file_exist: false,
      p2p_nearby: nearby,
      send_books: (args: Record<string, unknown>) => {
        sent.push([args.to, args.toName]);
        return { accepted: true };
      },
    });
    await sendToLaptop();
    expect(
      await screen.findByText("Laptop accepted: the books are on their way."),
    ).toBeInTheDocument();
    expect(sent).toEqual([[ID, "Laptop"]]);
  });

  it("tells why the books were not taken", async () => {
    mockInvoke(invoke, {
      file_exist: false,
      p2p_nearby: nearby,
      send_books: { accepted: false, reason: "off" },
    });
    await sendToLaptop();
    expect(
      await screen.findByText(/Laptop does not receive books sent/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Laptop")).toBeInTheDocument();
  });
  it("stops sending when closed while waiting for the answer", async () => {
    const sent: unknown[] = [];
    const canceled: unknown[] = [];
    const onClose = vi.fn();
    mockInvoke(invoke, {
      file_exist: false,
      p2p_nearby: nearby,
      // no answer yet
      send_books: (args: Record<string, unknown>) => {
        sent.push(args.id);
        return new Promise(() => {});
      },
      send_cancel: (args: Record<string, unknown>) => {
        canceled.push(args.id);
      },
    });
    render(
      <ShareDialog
        books={[{ path: "/ws/reading/a.epub", title: "A Book" }]}
        onClose={onClose}
      />,
    );
    await userEvent.click(
      screen.getByRole("tab", { name: "Send to a device" }),
    );
    await screen.findByText("Laptop");
    await userEvent.click(screen.getAllByRole("button", { name: "Send" })[0]);
    // waiting: not to switch to the share code meanwhile
    expect(screen.getByRole("tab", { name: "Share code" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(typeof sent[0]).toBe("string");
    expect(canceled).toEqual(sent);
  });
});

describe("ShareDialog: share code", () => {
  it("shares for so many devices only, if asked", async () => {
    const made: unknown[] = [];
    mockInvoke(invoke, {
      file_exist: false,
      p2p_qr: "<svg/>",
      share_create: (args: Record<string, unknown>) => {
        made.push(args.maxDownloads);
        return {
          id: "s",
          ticket: "mdsilo:blobx",
          titles: ["A Book"],
          createdAt: 0,
          downloads: 0,
          maxDownloads: 2,
        };
      },
    });
    render(
      <ShareDialog
        books={[{ path: "/ws/reading/a.epub", title: "A Book" }]}
        onClose={() => {}}
      />,
    );
    const limit = await screen.findByLabelText("Got by");
    expect(limit).toHaveValue("0");
    await userEvent.selectOptions(limit, "2");
    await userEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText(/mdsilo:blobx/)).toBeInTheDocument();
    expect(made).toEqual([2]);
  });
});
