# Contributing to mdSilo

Thank you for considering contributing to mdSilo! We welcome your contributions to help make this note app even better.

Before you start contributing, please take a moment to read and understand this document to ensure a smooth collaboration process.

## Table of Contents
- [Getting Started](#getting-started)
- [How Can I Contribute?](#how-can-i-contribute)
- [Coding Guidelines](#coding-guidelines)
- [Submitting Changes](#submitting-changes)
- [Community and Communication](#community-and-communication)
- [License](#license)

## Getting Started

Before you can start contributing to mdSilo, make sure you have the following prerequisites:

- [Node.js](https://nodejs.org/en/download) (24+) and [pnpm](https://pnpm.io/installation) (10+; `corepack enable` sets up the version in `package.json`)
- [Rust](https://www.rust-lang.org/tools/install) (1.90+) and Cargo installed
- On Linux: WebKitGTK / Tauri system packages (`libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`)
- [Git](https://git-scm.com/downloads) installed
- Familiarity with [Tauri](https://tauri.app/) and [React](https://react.dev/)

Common commands:
- `pnpm tauri dev` — start the desktop app in dev mode
- `pnpm start:web` / `pnpm build:web` — run or build the browser-only web version
- `pnpm test` — run Vitest frontend & package test suites
- `pnpm tc` / `pnpm lint` — TypeScript typecheck and ESLint
- `cd src-tauri && cargo test` — run Rust backend tests

Now, follow these steps:

1. Fork the [mdSilo repository](https://github.com/mdsilo/mdSilo-app) on GitHub.
2. Clone your forked repository to your local machine.
3. Install project dependencies by running `pnpm install` in the project root.
4. Start the development server with `pnpm tauri dev`.
5. Make your changes, create new features, or fix bugs.

## How Can I Contribute?

You can contribute to mdSilo in several ways:

- Report bugs and suggest improvements by opening issues.
- Submit pull requests to add new features or fix existing issues.
- Participate in discussions and provide feedback on existing issues and pull requests.

## Coding Guidelines

Please follow these guidelines when contributing code to mdSilo:

- Follow the coding style and conventions used in the project.
- Write clear and concise code with appropriate comments where necessary.
- Ensure your changes do not introduce linting errors or break existing functionality.
- Test your changes thoroughly before submitting a pull request.
- Tests sit next to the code they test (`foo.ts` and `foo.test.ts`), fixtures in a `__fixtures__` folder nearby. Tests of a package in `packages/` stay in that package. `pnpm test` runs them all with Vitest (jsdom, setup in `src/setupTests.ts`).
- Import across folders of `src/` with the `@/` alias (`@/lib/helper`), within a folder with relative paths.

### Translations

The UI text is in English in the code, wrapped in `t()` from `@/i18n`; the English text is the key, and `src/i18n/locales/<lang>.json` maps it to a translation (empty: shown in English).

- In a component, `const t = useT();` re-renders it when the language changes. Out of React, import `t`.
- Values go in braces: `t("Saved as {name}", { name })`. Counts with `tn("{count} note", "{count} notes", n)`. Elements in a sentence with `tr("Type {mark} to link", { mark: <code>{"{{"}</code> })`, so the sentence stays whole.
- Text in a constant out of a component: mark it with `tk("Grid")` and show it with `t(label)`.
- Keep a sentence in one key: not `t("Delete")} {name}`, but `t("Delete {name}", { name })`.
- `pnpm i18n:find` lists the UI text not wrapped yet (`// i18n-ignore` on or above a line skips it). `pnpm i18n:sync` adds the new keys to the locale files and drops the unused ones; `pnpm i18n:sync --check` fails if a key is not translated.
- A new language: add `src/i18n/locales/<code>.json` (`{}`), add it to `LANGUAGES` in `src/i18n/index.ts`, and run `pnpm i18n:sync`.

### Source layout

| Folder | Content |
|---|---|
| `src/ui` | shared UI components |
| `src/state` | global store, view state, persisted settings |
| `src/workspace` | files on disk: read, write, process, layout, migration |
| `src/host` | host adapters; `host/web` stands in for the Tauri APIs in the web version |
| `src/lib` | helpers, the note model (parsing, links), shared hooks |
| `src/shell` | app skeleton: main view, sidebar, status bar, settings |
| `src/writer` | note editor |
| `src/reader` | ebook reader |
| `src/issue` | issues, milestones, projects |
| `src/feed` | feeds and podcasts |
| `src/sync` | git sync of the workspace (the git side is `src-tauri/src/sync`) |
| `src/publish` | the static site: what to publish, export, push to GitHub Pages; the generator is `packages/publish` |
| `src/insight` | views across features: graph, chronicle, heatmap, tags, journals |
| `src/ai` | opt-in AI chat, tools, web search, translation, transcription, embeddings |
| `src/draw` | Excalidraw canvas, beside drawing, separate drawing window |
| `src/plugins` | sandboxed/trusted plugin host, manager, Obsidian compatibility layer |
| `src/custom` | custom themes, custom fonts, device/workspace customization storage |
| `src/player` | unified audio player for podcasts and read-aloud TTS |
| `src/speech` | speech synthesis adapters (system TTS, Piper, Azure, OpenAI, Web Speech) |
| `src/styles` | global CSS, Tailwind/daisyUI theme definitions |
| `src/types` | shared TypeScript models and helper types |
| `src/i18n` | translation of the UI: `t()` and the locale files |

Inside `src/reader`, the reading engine (opening books, the view, store, settings, styles, page turning) and the reading view's components (`components/`) are at the top; each feature has its own folder with its logic, components and tests: `library`, `annotations` (notes, links, range handles), `lookup`, `vocabulary`, `translation`, `tts`, `media`, `ruler` (the reading ruler), `convert` (files and feed articles made EPUBs). A feature's main module is named after its folder (`tts/tts.ts`, imported as `@/reader/tts/tts`).

Shared folders (`ui`, `state`, `workspace`, `host`, `lib`) should not import from the feature folders or `shell`. Known exceptions to clean up: the settings and store in `state/` (reader settings, activity), workspace migration (issue files) and `workspace/useOpen` (feed sync).

## Submitting Changes

To submit your changes, follow these steps:

1. Create a new branch for your changes: `git checkout -b my-feature-branch`.
2. Commit your changes with descriptive commit messages.
3. Push your changes to your forked repository: `git push origin my-feature-branch`.
4. Open a pull request on the [mdSilo repository](https://github.com/mdSilo/mdSilo-app) with details about your changes.

A maintainer will review your pull request, provide feedback, and merge it once it meets the project's standards.

## Community and Communication

We value and encourage open communication within the mdSilo community:

- Join our [Discord server](https://discord.gg/EXYSEHRTFt) to interact with other contributors and users.
- Participate in discussions on GitHub issues and pull requests.
- Follow us on social media for updates and announcements.

## License

By contributing to mdSilo, you agree that your contributions will be licensed under the [AGPL-3.0 License](LICENSE).

## Code of Conduct

Please note that mdSilo follows the Contributor Covenant [Code of Conduct](CODE_OF_CONDUCT.md). Please review and adhere to it in all your interactions with the project.

## Thank You

Thank you for contributing to mdSilo. Your contributions help make this project better for everyone. We appreciate your time and effort in helping us achieve our goals.

Happy coding!  
