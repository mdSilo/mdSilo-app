import { StrictMode } from "react";
import { render, screen } from "@testing-library/react";
import { useReaderChrome } from "../chrome";
import { setView, type FoliateView } from "../view";
import SearchView from "./SearchView";

/** a book whose search finds the query once, a step later */
function bookView() {
  const search = vi.fn(async function* ({ query }: { query: string }) {
    await Promise.resolve();
    yield {
      label: "Chapter 1",
      subitems: [
        {
          cfi: "epubcfi(/6/2!/4/2)",
          excerpt: { pre: "a ", match: query, post: " b" },
        },
      ],
    };
    yield "done" as const;
  });
  return {
    view: { search, clearSearch: vi.fn(), goTo: vi.fn() },
    search,
  };
}

describe("search in the book", () => {
  afterEach(() => setView(null));

  it("searches the text asked from the selection at once, mounted twice by StrictMode too", async () => {
    const { view, search } = bookView();
    setView(view as unknown as FoliateView);
    useReaderChrome.getState().requestSearch("fox");
    render(
      <StrictMode>
        <SearchView />
      </StrictMode>,
    );
    expect(screen.getByLabelText("Search in the book")).toHaveValue("fox");
    expect(await screen.findByText("Chapter 1")).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: "fox" }),
    );
  });

  it("does not search a request again when opened again after it was done", async () => {
    const { view, search } = bookView();
    setView(view as unknown as FoliateView);
    useReaderChrome.getState().requestSearch("dog");
    const first = render(<SearchView />);
    expect(await screen.findByText("Chapter 1")).toBeInTheDocument();
    first.unmount();
    const calls = search.mock.calls.length;
    render(<SearchView />);
    await Promise.resolve();
    expect(search.mock.calls.length).toBe(calls);
  });
});
