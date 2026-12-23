# mdsmirror

More than a WYSIWYG markdown editor: a React component on ProseMirror, which reads and writes Markdown. It is the editor of [mdSilo](https://github.com/mdSilo/mdSilo-app).

## Use

```tsx
import MsEditor from "mdsmirror";

<MsEditor
  value={markdown}
  dark={false}
  onChange={(text, json) => save(text)}
  onOpenLink={(href) => open(href)}
/>;
```

- `value` replaces the document when it changes to another one; `defaultValue` is only the first.
- `onChange` is called when the content changes, not on selecting or opening.
- All the props are described in `Props`, in `src/index.tsx`.

Without an editor on the page:

```ts
import { parser, serializer, renderToHtml, domToMarkdown } from "mdsmirror";

const doc = parser.parse("# Title");
serializer.serialize(doc); // "# Title"
renderToHtml("# Title");
domToMarkdown(document.body);
```

## Markdown

CommonMark, tables and task lists, and also:

| Written | Is |
|---|---|
| `[[note]]`, `[[note\|text]]` | a link to a note |
| `{{book}}` | a link to an item |
| `#tag#` | a hashtag |
| `$x$`, `$$` on lines of their own | math |
| `:::info` … `:::` | a notice; one with others in it has more colons |
| `<!-- text -->` | a comment |
| `<br>` | a line break; in a table it is written as ` \n ` |

## Develop

From this directory:

| Command | Does |
|---|---|
| `pnpm build` | compiles `src` to `dist`, which the app imports: build again after a change |
| `pnpm watch` | the same, on each change |
| `pnpm test` | runs the tests, `src/**/*.test.ts(x)` |
| `pnpm lint` | checks the types and the style |
| `pnpm storybook` | shows the stories |

- `src/nodes`, `src/marks`, `src/components/reactnodes`: each defines its schema, how it is read (`src/core/rules`) and how it is written (`toMarkdown`).
- The Markdown written for a top-level block is cached by its node. A `toMarkdown` that reads anything outside of the node must declare the third argument, `parent`: it is then not cached.
- For a change in reading or writing, add a case to `src/roundTrip.test.ts`: what is written has to be read back as the same document.

## Thanks: 

- Prosemirror: https://github.com/ProseMirror/prosemirror 
- Rich Markdown Editor: https://github.com/outline/rich-markdown-editor
- mermaidjs: https://github.com/mermaid-js/mermaid
- echartsjs: https://github.com/apache/echarts
- abcjs: https://github.com/paulrosen/abcjs
- and more from JS/TS community.
