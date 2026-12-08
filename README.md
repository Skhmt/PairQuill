# PairQuill

A local-first AI co-writing studio for interactive fiction. PairQuill writes *with* you, not *for* you: you draft, the model continues, refines, and revises at your cursor, and you keep final authorship. Everything lives on your machine — stories, world notes, and settings are stored in the browser, and the only network traffic is between the page and the AI endpoint you choose.

## What it does

- **Bring your own model.** Connect any OpenAI-compatible endpoint — hosted providers or a local runtime — through named profiles with a searchable model list and one-click connection tests.
- **Write alongside the AI.** Continue from the cursor, give custom instructions, retry the last generation, or expand, condense, and grammar-fix a highlighted passage. Output streams live into the editor, and AI-written text stays highlighted until you edit it yourself.
- **Keep the story coherent.** World notes, character profiles, and tone notes are woven into every prompt. Chapter mode adds a resizable outline, per-chapter summaries used as consistency context, and generation that targets only the active chapter.
- **Stay in control.** A content-rating slider and reply-length control shape every generation. Automatic revision snapshots with word-level diffs let you roll back any change — including AI edits — and undo is always available.
- **Own your data.** No accounts, no cloud. Stories export as plain text, Markdown, or a portable project file, and importing merges without overwriting what you already have.
- **Work anywhere.** A responsive layout usable down to 320 px, seven themes, and adjustable text size, line length, and font.

## Getting started

### Using the hosted version (recommended)

Visit [pairquill.pages.dev](https://pairquill.pages.dev). This is just hosting the static .html and acts exactly like the local version - no data retention, no server calls, and direct communication between the cached page on your system and whatever LLM provider you give it. This is always the most recent version.

It also available as a [Progressive Web App](https://web.dev/explore/progressive-web-apps).

## Downloading the .html from pages.dev

Visit [pairquill.pages.dev](https://pairquill.pages.dev). Do a file -> save or `ctrl`/`cmd`+`s` to save the `.html` file. That's it. 

### Downloading the .html from GitHub

Go to the [releases](https://github.com/Skhmt/PairQuill/releases) page and find the latest release. This might not be the most recent release, but it will have a single `.html` file available.

### Building yourself

Requires Node.js 20.19 or newer.

```bash
npm install
npm run build
```

This produces a single self-contained `dist/index.html` you can open directly from disk.

## Keyboard shortcuts

- **Continue from cursor** `Ctrl+Enter` · **Retry last generation** `Ctrl+Shift+Y`
- **Expand / condense / grammar-fix selection** `Ctrl+Shift+E` / `Ctrl+Shift+C` / `Ctrl+Shift+G`
- **Undo / redo** `Ctrl+Z` / `Ctrl+Shift+Z` · **Toggle chapter outline** `Ctrl+Shift+L`
- **Shortcuts help** `F1` · **Close dialog or menu** `Esc`

On macOS, hold `⌘` instead of `Ctrl`. Selection operations require a highlighted passage.

## License

MIT — see [LICENSE](LICENSE).