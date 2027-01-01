# Web Page Artifacts

CoWork treats generated local web pages as first-class artifacts instead of plain HTML previews.

This page documents the current web artifact concept for generated `.html` / `.htm` files and built React-style output. The v1 experience is a sandboxed review surface: users can open a generated page in the task feed, inspect it in a resizable right sidebar or fullscreen mode, then request follow-up changes through the same composer used by spreadsheet, document, and presentation artifacts.

Web page artifacts are one surface of the broader [Everything Workbench](everything-workbench.md): generated knowledge-work files open in-place, can be reviewed in context, and keep the follow-up composer beside the artifact.

Generated-page reads, writes, attachment access, browser opens, and follow-up
execution remain subject to the task's [access profile](access-profiles.md).
The artifact iframe's sandbox protects the preview surface; it is not a second
access mode and cannot widen the task's filesystem, command-tool, network, or
domain boundary. Live website work additionally uses the Browser Workbench
policy described below.

Live website testing uses a related but separate surface: the [Browser Workbench](browser-workbench.md). Prompts such as "go to llmwizard.com and test the application as a normal user" open a visible Browser V2 session in the resizable right sidebar so the agent and user share the same page, responsive viewport state, snapshot refs, diagnostics, and cursor movement. Generated `.html` files remain durable web page artifacts; live URLs use browser automation.

## Supported Outputs

In-app preview:

- `.html`
- `.htm`
- built React/Vite/Next output entrypoints such as `dist/index.html`, `build/index.html`, or `out/index.html`

Recognized but not auto-built:

- React, Vite, or Next project folders
- React-style `package.json` files

If a React-style project is detected but no built `index.html` exists in `dist`, `build`, or `out`, the viewer says the project hasn't been built yet and offers **Build and preview** (see below) instead of failing the file open. Opening a Vite project's own `index.html` (the dev entry page that loads `/src/main.tsx`) shows the built page when there is one, and the same build prompt when there isn't, rather than a blank page.

The viewer doesn't start dev servers itself: that would run the project's own scripts outside the agent's approvals. The agent can still start one and open it in the browser workbench when you ask it to.

## Building A Project To Preview It

For a React, Vite or Next.js project with no built page yet:

- **Build and preview** sends the task a follow-up asking the agent to install the project's dependencies if they are missing and run its build script, without changing source files. The agent does this with its own tools, so the session's access profile and approvals apply as usual.
- The viewer says the preview appears when the build finishes, and it does: once the task finishes and `dist`, `build` or `out` has an `index.html`, the built page loads by itself. **Check again** re-reads it at any time.
- A Next.js app shows a page only when it exports static pages (`out/`); otherwise the agent is asked to say what is needed.
- **Edit** on a built page tells the agent the preview is the built output and to make the change in the project's source files, then rebuild.

Built pages run their module scripts as modules: when inlining a built page's scripts, `type="module"` is kept (it used to be dropped, so a Vite entry in `<head>` ran before `<div id="root">` existed and the page stayed blank), deferred classic scripts move to the end of the body, and `nomodule` fallbacks are left out. Code-split chunks loaded with `import()` still can't load in the preview, whose policy blocks every fetch.

## User Experience

In the transcript, a generated web page is a file reference, not a card. Each finished turn ends with one `Created N files` line (`TurnOutputsRow`) listing the files that turn wrote, and inline code in the answer that names a written file (for example `index.html`) renders as a file chip. Clicking either opens previewable local web pages in the right sidebar. Right-clicking any file reference, or the `…` button on a right-panel Files row, offers `Open with default app`, `Show in Finder` and `Copy path`. The compact `WebArtifactCard` card still appears in the fullscreen viewer's latest-turn context. With **Settings → General → Open new files when a turn finishes** turned on, a turn you watched that created exactly one such file opens it in the sidebar automatically.

The right sidebar can be resized by dragging its left edge. The resized width is shared with the other artifact workbenches and persisted globally, so later artifact opens use the last chosen width while keeping the main task pane above a mobile-sized minimum.

The sidebar viewer includes:

- header with filename, fullscreen toggle, and close button
- toolbar with format, **Edit**, copy, browser-open, and folder actions
- sandboxed iframe preview for generated HTML
- preview-unavailable state for React-style projects that need a build output

The fullscreen button promotes the same viewer into a full-app web preview workspace. Fullscreen mode keeps the preview available while preserving the functional follow-up composer and latest-turn/working context frame.

## Changing Part Of A Page (Edit)

**Edit** in the viewer's toolbar lets you point at the part of a generated page you want changed ([watch it (28 s)](https://coworkosapp.com/clips/point-and-edit.mp4)):

1. Click **Edit**. A bar says "Click the part of the page to change"; the element under the pointer is outlined. **Esc** or **Cancel** stops.
2. Click the element. The page's own click handlers don't run for that click.
3. A small panel names the element (its tag and text) and asks "What should change here?" **Sent with your request** shows exactly what goes along with your words. **Pick another** chooses again.
4. Type the change and press **Enter** (or **Send**). It goes to the task as a follow-up, like typing it in the composer: your request first, then the element (the file's path in the workspace, a CSS selector, its text and the start of its HTML), quoted as page content so the agent treats it as data, not instructions.

Edit is offered when the viewer can send to the task and the page previews from `cowork-preview://` (pages that need a build show no preview, so no Edit). The page file on disk is never changed by this: the picker exists only in the served preview copy.

How it works: the served preview carries a small picker script that does nothing until the viewer asks it to pick, with a fresh random code for each pick. It reports the clicked element back with `postMessage`; the viewer takes one reply per code, only from its own preview frame, then forgets the code. Every field is capped, invisible characters are removed, and backticks are replaced so the page's HTML can't end the quoted block early. The page's own scripts run in the same frame and could post a fake pick before you click, which at most fills the panel with the wrong element; the panel shows everything that will be sent, and nothing is sent until you type a request and send it.

## Preview Model

Web preview extraction happens in the Electron process so the renderer receives iframe-ready content instead of reading workspace files directly.

Preview behavior:

- HTML/HTM files are read from disk and returned through `webPreview.htmlContent`.
- The page's own stylesheets, scripts and fonts are put into the served copy (up to 1 MB for each file; 2 MB in all for stylesheets and scripts, and another 2 MB for fonts).
- The page's own pictures, sound and video load from the workspace, whatever their size: in `<img>`, `<video>` and `<audio>`, in stylesheets, and when a script sets the address. Addresses work as in a browser, relative to the page, and `/assets/…` is looked for in the page's folder first. Each page has an origin of its own (`cowork-preview://<token>/…`) and its policy names only that origin. Only media files inside the workspace are served, every read is checked against the access profile, and the page can show them but not read their contents (`src/electron/media/web-page-media.ts`). Opening the page again after one of those files changed shows the new one. Pictures and media from the web do not load, in the page viewer or in the file window; open the page in a browser to see them.
- The iframe uses a sandboxed preview mode.
- Interactive previews load from the isolated `cowork-preview://` origin (`FileViewerResult.data.webPreviewUrl`). The page is served with its own strict content security policy: inline scripts, styles and `data:`/`blob:` assets run, but every network fetch, navigation target and form submission is blocked, and the frame is sandboxed without same-origin access, so the page cannot reach the app, its storage or the preload API. Preview URLs use an unguessable token that expires after an hour. Read-only previews still render through `srcdoc` with scripts disabled.
- Built React/Vite/Next output is treated as normal HTML once `dist/index.html`, `build/index.html`, or `out/index.html` exists.
- React-style source projects without built output return `canPreview: false`, `needsBuild: true` and a preview message explaining that a build is needed.

The preview contract is `FileViewerResult.data.webPreview`:

```ts
{
  format: "html";
  previewMode: "sandboxed_iframe";
  title?: string;
  htmlContent?: string;
  sourcePath: string;
  baseDir: string;
  projectRoot?: string;
  framework?: "react" | "vite" | "next" | "html";
  canPreview: boolean;
  needsBuild?: boolean;
  previewMessage?: string;
}
```

The existing `htmlContent` field remains available for compatibility with older HTML preview paths; `webPreviewUrl` (a `cowork-preview://` URL) is returned next to it for interactive previews.

## Agent Checks With `preview_web_page`

After writing or editing a page, the agent can call `preview_web_page` with a workspace path. The tool is offered when the task makes or changes a web page, names an `.html` file or the tool, or is a web game; it is not offered for reading a website. When a plan step asks to check the page in a browser, a preview that opened it counts as that check, unless the step names a web address. It renders the page offline in the same sandboxed preview, can run clicks and typing first, and returns a screenshot, the page's visible text and any console errors. The page's own pictures, sound and video load as they do in the viewer, and the result names the ones that were not found. Because the preview has no network access, CDN scripts and remote fetches do not load, so generated apps should be self-contained. Use the [Browser Workbench](browser-workbench.md) for live websites instead.

For games and other keyboard-driven pages it also accepts `key` actions (an arrow key, Space, Enter, Escape, Shift, Control, Alt, Tab, a letter or a digit, held for `hold_ms`, 0 to 3000 ms, default 80) and `state` actions, which record what `window.__coworkGame.state()` returns at that point. When a key action ran, the result is marked `coverage: partial`: the keys are scripted events in a hidden preview, sound is not heard and timing is not the target device. On a game task, a preview counts as a played take only when a `state` action after the input returned the game's state (and it changed, if the take also read it before the input). See [Game brief](game-brief.md#playing-a-build).

## Fullscreen Follow-Up Flow

Fullscreen web mode uses the same follow-up model as the spreadsheet, document, and presentation artifact workbenches.

- Before a follow-up is sent, the context frame shows the latest relevant turn for the web artifact.
- After the user sends a prompt from fullscreen mode, the prompt box clears immediately and the frame switches to `Working for ...`.
- The expanded frame then shows only assistant messages and step status lines emitted after that prompt.
- Older creation-turn steps are intentionally filtered out after a follow-up begins.
- Step lines use smaller status text. Assistant messages use normal message text.
- The frame remains available after the follow-up completes and can be collapsed or expanded.

After a follow-up prompt completes, the web preview is refreshed from disk only when the relevant HTML or build output is updated or the task completes. During active follow-up work, the current preview stays visible instead of immediately reloading stale content.

The fullscreen composer reuses the main task composer behavior:

- `+` opens the file picker and attaches files to the follow-up
- attached files render as removable chips
- image attachments are passed as image inputs when possible
- the model label opens the same model dropdown used in the main task view
- the microphone uses the same voice input hook and inserts the transcript into the prompt
- send works for text-only, attachment-only, or text plus attachments

## Relationship To Live Canvas

Web page artifacts and Live Canvas are related but separate surfaces.

- **Web page artifacts** are durable task outputs on disk, such as `index.html` or `dist/index.html`. They are opened from task output cards, the artifact sidebar, fullscreen artifact mode, or file preview paths.
- **Live Canvas** is an active agent workspace for iterative HTML/CSS/JavaScript sessions, snapshots, checkpoints, and canvas-specific tooling.

Use web page artifacts when the task produced a local output file that should be reviewed or revised. Use Live Canvas when the agent is actively building or iterating inside a live visual workspace.

## Relationship To Browser Workbench

Web page artifacts and browser-use testing are intentionally different:

- **Web page artifacts** are local files created or updated by a task. They open from artifact cards into a sandboxed iframe preview and refresh only after the relevant output changes or the follow-up task completes.
- **Browser workbench sessions** are live websites or local app URLs being used, clicked, filled, tested, diagnosed, uploaded/downloaded through, or screenshotted by the agent. They open in a visible Electron webview in the same resizable right sidebar and use a persistent workspace browser profile.
- Browser Workbench controls include URL navigation, tabs, profile/security indicator, desktop/tablet/mobile viewport presets, back/forward/reload, fullscreen, close, screenshot capture, screenshot annotation, diagnostics, and Browser V2 snapshot overlay.
- Browser Workbench automation shows visible cursor movement and action pulses while the agent snapshots, clicks, fills, types, selects, waits, reads, scrolls, uploads, downloads, and navigates.
- `Open in browser` on a web artifact still means the external system browser.
- Browser-use prompts can load a generated page into the browser workbench when the user explicitly asks to test it as a live site, but the default artifact-card open path remains the iframe artifact viewer.
- Signed-in external Chrome/Edge control remains explicit through Chrome DevTools attach or profile options plus real-browser consent. The embedded workbench does not silently reuse system Chrome cookies.

See [Browser Workbench](browser-workbench.md) for live-browser behavior and [Browser V2 Architecture](browser-v2-architecture.md) for the session manager, snapshot refs, fallback rules, diagnostics, safety, and verification contract.

## Implementation Files

- `src/shared/web-page-formats.ts`: recognized web artifact extensions and metadata labels.
- `src/shared/web-page-preview.ts`: shared preview contract.
- `src/electron/utils/html-preview-assets.ts`: local HTML asset inlining.
- `src/electron/utils/web-preview.ts`: HTML/build-output preview extraction and React-style project detection.
- `src/electron/ipc/handlers.ts`: `readFileForViewer` web preview branch.
- `src/electron/preload.ts`: optional `webPreview` field on `FileViewerResult.data`.
- `src/renderer/components/WebArtifactCard.tsx`: task-feed web artifact card and dropdown.
- `src/renderer/components/WebArtifactViewer.tsx`: sidebar/fullscreen web viewer, iframe preview, actions, and fullscreen composer integration.
- `src/shared/web-element-picker.ts`, `src/renderer/hooks/useWebElementPicker.ts`, `src/renderer/components/WebElementEditPanel.tsx`: click-to-edit (the preview's picker script, the viewer side of the pick, and the request panel).
- `src/renderer/components/BrowserWorkbenchView.tsx`: visible Browser V2 workbench for live URL testing, browser automation, tabs, diagnostics, snapshot overlay, and screenshot annotation.
- `src/renderer/App.tsx`: shared artifact sidebar/fullscreen state, persisted sidebar width, and follow-up refresh behavior.
- `src/renderer/components/MainContent/MainContent.tsx`: generated-output detection and inline web artifact card rendering.
- `src/renderer/styles/index.css`: artifact card/viewer and web preview styling.

## Verification

Focused tests:

```bash
npx vitest run \
  src/electron/utils/__tests__/web-preview.test.ts \
  src/renderer/components/__tests__/web-artifact-card.test.ts \
  src/renderer/components/__tests__/web-artifact-viewer.test.ts
```

Build checks:

```bash
npm run build:react
npm run build:electron
npm run type-check
```

Manual smoke checks:

- Generate a small `.html` file.
- Confirm the compact web page card appears without expanding a hidden output row.
- Click **Open** and verify the right-sidebar iframe preview opens.
- Use the dropdown to open in browser, open in folder, and copy the path.
- Toggle fullscreen and verify the follow-up composer and latest-turn/working context frame remain functional.
- Submit a follow-up edit and confirm the preview refreshes after the HTML or built output is updated.
- Open a React-style project without `dist/index.html`, `build/index.html`, or `out/index.html` and confirm the preview-unavailable message is shown instead of starting a dev server.
