# Command menu

Press **Cmd+K** (macOS) or **Ctrl+K** (Windows, Linux, and the app in a browser) to open the command menu: one search box for getting around the app.

## What it searches

| Scope | What you get | Opens |
|---|---|---|
| Actions | New session, Open Settings, "Go to" for every sidebar destination available to you, and actions on the session on screen | The action runs |
| Sessions | Sessions already loaded in the app, matched by title, prompt, result summary or ID | The session |
| Files | Files anywhere in the current workspace folder, matched by name and folder path | The file in the file viewer |
| Settings | Every Settings section, matched by its name and the same search terms the Settings search box uses | Settings on that section |
| Messages | Matching passages in the current workspace, grouped by conversation | The selected message in its conversation |
| Shortcuts | Every keyboard shortcut, matched by name, where it works or its keys | Runs it, when the row is an action; otherwise reference only |

With nothing typed, the menu lists the actions and your most recently updated sessions. Type to search everything at once; the combined view shows a few rows per kind. The tabs at the bottom (**All**, **Actions**, **Sessions**, **Files**, **Settings**, **Messages**, **Shortcuts**) narrow the search to one kind and show up to 50 rows (the whole list for Shortcuts). **Cmd/Ctrl+/** opens the menu straight on **Shortcuts**; see [Keyboard shortcuts](keyboard-shortcuts.md).

Actions include **Next session that needs you**, **Mark all sessions as read** and **Keyboard shortcuts**. While a session is on screen they also include what its **…** menu offers: **Find in session**, rename, pin or unpin, fork, **Open side chat**, **Create routine from this session**, **Copy session as Markdown**, copy its link, **Copy working directory**, **Show session diagnostics** (for a session that failed or hit an error) and archive. Only the ones available for that session are listed; type a word such as "rename" or "fork" to find them.

## Return to a message

Choose **Messages** and type a phrase you remember. Each conversation lists its matching excerpts. Select the conversation title to collapse or expand the list. Click the excerpt you want, or select it with the arrow keys and press **Enter**. CoWork opens the conversation and highlights the selected message.

When the match is far back, CoWork loads the messages around it. Choose **Return to latest** to resume reading the current conversation. If an older result has lost its message location, CoWork opens the conversation and tells you.

## Keys

- **Up / Down**: move the selection (it wraps).
- **Enter**: open the selected row.
- **Escape**, **Cmd/Ctrl+K** again, or a click outside: close.

## Limits

- Sessions are searched among those the app has loaded. Scroll the sidebar to load older ones, or use the Messages scope, which searches stored message text.
- Message search needs an open workspace and at least 3 characters, and covers that workspace only.
- File search needs an open workspace and at least 2 characters. Every word you type must appear in the file's path; a file whose name starts with what you typed comes first. It searches names only, not what is in the files.
- File search skips hidden files and folders (names starting with a dot, such as `.git` and `.env`), dependency, build and cache folders (`node_modules`, `dist`, `build`, `out`, `coverage`, `target`, `__pycache__`, `venv` and similar), symbolic links, operating-system folders such as `/System` and `/usr`, and the Library folder in your home folder. It lists up to 50,000 files and spends up to 2 seconds doing so; in a larger folder only part is searched, and the Files tab says so. The list is kept for 30 seconds, so a file created just now may take that long to show up.
- File search isn't available in the app served in a browser.
- The shortcut does not reach the menu while the keyboard focus is inside a page in the built-in browser, or while another dialog is open.
- Cmd/Ctrl+K used to focus the sidebar session search. That field is still in the sidebar.

## For developers

- `src/renderer/components/CommandMenu/command-menu-model.ts` holds the matching, ranking and section rules, with tests in `__tests__/command-menu-model.test.ts`.
- `CommandMenu.tsx` renders the overlay on `ModalDialog` (focus trap, Escape, focus restore). The Settings section list is imported from the Settings chunk when the menu opens.
- `App.tsx` owns the shortcut, the action list and what each row does. Actions on the session on screen are published by `MainContent.tsx` through `src/renderer/utils/session-commands.ts` and run after the menu closes. Message search uses the conversation index through `queryUnifiedRecall`. The desktop host resolves the selected event within its task and returns a bounded timeline page. A file opens in `DocumentAwareFileModal`, the same viewer the Files panel uses.
- File search is the `filehub:search-workspace` IPC (`searchWorkspaceFiles`), validated in `src/electron/ipc/file-hub-handlers.ts`. `src/electron/file-hub/workspace-file-search.ts` walks the workspace folder by folder with `fs.opendir`, keeps the list per workspace for 30 seconds, walks one workspace at a time, and ranks matches. It looks the workspace up by its exact id (an unknown id finds nothing); types and limits are in `src/shared/workspace-file-search.ts`.

```bash
npx vitest run src/renderer/components/CommandMenu src/electron/file-hub
```

After building Electron and the renderer, run `node scripts/qa/message-search-navigation-smoke.mjs` to check navigation after a restart with a 1,850-event test conversation.
