import { Schema } from "prosemirror-model";

/** The items of the lists: a list may have both, `- a` and `- [ ] b` */
export default function itemTypes(schema: Schema) {
  return [schema.nodes.list_item, schema.nodes.checkbox_item];
}
