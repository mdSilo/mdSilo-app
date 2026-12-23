import { EditorState } from "prosemirror-state";
import { parser } from "../../server";
import Anchor from "../../plugins/Anchor";
import { getHeadings } from "./getHeadings";
import { getHashtags } from "./getHashtags";

const anchorIds = (md: string, name: string, isNode: boolean) => {
  const plugin = Anchor(name, "anchor", isNode);
  const state = EditorState.create({
    doc: parser.parse(md),
    plugins: [plugin],
  });
  const ids = plugin
    .getState(state)
    .find()
    .map((d) => d.spec.key);
  return { doc: state.doc, ids };
};

test("the headings listed have the ids of their anchors", () => {
  const md = "# A & B\n\n## A & B\n\n# Q&A's <x>\n\n## 中文 标题";
  const { doc, ids } = anchorIds(md, "heading", true);
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
  expect(getHeadings(doc).map((h) => h.id)).toEqual(ids);
});

test("the hashtags listed have the ids of their anchors", () => {
  const { doc, ids } = anchorIds("#a# and #b#\n\n#a#", "hashtag", false);
  expect(ids).toHaveLength(3);
  expect(getHashtags(doc).map((h) => h.id)).toEqual(ids);
});
