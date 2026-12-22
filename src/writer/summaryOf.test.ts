import { summaryOf } from "./NoteSumList";

test("the summary of a note is its first two paragraphs, as markdown", () => {
  const md = "# title\n\none **bold**\n\n- item\n\ntwo\n\nthree";
  expect(summaryOf(md)).toBe("one **bold**\n\ntwo");
  expect(summaryOf("# title")).toBe("");
});
