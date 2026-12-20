import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "@/testUtils";
import { RELAY_STOP } from "./api";
import type { CircleBook, CircleInfo } from "./circles";
import { bestPaths, circleCover, holdersShown, inviteIn } from "./circles";
import CirclesDialog from "./CirclesDialog";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
const { importBookFile, libBooks } = vi.hoisted(() => ({
  importBookFile: vi.fn(),
  // the books of the library, by id: { file }
  libBooks: {} as Record<string, { file: string }>,
}));
vi.mock("@/reader/library/library", () => ({
  importBookFile: (ws: string, src: string) => importBookFile(ws, src),
  readLibrary: async () => ({ version: 1, books: libBooks }),
  bookIdOf: (lib: { books: Record<string, unknown> }, hash: string) =>
    lib.books[hash] ? hash : undefined,
}));

const INVITE = `mdsilo-circle:${"A".repeat(40)}`;

const club: CircleInfo = {
  id: "c".repeat(64),
  name: "Club",
  description: "Whales",
  creator: true,
  readOnly: false,
  members: 2,
  books: 2,
  mine: 1,
  author: "a".repeat(64),
  newBooks: 0,
};

const bookOf = (
  title: string,
  extra: Partial<CircleBook> = {},
): CircleBook => ({
  circle: club.id,
  circleName: "Club",
  hash: title.charCodeAt(0).toString(16).repeat(32).slice(0, 64),
  title,
  authors: ["Herman Melville"],
  format: "epub",
  size: 1000,
  name: `${title}.epub`,
  publishedAt: "",
  holders: [{ author: "b".repeat(64), name: "Bo", nodeIds: ["d".repeat(64)] }],
  mine: false,
  new: false,
  ...extra,
});

describe("bestPaths", () => {
  it("keeps the best path of a member in several circles", () => {
    expect(
      bestPaths([
        { a: "lan", b: "relay" },
        { a: "relay", b: "direct", c: "unknown" },
      ]),
    ).toEqual({ a: "lan", b: "direct", c: "unknown" });
  });
});

describe("inviteIn", () => {
  it("reads invites pasted with words around, or broken", () => {
    expect(inviteIn(`join us: ${INVITE} thanks`)).toBe(INVITE);
    expect(inviteIn(`${INVITE.slice(0, 30)}\n${INVITE.slice(30)}`)).toBe(
      INVITE,
    );
    expect(inviteIn("hello")).toBeUndefined();
  });
});

describe("circleCover", () => {
  it("asks again for a cover not got once another holder is online", async () => {
    let asked = 0;
    mockInvoke(invoke, {
      circle_cover: () => {
        asked += 1;
        throw new Error("offline");
      },
    });
    // its own cover: the covers missed are kept by the module
    const book = bookOf("Covered", { cover: "7".repeat(64) });
    expect(await circleCover(book)).toBeUndefined();
    expect(asked).toBe(1);
    // the same holders: not asked again for a while
    expect(await circleCover(book)).toBeUndefined();
    expect(asked).toBe(1);
    // a holder found online since: asked
    expect(await circleCover(book, ["d".repeat(64)])).toBeUndefined();
    expect(asked).toBe(2);
    // those tried before kept: tried again with a new one only
    expect(await circleCover(book, ["c".repeat(64)])).toBeUndefined();
    expect(asked).toBe(3);
    expect(await circleCover(book, ["d".repeat(64)])).toBeUndefined();
    expect(asked).toBe(3);
  });

  it("shows a cover got on a try again, whoever is online after", async () => {
    let fails = true;
    mockInvoke(invoke, {
      circle_cover: () => {
        if (fails) throw new Error("offline");
        return "data:image/jpeg;base64,BBBB";
      },
    });
    const book = bookOf("Recovered", { cover: "6".repeat(64) });
    expect(await circleCover(book)).toBeUndefined();
    fails = false;
    const url = "data:image/jpeg;base64,BBBB";
    expect(await circleCover(book, ["d".repeat(64)])).toBe(url);
    // shown again with none online: got, not hidden as missed before
    expect(await circleCover(book)).toBe(url);
  });
});

describe("holdersShown", () => {
  it("names a few holders, and counts the others", () => {
    expect(holdersShown(["A", "B", "C", "D"])).toEqual({
      names: ["A", "B", "C", "D"],
      others: 0,
    });
    expect(holdersShown(["A", "B", "C", "D", "E", "F"])).toEqual({
      names: ["A", "B", "C"],
      others: 3,
    });
  });
});

describe("CirclesDialog", () => {
  beforeEach(() => {
    importBookFile.mockImplementation(async () => "/ws/reading/Moby Dick.epub");
  });

  it("makes a circle, and shows its invite", async () => {
    const circles: CircleInfo[] = [];
    mockInvoke(invoke, {
      circle_list: () => circles,
      circle_search: [],
      circle_create: (args: Record<string, unknown>) => {
        const made = { ...club, name: String(args.name) };
        circles.push(made);
        return made;
      },
      circle_invite: (args: Record<string, unknown>) =>
        args.readOnly ? "mdsilo-circle:READ" : INVITE,
      p2p_qr: "<svg/>",
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    expect(
      await screen.findByText(/A circle is an invite-only group/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New circle" }));
    await userEvent.type(screen.getByLabelText("Name of the circle"), "Club");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByDisplayValue(INVITE)).toBeInTheDocument();
    await userEvent.click(
      screen.getByLabelText("Read only: can search and get books"),
    );
    expect(
      await screen.findByDisplayValue("mdsilo-circle:READ"),
    ).toBeInTheDocument();
  });

  it("joins a circle by an invite", async () => {
    const joined: unknown[] = [];
    const circles: CircleInfo[] = [];
    mockInvoke(invoke, {
      circle_list: () => circles,
      circle_search: [],
      circle_join: (args: Record<string, unknown>) => {
        joined.push(args.invite);
        circles.push(club);
        return club;
      },
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Join a circle" }),
    );
    const invite = screen.getByLabelText("Invite");
    // a share code pasted by mistake: told, not just a button disabled
    await userEvent.type(invite, "mdsilo:blobx");
    expect(
      screen.getByText(/This is not an invite to a circle/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
    await userEvent.clear(invite);
    await userEvent.type(invite, `here: ${INVITE}`);
    expect(screen.queryByText(/This is not an invite to a circle/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(await screen.findByText("Whales")).toBeInTheDocument();
    expect(joined).toEqual([INVITE]);
  });

  it("finds books, gets one, and asks before a relay", async () => {
    const downloads: unknown[] = [];
    const added: string[][] = [];
    const queries: unknown[] = [];
    mockInvoke(invoke, {
      circle_list: [club],
      circle_search: (args: Record<string, unknown>) => {
        queries.push(args.query);
        return [
          bookOf("Billy Budd", { size: 100 << 20 }),
          bookOf("Moby Dick"),
          bookOf("Typee", { mine: true }),
        ];
      },
      circle_download: (args: Record<string, unknown>) => {
        downloads.push([args.hash, args.relayOk]);
        if (downloads.length === 2) throw RELAY_STOP;
        return [
          { kind: "book", name: "x.epub", path: "/inbox/x.epub", size: 1 },
        ];
      },
      receive_clear: undefined,
      receive_cancel: undefined,
    });
    render(
      <CirclesDialog
        ws="/ws"
        onClose={() => {}}
        onAdded={(paths) => added.push(paths)}
      />,
    );
    expect(await screen.findByText("Moby Dick")).toBeInTheDocument();
    expect(screen.getAllByText(/Held by Bo/).length).toBe(3);
    // one's own: withdrawn, not got
    expect(screen.getAllByRole("button", { name: "Withdraw" }).length).toBe(1);
    const gets = screen.getAllByRole("button", { name: "Get" });
    // small: through a relay without asking
    await userEvent.click(gets[1]);
    expect(await screen.findByText("Added")).toBeInTheDocument();
    expect(added).toEqual([["/ws/reading/Moby Dick.epub"]]);
    // big: stopped on a relay, then asked
    await userEvent.click(screen.getByRole("button", { name: "Get" }));
    expect(
      await screen.findByRole("button", { name: "Get anyway" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Get anyway" }));
    await waitFor(() => expect(downloads.length).toBe(3));
    expect((downloads as unknown[][]).map((d) => d[1])).toEqual([
      true,
      false,
      true,
    ]);
    await userEvent.type(
      screen.getByLabelText("Search the books of your circles"),
      "moby",
    );
    await waitFor(() => expect(queries).toContain("moby"));
  });

  it("tells who is online, shows covers, and offers a book got", async () => {
    const published: unknown[] = [];
    mockInvoke(invoke, {
      circle_list: [club],
      circle_search: [
        bookOf("Moby Dick", { cover: "e".repeat(64) }),
        bookOf("Typee", {
          holders: [{ author: "f".repeat(64), nodeIds: ["9".repeat(64)] }],
        }),
      ],
      circle_online: { ["d".repeat(64)]: "lan" },
      circle_cover: "data:image/jpeg;base64,AAAA",
      circle_download: [
        { kind: "book", name: "x.epub", path: "/inbox/x.epub", size: 1 },
      ],
      circle_publish: (args: Record<string, unknown>) => {
        published.push(args);
        return 1;
      },
      receive_clear: undefined,
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    expect(await screen.findByText(/Online, nearby/)).toBeInTheDocument();
    expect(screen.getByText(/Offline/)).toBeInTheDocument();
    await waitFor(() =>
      expect(document.querySelector("img")?.getAttribute("src")).toBe(
        "data:image/jpeg;base64,AAAA",
      ),
    );
    await userEvent.click(screen.getAllByRole("button", { name: "Get" })[0]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Also offer it" }),
    );
    expect(await screen.findByText("Added and offered")).toBeInTheDocument();
    expect(published).toEqual([
      {
        id: club.id,
        items: [
          {
            path: "/ws/reading/Moby Dick.epub",
            title: "Moby Dick",
            authors: ["Herman Melville"],
          },
        ],
      },
    ]);
  });

  it("removes a member, and rebuilds the circle", async () => {
    const blocked: unknown[] = [];
    let circles = [club];
    const fresh = { ...club, id: "e".repeat(64), members: 1 };
    const members = [
      {
        author: club.author,
        name: "Me",
        nodeIds: [],
        books: 1,
        blocked: false,
        me: true,
        creator: true,
      },
      {
        author: "b".repeat(64),
        name: "Bo",
        nodeIds: ["d".repeat(64)],
        books: 1,
        blocked: false,
        me: false,
        creator: false,
      },
    ];
    mockInvoke(invoke, {
      circle_list: () => circles,
      circle_search: [],
      circle_members: () => members,
      circle_block: (args: Record<string, unknown>) => {
        blocked.push([args.author, args.blocked]);
        members[1] = { ...members[1], blocked: Boolean(args.blocked) };
      },
      circle_rebuild: () => {
        circles = [fresh];
        return fresh;
      },
      circle_invite: INVITE,
      p2p_qr: "<svg/>",
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    await screen.findByRole("option", { name: "Club" });
    await userEvent.selectOptions(screen.getByLabelText("Circle"), club.id);
    await userEvent.click(screen.getByRole("button", { name: "Members" }));
    expect(await screen.findByText("Bo")).toBeInTheDocument();
    // oneself and the creator: not removed
    expect(screen.getAllByRole("button", { name: "Remove" }).length).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(
      await screen.findByRole("button", { name: "Let back" }),
    ).toBeInTheDocument();
    expect(blocked).toEqual([["b".repeat(64), true]]);
    await userEvent.click(
      screen.getByRole("button", { name: "Rebuild the circle" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Rebuild" }));
    expect(await screen.findByDisplayValue(INVITE)).toBeInTheDocument();
  });

  it("filters the search by format and language", async () => {
    const asked: unknown[] = [];
    mockInvoke(invoke, {
      circle_list: [club],
      circle_facets: { formats: ["epub", "pdf"], langs: ["en", "zh"] },
      circle_search: (args: Record<string, unknown>) => {
        asked.push(args.filters);
        return [bookOf("Moby Dick")];
      },
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    const format = await screen.findByLabelText("Format");
    expect(screen.getByRole("option", { name: "PDF" })).toBeInTheDocument();
    await userEvent.selectOptions(format, "pdf");
    await userEvent.selectOptions(screen.getByLabelText("Language"), "zh");
    await waitFor(() =>
      expect(asked.at(-1)).toEqual({
        format: "pdf",
        lang: "zh",
        newOnly: false,
      }),
    );
    await userEvent.selectOptions(format, "");
    await waitFor(() =>
      expect(asked.at(-1)).toEqual({
        format: null,
        lang: "zh",
        newOnly: false,
      }),
    );
  });

  it("hides the filters with nothing to choose, warns in a large circle", async () => {
    mockInvoke(invoke, {
      circle_list: [{ ...club, members: 501 }],
      circle_facets: { formats: ["epub"], langs: ["en"] },
      circle_search: [bookOf("Moby Dick")],
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    expect(await screen.findByText("Moby Dick")).toBeInTheDocument();
    expect(screen.queryByLabelText("Format")).toBeNull();
    expect(screen.queryByText(/more than 500 members/)).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Circle"), club.id);
    expect(
      await screen.findByText(/more than 500 members/),
    ).toBeInTheDocument();
  });

  it("checks the books of the library on the device once, not at each key", async () => {
    const checked: unknown[] = [];
    const queries: unknown[] = [];
    libBooks.moby = { file: "reading/moby.epub" };
    mockInvoke(invoke, {
      circle_list: [club],
      circle_search: (args: Record<string, unknown>) => {
        queries.push(args.query);
        return [bookOf("Moby Dick", { bookHash: "moby" })];
      },
      file_exist: (args: Record<string, unknown>) => {
        checked.push(args.filePath);
        return true;
      },
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    expect(await screen.findByText(/In your library/)).toBeInTheDocument();
    const search = screen.getByLabelText("Search the books of your circles");
    await userEvent.type(search, "mo");
    // the search of the words typed asked, and done
    await waitFor(() => expect(queries).toContain("mo"));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText(/In your library/)).toBeInTheDocument();
    expect(checked).toEqual(["/ws/reading/moby.epub"]);
    delete libBooks.moby;
  });

  it("tells no new book, not no book, with the new ones only shown", async () => {
    mockInvoke(invoke, {
      circle_list: [{ ...club, newBooks: 1 }],
      circle_facets: { formats: ["epub"], langs: ["en"] },
      circle_search: (args: Record<string, unknown>) =>
        (args.filters as { newOnly: boolean }).newOnly
          ? []
          : [bookOf("Moby Dick")],
    });
    render(<CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />);
    await screen.findByText("Moby Dick");
    await userEvent.click(screen.getByLabelText("New books only (1)"));
    expect(await screen.findByText("No new book.")).toBeInTheDocument();
    expect(screen.queryByText(/No book yet/)).toBeNull();
  });

  it("marks the books new, filters them, and looks at the circles on closing", async () => {
    const asked: unknown[] = [];
    const viewed: unknown[] = [];
    mockInvoke(invoke, {
      circle_list: [{ ...club, newBooks: 1 }],
      circle_facets: { formats: ["epub"], langs: ["en"] },
      circle_search: (args: Record<string, unknown>) => {
        const { newOnly } = args.filters as { newOnly: boolean };
        asked.push(newOnly);
        const fresh = bookOf("Billy Budd", { new: true });
        return newOnly ? [fresh] : [bookOf("Moby Dick"), fresh];
      },
      circle_viewed: (args: Record<string, unknown>) => {
        viewed.push(args.ids);
      },
    });
    const { unmount } = render(
      <CirclesDialog ws="/ws" onClose={() => {}} onAdded={() => {}} />,
    );
    expect(await screen.findByText("Moby Dick")).toBeInTheDocument();
    expect(screen.getAllByText("Newly added")).toHaveLength(1);
    expect(
      screen.getByRole("option", { name: "Club (1 new)" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("New books only (1)"));
    await waitFor(() => expect(screen.queryByText("Moby Dick")).toBeNull());
    expect(screen.getByText("Billy Budd")).toBeInTheDocument();
    expect(asked.at(-1)).toBe(true);
    // looked at while open: still new until closed
    expect(viewed).toEqual([]);
    unmount();
    expect(viewed).toEqual([[club.id]]);
  });
});
