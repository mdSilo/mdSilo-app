import { DOMParser, Schema } from "prosemirror-model";
import type { PluginSimple } from "./types";
import ExtensionManager from "./core/ExtensionManager";
import render from "./components/renderToHtml";
import mathRule from "./core/rules/math";
import mathTexRule from "./core/rules/math_katex";

export { markCode } from "./lib/codeLanguage";
export { markMath } from "./math/math-from-html";

// nodes
import Doc from "./nodes/Doc";
import Text from "./nodes/Text";
import Blockquote from "./nodes/Blockquote";
import BulletList from "./nodes/BulletList";
import CodeBlock from "./nodes/CodeBlock";
import CodeFence from "./nodes/CodeFence";
import CheckboxList from "./nodes/CheckboxList";
import CheckboxItem from "./nodes/CheckboxItem";
import HardBreak from "./nodes/HardBreak";
import Heading from "./nodes/Heading";
import HorizontalRule from "./nodes/HorizontalRule";
import ListItem from "./nodes/ListItem";
import MathInline from "./nodes/Math";
import MathDisplay from "./nodes/MathDisplay";
import OrderedList from "./nodes/OrderedList";
import Paragraph from "./nodes/Paragraph";
import Table from "./nodes/Table";
import TableCell from "./nodes/TableCell";
import TableHeadCell from "./nodes/TableHeadCell";
import TableRow from "./nodes/TableRow";

// marks
import Bold from "./marks/Bold";
import Code from "./marks/Code";
import Highlight from "./marks/Highlight";
import Italic from "./marks/Italic";
import Sub from "./marks/Sub";
import Sup from "./marks/Sup";
import Link from "./marks/Link";
import WikiLink from "./marks/WikiLink";
import Hashtag from "./marks/Hashtag";
import Strikethrough from "./marks/Strikethrough";
import TemplatePlaceholder from "./marks/Placeholder";
import Underline from "./marks/Underline";
import Escape from "./marks/Escape";
import Comment from "./nodes/Comment";
import CommentInline from "./marks/CommentInline";

// react nodes
import Embed from "./components/reactnodes/Embed";
import Image from "./components/reactnodes/Image";
import Notice from "./components/reactnodes/Notice";
import Itemcard from "./components/reactnodes/Itemcard";

const all = [
  new Doc(),
  new Text(),
  new HardBreak(),
  new Paragraph(),
  new Blockquote(),
  new BulletList(),
  new CodeBlock(),
  new CodeFence(),
  new Comment(),
  new CheckboxList(),
  new CheckboxItem(),
  new ListItem(),
  new Heading(),
  new HorizontalRule(),
  new Table(),
  new TableCell(),
  new TableHeadCell(),
  new TableRow(),
  new Bold(),
  new Code(),
  new CommentInline(),
  new Highlight(),
  new Italic(),
  new Sub(),
  new Sup(),
  new Link(),
  new WikiLink(), // FIXME: why wikilink's type parsed as link?
  new Hashtag(),
  new Strikethrough(),
  new TemplatePlaceholder(),
  new Underline(),
  // the last mark: its backslash goes right before the escaped char
  new Escape(),
  new OrderedList(),
  new Embed(),
  new Notice(),
  new Image(),
  new Itemcard(),
];
const extensions = new ExtensionManager(all);

export const schema = new Schema({
  nodes: extensions.nodes,
  marks: extensions.marks,
});

export const parser = extensions.parser({
  schema,
  plugins: extensions.rulePlugins,
});

export const serializer = extensions.serializer();

// with math, which the parser above leaves as text
const pages = new ExtensionManager([
  ...all,
  new MathInline(),
  new MathDisplay(),
]);
const pageParser = DOMParser.fromSchema(
  new Schema({ nodes: pages.nodes, marks: pages.marks })
);
const pageSerializer = pages.serializer();

/** Markdown of a DOM node (e.g. a parsed HTML body), as the editor writes it. */
export function domToMarkdown(node: Node): string {
  return pageSerializer.serialize(pageParser.parse(node));
}

/** HTML of markdown, as the editor reads it; `plugins` run after its rules. */
export const renderToHtml = (
  markdown: string,
  plugins: PluginSimple[] = []
): string => render(markdown, [...extensions.rulePlugins, ...plugins]);

/**
 * The rules of math, for `renderToHtml`: `$...$`, `$$...$$`, `\(...\)`,
 * `\begin{env}`; tokens `math_inline`, `math_display` and `math`, their
 * renderers to set.
 */
export const mathRules: PluginSimple[] = [mathRule, mathTexRule];
