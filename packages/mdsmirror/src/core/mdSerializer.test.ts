import { Fragment, Node, Slice } from "prosemirror-model";
import { parser, schema, serializer as shared } from "../server";
import { MarkdownSerializer } from "./mdSerializer";

const BLOCKS = [
  "- a\n- b",
  "1. a\n2. b",
  "- [ ] task",
  "> quote\n>\n> - in",
  "| a | b |\n|----|----|\n| 1 | 2 |",
  "# title",
  "+ not a list",
  "```js\ncode\n```",
  "$$\nx\n$$",
  "---",
];

const doc = (nodes: Node[]) => schema.nodes.doc.create(null, nodes);
// with nothing kept yet
const fresh = () => new MarkdownSerializer(shared["nodes"], shared["marks"]);

describe("MarkdownSerializer", () => {
  test("writes the blocks kept as those written anew, whatever is before them", () => {
    const blocks = BLOCKS.map((md) => parser.parse(md)?.firstChild as Node);
    blocks.push(schema.nodes.paragraph.create());
    const serializer = fresh();
    // the same nodes in other places
    for (const a of blocks) {
      for (const b of blocks) {
        for (const nodes of [[a], [a, b], [b, a, b], [b, b, a]]) {
          expect(serializer.serialize(doc(nodes))).toBe(
            fresh().serialize(doc(nodes))
          );
        }
      }
    }
  });

  test("writes only the blocks changed again", () => {
    const serializer = fresh();
    const paragraph = vi.spyOn(serializer["nodes"], "paragraph");
    const before = parser.parse("one\n\ntwo\n\nthree") as Node;
    expect(serializer.serialize(before)).toBe("one\n\ntwo\n\nthree");
    expect(paragraph).toHaveBeenCalledTimes(3);

    const changed = before.replace(
      1,
      4,
      new Slice(Fragment.from(schema.text("1")), 0, 0)
    );
    expect(serializer.serialize(changed)).toBe("1\n\ntwo\n\nthree");
    expect(paragraph).toHaveBeenCalledTimes(4);
  });
});
