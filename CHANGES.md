# Changelog 

## app-v0.8.6

Unreleased

## app-v0.8.5

2026-12-31

- Android: A first version of the app, see Development in the README. Any folder or file of the device is opened in place, once the access to files is given; notes and books are in Documents/mdSilo and stay when the app is uninstalled. Reads aloud with the voices of the device, offline. Updates itself from the GitHub releases
- Reader: On a touch screen, swipe to turn the pages of a PDF, and pinch to zoom it
- Fix: The toolbar of the text selected in a book did not show on a touch screen
- Fix: Reading a PDF aloud stopped at the end of the page, or did not start from the text selected, and closing the book while reading showed an error
- Performance: Faster typing in long notes: in one of 1800 blocks, a key press takes a third of the time
- Performance: No more freeze on pasting a long text
- Performance: A big library opens faster, is sorted and searched faster, and the books added to it are read and indexed much faster; only the covers shown are in memory
- Performance: PDFs added to the library are read faster; a big library opens faster in the web version
- Fix: The books added were found by their file names in the search, not their titles
- Fix: A library of thousands of books sometimes never showed
- Editor: Formulas pasted or clipped from web pages (KaTeX, Wikipedia, arXiv) are kept as math; copied as plain text, they keep their `$`
- Editor: Code pasted or clipped from web pages keeps its language, and inline code stays inline
- Editor: Diagrams are drawn by Mermaid 13: they look different, and `look: handDrawn` has no effect any more
- Editor: No space in a superscript, so `x^2 + y^2` stays text; one written as `^a b^` before now shows as text, write it as `^a\ b^`
- Editor: A line break outside of a table is saved as `<br>`, it was shown as `\n` when the note was opened again. Those saved before still show as `\n`, replace them by hand
- Editor: Fewer backslashes: `-5`, `#tag` or `:smile:` at the start of a line is saved as typed, so an old note may change a little when saved
- Editor: Paste an image, or drop image files into a note: saved in `assets/`
- Fix: Open File showed an empty sidebar, without the files opened
- Reader: PDFs need Safari 16.4 or later on macOS and iOS (macOS 11 and 12: update Safari)
- Fix: Text which looks like Markdown stays a text when the note is opened again in more cases: `$` next to code, links or bold text, `#`, `-` or `===` on a new line after a marked text, `<!--` and `$$` closed in another paragraph
- Fix: Changing the type of a list at its second item or after put the item into the one before; a plain item in a list of tasks can be lifted out
- Fix: Music (ABC) played on after its block was changed or the note closed
- Fix: Sync on exit could be cut off by the window closing
- Fix: Opening again the file or folder of the note open showed an empty editor, where nothing typed was saved. The note is shown again; opening another folder leaves it
- Fix: Files dropped where they can't be used are no longer opened by the browser in a new tab (web version)
- Editor: A click in the empty space below the text puts the cursor at its end
- Fix: Marks were lost on saving when two marked words with a space between them are in another mark, as `**a *b* ==c==**`
- Fix: What is typed after inserting a formula by `/` goes into the formula
- Fix: No ` 0` added to the text of a link to a file on its own line
- Fix: The handles of the rows of a table are at its side in right-to-left notes
- Fix: Tasks pasted from web pages, as GitHub, keep their boxes
- Fix: The language of a code block written by its short name, as `js`, is shown, not "None"
- Fix: A list of both plain items and tasks was not shown, and lost on saving; so were tasks in a numbered list
- Fix: Enter after a done task makes a new task not done
- Fix: The type of a callout, `> [!note]`, is no longer saved as `> \[!note\]`
- Fix: Text dragged within a note is moved, it was copied on Linux
- Fix: The box of a task right above a table can be clicked
- Fix: No buttons of diagrams and code in the exported PDF and image
- Fix: The bar of a quote is at the right in right-to-left notes
- Fix: A note open and changed by another program (a sync drive, git, another editor) is shown again; if it has unsaved edits, you choose which version to keep, it was overwritten before
- Fix: A link with an alias in a table, `[[Note|alias]]`, no longer splits its cell and loses the last one of the row
- Fix: Text pasted without formatting goes into the line at the cursor, not into a new paragraph
- Fix: Typing after a divider at the end of a note no longer replaces it
- Fix: A formula block at the start of a note opens on the first click; Home and End stay in an inline formula
- Fix: No more empty paragraphs between the blocks of a pasted Markdown text
- Fix: The language list of a diagram no longer covers its Diagram button
- Fix: Lines of a bold, italic or other marked text were lost on saving, after a line ending with a space
- Fix: `$$` not closed, or an empty formula, no longer takes the rest of the note as math; a formula not closed shows as text, add the `$$` to get it back
- Fix: Text typed as it is, like `==a==`, `^b^`, `{{a}}`, `$a$`, `<br>`, `&amp;` or `1)`, no longer turns into formatting when the note is opened again; nor a link after a `!` into an image
- Fix: Line breaks and paragraphs in table cells, titles of links and images, nested notices, and rules and notices in quotes are the same after saving
- Fix: Opening a note ending with a code block no longer changes the file; redo works in it
- Fix: Typing after prices like `$5, HK$6` no longer eats the text; no smart quotes, arrows or math in inline code
- Fix: Pasting: an image alone from a web page was lost, text with a line break into a heading failed, fenced code was altered, and a link did not replace the selection in a code block
- Fix: Tables sort numbers and dates right, with empty cells last; a row inserted above another goes to the right place
- Fix: Enter to confirm a word of an input method (Chinese, Japanese...) no longer picks a command of the menu or closes the link editor
- Fix: Highlighting and diagrams no longer vanish when a note is loaded again; attachments, cards and embeds follow the theme and read-only
- Fix: PDF: the text layer was wider than the text in some files, so selections and highlights were off, mostly on Linux
- Security: PDF.js 6.5: a malicious PDF could run scripts. macOS 11+ and iOS 16 are still supported
- Security: Wiki links, attachments and cards with an unsafe address no longer open

## app-v0.8.4

2026-12-20

- Feat: P2P sharing
- Change(web): no CORS proxy of its own any more (the built-in one of the dev server, the build-time default, the public fallback and the Cloudflare Worker are gone); set one yourself in Settings > CORS Proxy if needed

## app-v0.8.3

2026-12-08

- Security: secrets kept apart, the asset protocol limited to media of the workspaces opened, links and attachments opened only when safe, books, diagrams, mind maps and published sites cleaned of scripts, the CORS proxy and feeds kept off private addresses, trusted plugins asked for again when they change 
- Security(web): send AI keys only through the user's own CORS proxy
- Fix: MOBI/AZW books that are broken or too big no longer hang or fill memory
- Fix: the translations of a book, the settings and Obsidian plugins no longer lose what was written last
- Fix: an issue closed or reopened moves on all its boards; folding a heading no longer marks a note changed; a drawing renamed keeps its window
- Fix: the word lens, the search of a book, the plugins' marks and the reader's popups in a zoomed page 
- Fix: back to the note beside once its drawing closes

## app-v0.8.2

2026-11-21

- Feat: Drawing with Excalidraw, insert into note  
- Feat: Parallel reading, writing and drawing  
- Fix: math drawn with the CSS of KaTeX 0.19; diagrams drawn again when the theme changes

## app-v0.8.1

2026-11-18

- Performance: Big books open without being read into memory whole: the reader reads the parts it asks for, on the desktop and on the web; PDF, MOBI, AZW and AZW3 too
- Performance: Importing MOBI, AZW and AZW3 books reads only what their metadata, cover and text need, not their images; a book dropped in on the web is written as it is, not read into memory first
- Performance: Feed books get smaller photos (at most 1600 px wide and 2.56 megapixels), in Rust on the desktop and in the browser on the web; a feed book made before gets them when it is updated. A 198 MB book became 63 MB, and an article of big photos opens about twice as fast
- Performance: Videos and audio in a book no longer play by themselves or load before you press play: an article of a feed book with eight looping videos from the web took 14 s of CPU to show in the desktop app, now 2 s
- Editor: Subscript, as in H~2~O, written `~sub~` (was `&sub&`, which broke text like AT&T and `&amp;`), now on in notes; `Alt + B` toggles it
- Editor: A `~` in text is saved as typed, e.g. `~/notes`, not `\~/notes`, unless it could be read as subscript or strikethrough
- Fix: Typing right after subscript, superscript, strikethrough, highlight, a hashtag or a placeholder no longer goes into it; bold, italic and underline still carry on, as in word processors
- Fix: Pressing play on a video in a book jumped to the start of the chapter, on a page with nothing but the video
- i18n: support Espanol, Simplified Chinese, Traditional Chinese.
- Desktop: The app updates itself from the GitHub releases: on startup it offers a new version, installed with a click and a restart; Settings → Check for Updates on Startup, About → Check for Updates

## app-v0.8.0 

2026-11-08

- Feat: OPDS catalogs in Feeds, browse, search and download books
- Feat: Customize fonts and theme  
- Feat: Custom plugins
- Feat: Drag and drop to move files and folders in the explorer tree  
- Feat: Support JSON feed and make/update book from feed  
- Feat: support MDict files (.mdx/.mdd) and customize web resource on Dictionary  
- Feat: Word lens shows a short meaning under the words of your vocabulary  
- Feat: Ask before syncing files over 50 MB (books, dictionary files)
- Feat: Look up the text selected in a note in the dictionaries, from the editor toolbar
- Feat: A dictionary site added can have an API key (`%KEY%` in its url): looked up in the app when it answers as Merriam-Webster's APIs do
- Improve: The numbers in the settings are set by − and + buttons
- Performance: Index book(epub/mobi/azw/azw3/fb) in Rust end  
- Performance: Faster Library and lists, using react-virtuoso+OverlayScrollbars
- Fix: Cannot import or open EPUB books on iOS 16 Safari (polyfill `Object.groupBy`)
- Fix: On older Safari (iOS 16/17): mermaid links, PDF page colors in themes, faster scanned PDFs; a note on JPEG XL comic pages a browser cannot show; macOS 11+ required 
- Fix: keep settings, reading progress and issues across relaunch PWA  
- Improve: Wikipedia is one of the dictionaries, no longer a button of its own; Free Dictionary removed (it failed to load)
- Support Speed reading mode and share quote via plugins. 

## app-v0.7.0 

2026-10-30

- Feat: ebook reader
- Feat: Git sync
- Feat: Publish as a static site
- Improve Linking and Graph

## app-v0.6.2 

2026-10-27

- Fix bugs and improve performance.   
- Upgrade dependencies and toolchain to latest version.  

## app-v0.6.1 

2026-10-23

- Feat: support comments `<!-- ... -->` in Markdown 
- Feat: move table rows and columns (close #780)
- Fix tray icon missing
- Fix Link Editor bug on creating link
- Fix bug on inserting local image and displaying images with paths relative to the note 

## app-v0.6.0 

2026-10-07

- Sidebar workspace explorer: expand folders in place as a multi-level tree (close #751).
- Sidebar: resize by dragging its edge; tree scrolls horizontally for deep folders.
- Faster folder listing in sidebar explorer, rust end and frontend.
- Feed reader: resizable channel and article columns, channel list scrolls horizontally.
- Upgrade zustand 5, immer 11: faster store updates
- Notes kept in an immutable bucketed NoteMap: editing a note no longer copies all notes.
- Fix wiki links with `_`/`*` in title (e.g. `[[_draft_]]`): parsed as links, no longer broken on save.
- Backlinks: faster computing (parse cached per note), mentions exclude link text, plain text context.
- Fix inserting local image: enable Tauri 2 asset protocol, resolve local image paths, insert at the current cursor.
- Fix raw mode (Markdown source): upgrade CodeMirror packages to latest, one copy of each; editor lifecycle safe in StrictMode.
- Fix app hanging in loading after reload / dev tools: dir watcher no longer blocks a backend thread, one watcher and listener at a time.
- Fix creating link from the selection toolbar: the link editor shows again; toolbar commands act on the editor's own schema and view.
- CSP allows Tauri 2 IPC (`ipc:`, `http://ipc.localhost`): no more fallback to the slower postMessage IPC.
- Tooltip built on tippy.js directly: `@tippyjs/react` read `element.ref`, removed in React 19.
- Rename/delete note: update links with alias, escapes, several per line; skip code; wait for notes loaded. 
- SideMenu Orientation setting with Auto, Vertical, and Horizontal options.
- Add frontend test with more coverage.
- Personal issue tracker.


## app-v0.5.10 

2026-09-20

Upgrade React to version 19 and Tauri to version 2.

## app-v0.5.9 

2024-03-06

- Organize notes using Kanban

## app-v0.5.8 

2024-02-22

bug fixes and small improvements.

## app-v0.5.7 

2023-09-08

To focus on the core features of note-taking and improve the performance continuously. 
We clean up some features, such as web wrap, split view, etc. In the future, such features can be added as plugins.

### Features

- Add Setting button on sidemenu;
- Set font family, size, weight and line height for editor;    

### Bug Fixes and breaking change 

Now will not replace the blank space with `_` on title as link due to the side effect. but this is a breaking change which breaks the backlinks and graph view (stopgaps:  change `[wikilink title](wikilink_title)` to `[wikilink title](wikilink%20title)`  or change to `[[wikilink title]]` or `[[wikilink title | my alt text]]` manually, sorry for the inconvenience). 


## app-v0.5.6 

2023-05-12

### Features 

- [X] Sort playlist
- [X] System tray 
- [X] Setting: if open previous folder on startup 

### Improvement

- [X] walk dir multi-threadedly 
- [X] Improve performance on open/switch/edit large file


## app-v0.5.5 

2023-03-05

### Features 

- [X] Kanban board 
- [X] Wrap web app and inject your JS script 
- [X] Export as PDF or Image(png)

### Bug Fixes 

- [X] Close #404 : backslash issue

and a few tiny fixes.

## app-v0.5.4 

2023-02-14

### Features 

- [X] Support Atom feed


## app-v0.5.3 

2023-01-31

Fix bugs

## app-v0.5.2 

2022-12-31

Fix bugs

## app-v0.5.1 

2022-11-30 

Fixed a bug: failed to create db file on launch

## app-v0.5.0 

2022-11-14 

### Features 

#### Input end 
- [X] RSS reader  
- [X] Podcast client 

## app-v0.4.9 

2022-10-22 

### Bug Fixes 

- [X] Close #279 : cannot insert or override content on insert local image/file
- [X] Close #283 : converts the lines above or below into block. 

### Improvements 

- [X] Can attach file: zip, docx, xlsx, pptx, ... 

## app-v0.4.8 

2022-10-15 

### Features 

- [X] Support Chemical equation  
- [X] Live preview math block   
- [X] Hashtag view 
- [X] DateTime slash commands: `/date`, `/time`, `/now`       

### Bug Fixes 

- [X] Search hashtag 
- [X] Journals page: empty daily notes  

### Improvements 

- [X] Clear log 


## [app-v0.4.7] - 2022-10-07 

### Features 

- [X] Diagram: mermaid, echarts, abc music notation.     

### Bug Fixes 

- [X] Rename doc after editing
- [X] Compute backlinks(`[[]]`)

### Improvements 

- [X] Default file name for `saveDialog()`. 
- [X] Include Hahtag in graph view.   
- [X] Add `data:` to csp. 
- [X] Relative local image path 
- [X] Show non-markdown file and open with default application 

## [app-v0.4.6] - 2022-09-28 

### Features 

- Mindmap: visualize Markdown(headings and list items) as mindmap.
- Folder Management: create subfolder/rename/delete 
- Split view: raw markdown and WYSIWYG on the same page 

### Bug Fixes 

### Improvements 

- Listen remove event in directory 
- Copy log for debug 

## [app-v0.4.5] - 2022-09-19

- Create new folder on move note  
- Move loading directory job to backend(Rust)  
- Fixed some bugs  


## [app-v0.4.4] - 2022-09-05 

### Added 
- Recent history  
- Insert local image and attach local file(PDF) 
- Embed Airtable, Codepen, YouTube, and more  

## [app-v0.4.3] - 2022-08-26 

### Added 
- Task view 

### Removed
- remove `~sub~` support (conflict with `~~strikethrough~~`)

### Fixed 
- Loss content on rename; 
- Bug on Chronicle view;   
- Bug on message modal(removed);  
- Rendering error if any heading folded;  

## [app-v0.4.2] - 2022-08-22 

### Added  
- Subscript text (`~sub~`) and superscript text (`^sup^`) support  
- Ignore hidden files and folders


## [app-v0.4.1] - 2022-06-22 

### Added  
- Table of Contents: generate TOC automatically    
- WikiLink(`[[note]]`)    

### Fixed  
- Fix bug on create new note via `new or find`
- Fix bug on unique title (case insensitive) 

## [app-v0.4.0] - 2022-06-16

update deps to stable version 

## [app-v0.4.0-beta.3] - 2022-06-15 

- Backlinks 
- Fix style and some bugs 

## [app-v0.4.0-beta.2] - 2022-06-13 

### Changes

- Using CodeMirror in Raw Markdown Mode; 
- Fix Graph view: no folder node now; 
- Fix style and other bugs


## [app-v0.4.0-beta.1] - 2022-06-03 

### Changes

- Migrate Slate to Prosemirror (⚠️Breaking changes⚠️ and more features are still WIP)
- Editor Support: Markdown, Table, Code block highlight, Math Block...,  
- Switch between WYSIWYG mode and Raw Markdown mode, 

## [app-v0.3.0] - 2022-03-24

### Added  
- Daily Activity Graph  
- Message Modal  

### Fixed  
- Deserialize HashTag on open md file  

## [app-v0.2.1] - 2022-03-17  

### Fixed  
- Daily note folder   
- Settings toggle  
- Save relative file/asset path in JSON  
- Handle rename change by external editor  

## [app-v0.2.0] - 2022-03-10

### Added  
- Splashscreen on loading  
- Sync changes by external editor  
- Search button on HoveringToolBar  
- Insert Local Image  

### Fixed  
- Normalize paths for Window, Linux, macOS  
- Sync changes in store to JSON(persist)  

## [app-v0.1.0] - 2022-03-03

initial release

### Features Implemented

- WYSIWYG Editor, Markdown support  
- Slash command, hotkeys and Hovering Toolbar.   
- Graph view 
- Task view  
- Chronicle view 
- BackLink   
- Block Reference  
- HashTag 
- Full-text search 
- Available for Linux, Windows, macOS (no Code Signing currently) 
