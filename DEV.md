# Development

Editing Helper is a Thunderbird MailExtension (manifest v2). There is no bundler and no
build step beyond zipping the files: plain JavaScript is loaded straight from the extension
directory.

## Running from source

1. Thunderbird ▸ ☰ ▸ **Add-ons and Themes** ▸ gear icon ▸ **Debug Add-ons**.
2. **Load Temporary Add-on…** and pick `manifest.json` from this directory.
3. Open a new HTML compose window. Click **Reload** on the same page after code changes.

## Building

```sh
./build.sh          # writes dist/tb-editing-helper-<version>.xpi
```

The version is read from `manifest.json`. Requires `zip`.

## Architecture

1. **Compose script** (`compose/editor-helper.js`). Declared under `compose_scripts` in the
   manifest, so Thunderbird injects it into every HTML compose editor document. It owns all
   the editing logic: it listens for `keydown` on the editor body and rewrites the current
   line or block when a trigger fires.
2. **Background script** (`background.js`). Answers a "ready" message from each compose
   script with `isPlainText` (from `compose.getComposeDetails`) so the helper disables itself
   in plain-text compose windows, and relays `composeAction` button clicks to the compose
   script through `tabs.sendMessage`.
3. **Compose toolbar button** (`compose_action` in the manifest). Clicking it sends a message
   through the background script, and the compose script runs the conversion rules over the
   current selection instead of the current line.

### Conversion rules

- **Lists.** Triggered by the space after a marker (`-`, `*`, `+`, `1.`, `1)`) at the very
  start of a block. The marker is deleted and `document.execCommand('insertUnorderedList')` /
  `insertOrderedList` is called, so from then on it is a normal Thunderbird list. Skipped
  inside an existing list item or a `<pre>`.
- **Inline code.** Triggered by the closing backtick. The backticks are removed and the text
  is wrapped in `<code>` with an inline monospace font stack. The caret is placed after the
  element. Unmatched and empty backtick pairs are left alone.
- **Fenced code blocks.** Triggered by Enter on a closing ```` ``` ```` line when an opening
  fence exists above it. The lines between the fences are replaced by a `<pre><code>` with
  inline styles, followed by an empty paragraph holding the caret. The block is marked with
  `data-teh-codeblock` so it is never converted again.
- **Convert selection.** Runs fences → inline code → list markers over the selected blocks,
  or over the current line when nothing is selected.

### Syntax highlighting

highlight.js 11.11.1 is vendored in `vendor/` (core plus the "common" language set, with extra
grammars in `vendor/languages/`). It loads as a compose script before the helper. Mail clients
ignore stylesheets, so every `class="hljs-…"` span is rewritten to an inline `style="color:…"`
using the GitHub-light map in `compose/hljs-styles.js`.

To add a grammar, drop the minified file into `vendor/languages/` and add it to the
`compose_scripts` list in `manifest.json` before `compose/hljs-styles.js`.

### Monospace font stack

Used for both inline code and code blocks:

```
Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace
```

Menlo covers macOS and iOS, Consolas covers Windows, DejaVu Sans Mono and Liberation Mono
cover Linux desktops, and Courier New is on every platform. The named fallback matters
because Outlook's Word rendering engine ignores the bare `monospace` keyword and would
otherwise fall back to Times New Roman.

## Layout

```
manifest.json            MailExtension manifest (MV2)
background.js            plain-text detection + toolbar button relay
compose/editor-helper.js all editing logic (compose script)
compose/hljs-styles.js   highlight.js class → inline style map (GitHub light)
vendor/                  highlight.js 11.11.1 (BSD-3-Clause) + extra grammars
icons/icon.svg
build.sh                 zips dist/tb-editing-helper-<version>.xpi
```

## CI and releases

- `.github/workflows/build.yml` runs on every push to `main` and every pull request. It checks
  that `manifest.json` is valid JSON, that every script listed in it exists, syntax-checks the
  JavaScript, builds the `.xpi` and uploads it as a workflow artifact.
- `.github/workflows/autorelease.yml` runs when a `vX.Y` or `vX.Y.Z` tag is pushed. It checks
  that the tag matches the `manifest.json` version, builds the `.xpi`, and publishes a GitHub
  release with the `.xpi` plus `SHA256SUMS` and `MD5SUMS`.
- Dependabot keeps the GitHub Actions versions up to date. highlight.js is vendored, so update
  it by hand.

To cut a release:

```sh
# bump "version" in manifest.json, commit, then
git tag v1.0.1
git push origin v1.0.1
```
