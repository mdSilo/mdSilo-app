# Editor

#manual#

The editor is mdsmirror, a WYSIWYG Markdown editor built on ProseMirror. What you see is formatted text; what is saved is plain Markdown. Notes are saved automatically a moment after you stop typing.

## Three ways to look at a note

The buttons at the top left of a note switch the mode:

| Mode | Use it to |
|------|-----------|
| **WYSIWYG** | Write with formatting shown as you type. The default. |
| **Markdown** | Edit the source with syntax highlighting (CodeMirror). Good for fine control and pasting. |
| **MindMap** | Turn the headings and lists of the note into a read-only mind map and export it as SVG. |

Switching is lossless: it is the same file. The gear next to the modes opens **Editor Settings**: font, the font for code (also the text of the Markdown mode), a font for CJK text (for the characters the other fonts have not), size, line height and weight (set with − and +), right-to-left, spell check and the attachment folder.

## Slash commands

Type `/` on an empty line to open the command menu, then keep typing to filter. Press Enter to insert.

- Image, File (attach a local file; PDFs are shown inline), Drawing (see below)
- Date, Time, Date and time
- Big, medium and small heading
- Task list, bulleted list, ordered list
- Link, Table, Quote, Code block, Comment, Math equation, Divider, Page break
- Info, Warning and Tip notice

Many blocks also have a Markdown shortcut, so you never have to leave the keyboard: `# ` for a heading, `- ` for a list, `> ` for a quote, ` ``` ` for a code block, `---` for a divider, `:::` for a notice.

## Formatting

Select text and a **toolbar** appears above it: link, bold, highlight, italic, underline, strikethrough, inline code, **Copy** (plain text), **Dictionary** (a word or a few looked up in your dictionaries, as in the reader: see [[5 Reader|Reader]]; add it to your vocabulary) and **New issue of it** (see [[7 Issues|Issues]]). The same marks have hotkeys.

| Mark | Hotkey | Markdown |
|------|--------|----------|
| **Bold** | `Ctrl/Cmd + B` | `**bold**` |
| *Italic* | `Ctrl/Cmd + I` | `*italic*` |
| Underline | `Ctrl/Cmd + U` | `__underline__` |
| ~~Strikethrough~~ | `Ctrl/Cmd + D` | `~~text~~` |
| ==Highlight== | `Ctrl/Cmd + H` | `==highlight==` |
| `Inline code` | `Ctrl/Cmd + backtick` | `` `code` `` |
| Link | `Ctrl/Cmd + K` | `[text](url)` |
| Superscript, as in E=mc^2^ | `Alt + P` | `^sup^` |
| Subscript, as in H~2~O | `Alt + B` | `~sub~` |

Headings can be folded by clicking the arrow beside them, and a table of contents is shown under the title of a note that has headings. Tables have row and column handles for inserting, deleting, moving, sorting and aligning.

## Beyond plain Markdown

### Math and chemistry

Inline: $E = mc^2$. Display:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

Chemical equations work through `\ce`: $\ce{CO2 + C -> 2 CO}$

### Notices

:::info
An *info* notice, for context.
:::

:::warning
A *warning* notice, for things that bite.
:::

:::tip
A *tip* notice, for shortcuts.
:::

### Diagrams

A code block with the language `mermaid`, `echarts` or `abcjs` is drawn as a diagram, and you can still edit its source. Music written in `abcjs` (ABC notation) can be played, and each drawing (diagram, music, molecule) can be saved as SVG.

```mermaid
sequenceDiagram
  participant You
  participant Book
  participant File as Foo.epub.md
  You->>Book: highlight a sentence
  Book->>File: saved next to the book
  You->>File: link it from a note
```

```echarts
{
  "xAxis": { "type": "category", "data": ["Read", "Think", "Write"] },
  "yAxis": { "type": "value" },
  "series": [{ "type": "bar", "data": [5, 3, 8] }]
}
```

### Chemical structures

A code block with the language `smiles` draws a molecule for each line of [SMILES](https://en.wikipedia.org/wiki/Simplified_Molecular_Input_Line_Entry_System), or a reaction (`reactants>agents>products`). A wrong line shows its error instead.

```smiles
CC(=O)Oc1ccccc1C(=O)O
CN1C=NC2=C1C(=O)N(C(=O)N2C)C
```

### Code

```ts
// highlighted by language
export const greet = (name: string) => `Hello, ${name}`;
```

### Embeds

Paste a YouTube or Figma link on its own line and it becomes an embedded player or design. Images can be pasted, dragged in or inserted by `/image`; they are copied into the attachment folder of the workspace.

### Comments

`<!-- like this -->` is a comment: stored in the file, hidden from the page.

## Two notes side by side

The *Open beside* button (two columns, top right of a note) opens another note beside it: one written lately, any note found by its title, or a new one. Ctrl-, ⌘- or Alt-click a note in the sidebar does the same. Both can be edited; links clicked in the note beside open in it, and plugins act on the note you used last. *Swap sides* puts it on the left, the cross closes it; drag the line between the two to share the width (double-click it for half and half). The note beside stays when you open another note, or a book: write beside a book with the *Read beside* tab of the same menu (see [[5 Reader|Reader]]). A note cannot be open on both sides: opened in the main pane, it leaves the side one. Not on a phone.

## Drawing

Draw with [Excalidraw](https://excalidraw.com): shapes, arrows, free hand, text, images, sticky notes. *Draw to shape* (`Shift + X`, under the dots of the toolbar) turns what you draw by hand into a rectangle, circle, diamond, line or arrow. A drawing is a file in `drawing/` (see [[2 Workspace|Workspace]]), saved as you draw, with its picture, an SVG, beside it.

- **Make one**: *New Drawing* under the pen of the side menu (`Alt + N`), *Drawing* in the slash menu of a note (its picture goes in the note, at the cursor), or click a `.excalidraw` file in the sidebar to open it.
- **Beside a note or book**: the *Draw beside* tab of *Open beside* (a note) or of *Parallel reading* (a book) offers a new drawing or one of `drawing/`, last changed first.
- **Where it opens**: beside the note or book shown, as a note beside does (drag the line between them for the width); over the page on a phone; alone otherwise. Its bar has *Insert into the note* (the picture, at the cursor), *Open alone*, *Open in a window* (desktop) and close. *New Drawing in a Window* under the same pen opens a new one in a window of its own (desktop); Ctrl/⌘/Alt-click a drawing in the sidebar to open it beside.
- **In a note** it is a plain picture, `![Plan](../drawing/Plan.svg)`, so it shows anywhere Markdown does, on GitHub too, and is published with the note. Double-click it, or select it and press the pencil of its toolbar, to change the drawing beside the note; the picture follows once you stop drawing. In the dark theme the picture is shown inverted, as Excalidraw does.
- **Rename** a drawing by clicking its name in the bar of the canvas (Enter to rename, Escape to keep the name), **or move** it from its menu in the sidebar (the dots of either file), or drag it to another folder: its picture goes with it, and the pictures in the notes and the drawing open follow. The same when one of the two is renamed or moved outside the app. Not over another file of that name.
- **Library**: the shapes you add to Excalidraw's *Library* are kept in `.mdsilo/drawing-library.excalidrawlib`, for all the drawings of the workspace, and sync with it. A library downloaded from libraries.excalidraw.com can be added with *Open* in the Library's menu.
- **From a book**: drag a highlight or text of a book onto a drawing beside it: it becomes a text, linked back to the place in the book.
- **Links**: the link of a shape (Ctrl/⌘ + K in Excalidraw) can be a note title, `book:`, `issue:N` or a URL, opened as from a note.

## Export

The options menu (the dots at the top right of a note) exports it as **PDF** or **PNG**. The file itself is already Markdown.

Next: [[4 Linking|Linking]].
