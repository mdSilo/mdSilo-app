import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "@/testUtils";
import { store } from "@/state/store";
import type { OfferEvent, Preview } from "./api";
import { DEFAULT_CONFIG, type ShareConfig } from "./config";
import OfferPrompt from "./OfferPrompt";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (e: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, h: (e: { payload: unknown }) => void) => {
    handlers.set(name, h);
    return () => handlers.delete(name);
  }),
}));
vi.mock("@/reader/library/library", () => ({
  importBookFile: async () => "/ws/reading/a.epub",
  readLibrary: async () => ({ version: 1, books: {} }),
  refreshLibrary: async () => ({ version: 1, books: {} }),
  bookIdOf: () => undefined,
}));
vi.mock("@/workspace/open", () => ({ listDir: async () => [] }));

const CODE = `mdsilo:blob${"a".repeat(40)}`;
const FROM = "b".repeat(64);

const offerOf = (mine: boolean): OfferEvent => ({
  id: "0f",
  from: FROM,
  fromName: "Ann",
  mine,
  titles: ["A Book"],
  size: 2048,
  ticket: CODE,
});

const preview: Preview = {
  id: "1f",
  peer: FROM,
  path: "lan",
  manifest: {
    version: 1,
    from: { name: "Ann" },
    createdAt: "",
    items: [{ kind: "book", name: "a.epub", size: 10, title: "A Book" }],
  },
};

/** past the moment a new offer takes no click */
const settle = () => new Promise((r) => setTimeout(r, 450));

function offer(o: OfferEvent) {
  act(() => handlers.get("p2p://offer")?.({ payload: o }));
}

describe("OfferPrompt", () => {
  let answers: unknown[];
  let saved: ShareConfig[];
  let previews: unknown[];

  beforeEach(() => {
    answers = [];
    saved = [];
    previews = [];
    store.setState({ initDir: "/ws" });
    mockInvoke(invoke, {
      offer_answer: (args: Record<string, unknown>) => {
        answers.push(args.accept);
      },
      p2p_config: { config: DEFAULT_CONFIG, nodeId: "c".repeat(64) },
      p2p_set_config: (args: Record<string, unknown>) => {
        saved.push(args.config as ShareConfig);
        return { config: args.config, nodeId: "c".repeat(64) };
      },
      receive_preview: (args: Record<string, unknown>) => {
        previews.push(args.ticket);
        return preview;
      },
      receive_start: [
        { kind: "book", name: "a.epub", path: "/inbox/a.epub", size: 10 },
      ],
      receive_clear: undefined,
    });
  });

  it("asks, then gets the books accepted, the sender made one's own", async () => {
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(false));
    expect(
      await screen.findByText("Ann wants to send you 1 book (2.0 KB)."),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByLabelText("This is my device: take its books without asking"),
    );
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeInTheDocument();
    expect(answers).toEqual([true]);
    expect(previews).toEqual([CODE]);
    expect(saved[0].devices).toEqual([{ id: FROM, name: "Ann" }]);
  });

  it("declines, the first offer at once", async () => {
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(false));
    const decline = await screen.findByRole("button", { name: "Decline" });
    // no offer before it to have meant the click for: taken
    await userEvent.click(decline);
    await waitFor(() => expect(answers).toEqual([false]));
    expect(previews).toEqual([]);
  });

  it("takes the books of one's own devices without asking", async () => {
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(true));
    expect(
      await screen.findByText("1 book added to the library."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(answers).toEqual([true]);
  });

  it("answers once, even clicked twice, the next offer kept", async () => {
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(false));
    offer({ ...offerOf(false), id: "1e", fromName: "Bo" });
    const decline = await screen.findByRole("button", { name: "Decline" });
    await settle();
    await userEvent.dblClick(decline);
    expect(
      await screen.findByText("Bo wants to send you 1 book (2.0 KB)."),
    ).toBeInTheDocument();
    expect(answers).toEqual([false]);
  });

  it("tells an offer accepted too late", async () => {
    mockInvoke(invoke, {
      offer_answer: () => {
        throw "The offer has expired";
      },
    });
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(false));
    const accept = await screen.findByRole("button", { name: "Accept" });
    await settle();
    await userEvent.click(accept);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The offer has expired",
    );
  });

  it("declines with no workspace to put books in", async () => {
    store.setState({ initDir: "" });
    render(<OfferPrompt />);
    await waitFor(() => expect(handlers.has("p2p://offer")).toBe(true));
    offer(offerOf(true));
    await waitFor(() => expect(answers).toEqual([false]));
  });
});
