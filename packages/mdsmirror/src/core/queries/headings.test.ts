import { parser } from "../../server";
import { getHashtags } from "./getHashtags";
import { getHeadings } from "./getHeadings";

describe("getHeadings", () => {
  test("a heading in a quote is not listed, but has its id", () => {
    const nested = getHeadings(parser.parse("# a\n\n> # a\n\n# a"));
    const flat = getHeadings(parser.parse("# a\n\n# a\n\n# a"));
    expect(nested.map(({ title }) => title)).toEqual(["a", "a"]);
    // the third one: as the anchor in the page
    expect(nested.map(({ id }) => id)).toEqual([flat[0].id, flat[2].id]);
  });
});

describe("getHashtags", () => {
  test("those in lists, quotes and tables too", () => {
    const md = "#a#\n\n- #b#\n\n> #c#\n\n| #d# |\n|---|\n| #e# |";
    const tags = getHashtags(parser.parse(md));
    expect(tags.map(({ title }) => title)).toEqual(["a", "b", "c", "d", "e"]);
    expect(new Set(tags.map(({ id }) => id)).size).toBe(5);
  });
});
