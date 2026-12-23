import * as React from "react";
import { render } from "@testing-library/react";
import { isSafeHref } from "../../marks/Link";
import { renderToHtml } from "../../server";
import Widget from "../reactnodes/Widget";
import { embeds } from "./Embeds";
import { Frame, Spotify } from "./Frame";

// not of what is tested
const rest = {
  isSelected: false,
  isEditable: false,
  embed: embeds[0],
  attrs: { href: "", matches: [] as unknown as RegExpMatchArray },
};

const iframe = () => document.querySelector("iframe");

describe("embeds", () => {
  test("Figma, with or without www", () => {
    const figma = embeds.find(({ title }) => title === "Figma");
    const path = "figma.com/file/LKQ4FJ4bTnCSjedbRpk931/Sample";
    expect(figma?.matcher(`https://www.${path}`)).toBeTruthy();
    expect(figma?.matcher(`https://${path}`)).toBeTruthy();
    expect(figma?.matcher(`https://evil.com/${path}`)).toBeFalsy();
  });

  test("a frame gets what it is allowed, and only https", () => {
    const { unmount } = render(
      <Frame {...rest} src="https://a.b" title="t" allow="fullscreen" />
    );
    expect(iframe()?.getAttribute("allow")).toBe("fullscreen");
    unmount();
    render(<Frame {...rest} src="javascript:alert(1)" title="t" />);
    expect(iframe()?.getAttribute("src")).toBe("about:blank");
  });

  test.each(["track/1", "embed/track/1"])("Spotify: %s", (path) => {
    const href = `https://open.spotify.com/${path}`;
    render(<Spotify {...rest} attrs={{ ...rest.attrs, href }} />);
    expect(iframe()?.getAttribute("src")).toMatch(
      /^https:\/\/open\.spotify\.com\/embed\/track\/1/
    );
  });
});

describe("unsafe addresses", () => {
  // the browser drops the control characters in a scheme
  const unsafe = "java\tscript:alert(1)";

  test("isSafeHref", () => {
    expect(isSafeHref(unsafe)).toBe(false);
    expect(isSafeHref("https://a.b")).toBe(true);
    expect(isSafeHref("a note: b")).toBe(true);
  });

  test("a card does not open one", () => {
    const open = vi.fn();
    const props = { title: "t", isSelected: false, onClickAnchor: open };
    const { container, rerender } = render(<Widget {...props} href={unsafe} />);
    const click = () => (container.firstElementChild as HTMLElement).click();
    click();
    expect(open).not.toHaveBeenCalled();
    rerender(<Widget {...props} href="https://a.b" />);
    click();
    expect(open).toHaveBeenCalledWith("https://a.b");
  });

  test("a wiki link of one has no address", () => {
    expect(renderToHtml("[[javascript:alert(1)]]")).not.toMatch(
      /href="javascript/
    );
  });
});
