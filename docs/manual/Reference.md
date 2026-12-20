# Reference

#manual#

## Keyboard shortcuts

`Mod` is `Ctrl` on Windows and Linux, `⌘` on macOS.

### App

| Shortcut | Action |
|----------|--------|
| `Mod + N` | Find or create a note |
| `Mod + S` | Flush and save pending changes |
| `Mod + J` | Show or hide the AI chat pane |
| `Alt + N` | New drawing, beside the note or book shown |
| `Alt + X` | Show or hide the sidebar |
| `Mod + Shift + D` | Sidebar: Silo (file tree) |
| `Mod + Shift + F` | Sidebar: Search |
| `Mod + Shift + H` | Sidebar: Hashtags |
| `Mod + Shift + P` | Sidebar: Playlist |
| `Mod + Shift + R` | View: Feeds |
| `Mod + Shift + L` | View: Library |
| `Mod + Shift + B` | View: the book last read |
| `Mod + Shift + I` | View: Issues |
| `Mod + Shift + T` | View: Tasks |
| `Mod + Shift + K` | View: Projects |
| `Mod + Shift + C` | View: Chronicle |
| `Mod + Shift + G` | View: Graph |

### Editor

| Shortcut | Action |
|----------|--------|
| `Mod + B` / `I` / `U` | Bold / italic / underline |
| `Mod + D` | Strikethrough |
| `Mod + H` | Highlight |
| ``Mod + ` `` | Inline code |
| `Mod + K` | Link |
| `Mod + Space` | Inline math |
| `Alt + P` / `Alt + B` | Superscript / subscript |
| `/` | Slash command menu (including `/table`) |
| `[[` | Link a note or an issue |
| `{{` | Link a book or a highlight |
| `#tag#` | Hashtag |
| `Ctrl + 1` / `2` / `3` | Headings |
| `Ctrl + 7` / `8` / `9` | Task, bullet, ordered list |

## Search

The **Search** tab of the sidebar searches the full text of the workspace: notes, the annotations of your books and the text of your books (in the desktop app, the books of the library without being opened; on the web, the books you have opened; not PDF and comics). Results show where the words are. The index is built in the background and updated as you edit; Chinese and other languages written without spaces are split into words.

## Settings

The gear at the bottom of the side menu opens the global settings:

- **Language** of the interface: English, Español, 简体中文 or 繁體中文, or follow the system.
- **Theme**: mdSilo light and dark, or follow the system, plus eight built-in themes and the themes you make. The theme editor sets each color and the color of its content (it warns when the content is hard to read on its color, below 4.5:1), the radius of boxes, fields and selectors and the border width; it imports and copies daisyUI theme CSS.
- **Dictionaries**: the dictionaries words are looked up in, their order, sites and dictionary files you add (see [[5 Reader|Reader]]).
- **Fonts**: import font files or add an installed font by name; they show in the editor and reader font lists. In the app (not the web version) the fonts installed on the device are listed there too (*System*).
- **Sync with workspace** (themes, fonts, plugins): kept in the workspace and synced, or on this device only (see [[9 Sync and Publish|Sync and Publish]]).
- **Side menu orientation**: auto, vertical or horizontal. Auto: on the side, but on a phone the side menu is folded into the logo at the start of the bar of each page; tap it for the views, the File Menu, sync and settings.
- **Open on startup**: the last folder, a fixed folder, or none; and the **view on startup**, e.g. the Library or the last book read in that folder.
- **Check for Updates on Startup** (desktop): see *The desktop app* below.
- **AI (Alpha, opt-in)**: configure local models (Ollama, LM Studio…) or cloud providers with your own key, web search services, custom prompts, semantic search, and excluded folders. Keys stay on this device only (desktop: `<app data>/secrets/ai-config.json`).
- **CORS Proxy** / **Storage** (web): set your own CORS proxy for feeds and AI (mdSilo provides none), inspect browser storage usage, persist data, or back up / clear data.
- **Plugins**: *Manage Plugins*, see *Plugins* below.
- **Sharing (Alpha, desktop)**: sharing books with other devices, see [[10 Sharing Books|Sharing Books]].

Settings of one area are kept where you use them: the editor's in the gear of a note (font, size, line height, weight, spell check, attachment folder), the reader's in *Font and layout* of the top bar, the feed digest in *Manage Channels and Settings*.

## The web version

The web version at the same address as this manual is the same app. Differences:

- Your workspace is **stored in your browser** (IndexedDB). Nothing is sent to any server.
- Use **Open Folder** to import a folder from your device, and the options of a note to export it; files are downloaded by your browser.
- Many feeds need a CORS proxy, which you set yourself (mdSilo provides none), see [[6 Feeds|Feeds]].
- No native file watching, no git sync and no publishing; the desktop app is the choice for big libraries.
- **Install it as an app**, on a phone too: the logo menu > **Install App** (Chrome, Edge, Android), or in Safari on iPhone and iPad: Share > **Add to Home Screen**. It then opens in a window of its own and works offline; feeds and catalogs still need the network. On a phone the side menu is a dropdown of the logo, at the start of the bar of each page, and Feed shows one pane at a time. When a new version is out, a prompt offers to reload into it.

:::warning
**Back up.** Clearing the site data of your browser deletes your notes. Use the **File Menu** (the folder icon at the bottom of the side menu) > **Backup** to download everything as a zip, and **File Menu > Restore Backup** to put a zip back: the files at the same paths are replaced, the others are kept. After 14 days of changes without a backup, the app reminds you.

**Settings > Storage** shows how much space your workspace takes and whether the browser keeps it when it is short of space. If not, **Keep My Data** asks the browser to; installing the app helps too, and on iPhone and iPad it is what stops Safari from clearing the data of a site not visited for 7 days. There you can also back up, back up to a folder of your computer (Chrome, Edge), restore, and **Clear All Data**. When the storage is full, a change can not be saved: the message says how much is used.
:::

:::info
**Remove the demo.** The manual, the sample book and the sample issues that the web version starts with can be removed in one click: **File Menu** (the folder icon at the bottom of the side menu) > **Remove demo**. What you made yourself (notes, issues, books) is kept.
:::

## The desktop app

Available for Windows, macOS and Linux. Your workspace is a real folder: sync it with the built-in git sync (see [[9 Sync and Publish|Sync and Publish]]), or with Dropbox, Syncthing; edit the files with another editor and the changes appear in mdSilo.

**Updates.** On startup the app asks GitHub for a newer release and offers to install it and restart; turn this off with *Check for Updates on Startup* in Settings, and check at any time with *About → Check for Updates*. The download is signed, and the app checks the signature before installing. To install the app, or update it from a terminal, see the README of the repository.

## Plugins

Plugins add to mdSilo: a viewer for a type of file (open a `.csv` as a table), a view of the whole workspace in the Plugins menu of the side menu, actions on the text selected in the reader and the editor, commands, modes of a note beside WYSIWYG, Markdown and MindMap, panels of the reader, and code blocks they draw (in the editor and in the published site).

- **Install** from *Settings → Manage Plugins* (or the Plugins button of the side menu): *Install Folder* or *Install .zip*. Then enable it and choose what it may do: read or write the file it opens, read or write notes or drawings, read books and issues, read the book open, call the configured AI provider (`ai`), or use the network. You can grant less than it asks.
- **Sandboxed** by default: a plugin runs in a frame of its own and can only do what you allowed. A *trusted* plugin runs inside the app, for deeper changes, and asks you to confirm.
- **Update** reinstalls a plugin from where it came from; **Develop** watches a folder and reloads the plugin when its files change.
- A plugin is kept on this device, or, with *Sync with workspace*, in the workspace; a plugin that comes in by a sync is never enabled by it.
- A partial compatibility layer lets some Obsidian plugins run.

Samples to try, and how to write one, are in `examples/plugins` of the repository.

## Plain files, for good

| What | Where | Format |
|------|-------|--------|
| Notes | `writing/**/*.md` | Markdown |
| Drawings | `drawing/*.excalidraw`, `drawing/*.svg` | Excalidraw JSON, SVG |
| AI chats & reviews | `chats/*.md` | Markdown |
| Book annotations | `reading/Foo.epub.md` | Markdown with comments |
| Clipped articles | `reading/clips/*.md` | Markdown |
| Podcast transcripts | `reading/transcripts/*.md` | Markdown |
| Library | `.mdsilo/books.json` | JSON |
| Reading progress | `.mdsilo/books/<id>.json` | JSON |
| Issues, labels, projects | `.mdsilo/` | JSON |
| Feeds | `.mdsilo/feeds.json` | JSON |
| What to publish | `.mdsilo/publish.json` | JSON |
| Vocabulary | `.mdsilo/vocabulary.json` | JSON |
| Dictionaries imported | `.mdsilo/dictionaries.json`, the files in `.mdsilo/dictionaries/<id>/` | JSON, MDict |

## Help

- Questions, feedback and ideas: [Discord](https://discord.gg/EXYSEHRTFt) or [Bluesky](https://bsky.app/profile/mdsilo.com).
- Bugs and features: the GitHub repository, where the app is open source.

Back to the [[0 Start Here|start page]].
