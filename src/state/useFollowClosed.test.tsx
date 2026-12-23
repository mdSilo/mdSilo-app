import { expect, test } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { noteClosed } from "@/workspace/noteReloads";
import { ProvideCurrentView, useCurrentViewContext } from "./useCurrentView";
import useFollowClosed from "./useFollowClosed";

test("the view of a note is left once this note is closed", () => {
  const { result } = renderHook(
    () => {
      const view = useCurrentViewContext();
      useFollowClosed(view.state, view.dispatch);
      return view;
    },
    { wrapper: ProvideCurrentView },
  );
  const { dispatch } = result.current;
  act(() => dispatch({ view: "md", params: { noteId: "/a.md" } }));
  act(() => noteClosed("/b.md"));
  expect(result.current.state.view).toBe("md");
  act(() => noteClosed("/a.md"));
  expect(result.current.state.view).toBe("default");
  // another view stays
  act(() => dispatch({ view: "feed" }));
  act(() => noteClosed("/a.md"));
  expect(result.current.state.view).toBe("feed");
});
