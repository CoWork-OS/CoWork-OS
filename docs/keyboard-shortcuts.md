# Keyboard shortcuts

Press **Cmd+/** (macOS) or **Ctrl+/** (Windows, Linux, and the app in a browser) to see every shortcut in a searchable list. The list opens in the [command menu](command-menu.md) on its **Shortcuts** tab; type to filter by name, by where it works ("browser", "inbox") or by key. Rows that run something, such as **Next session that needs you**, run it on Enter; the others are for reference.

## Moving between sessions

| Shortcut | macOS | Windows / Linux |
|---|---|---|
| Open session 1–9 in the sidebar list | Ctrl+1 … Ctrl+9 | Alt+1 … Alt+9 |
| Next session that needs you | Cmd+Shift+U | Ctrl+Shift+U |
| Open sidebar destination 1–9 (Home, Inbox …) | Cmd+1 … Cmd+9 | Ctrl+1 … Ctrl+9 |
| Command menu | Cmd+K | Ctrl+K |

- **Session 1–9** counts the sessions in the sidebar's session list from the top, as they are shown: pinned sessions first, then projects and days. Sessions inside a collapsed group, sub-agents and the **Automated sessions** drawer are not counted. Cmd/Ctrl+number stays with the rail; Option+number types characters on macOS, so sessions use Ctrl there.
- **Next session that needs you** opens the next session, in sidebar order, that waits on an approval or a question, or that finished while you were elsewhere and is still marked unread. It wraps to the top, and also reaches waiting sessions the sidebar is not showing. If nothing waits, a short notice says so.
- **Mark all sessions as read** (command menu action, no shortcut) clears the unread dot on every finished session. Sessions waiting on an approval or a question stay marked until you answer.

## Finding text in a session

Press **Cmd+F** (macOS) or **Ctrl+F** (Windows, Linux, and the app in a browser) in an open session to search its messages: your prompt, your follow-ups and the replies. A small bar opens at the top right of the conversation.

- Matches are highlighted and the bar shows **3 of 17**. **Enter** goes to the next match and **Shift+Enter** to the previous one; both wrap around. **Escape** closes the bar and clears the highlights.
- It finds matches anywhere in the conversation, scrolling to them even in a long session that only draws the part on screen.
- Steps, tool output and command output are not searched, only the messages.
- When older messages haven't been loaded yet, the bar offers **Search earlier messages**, which loads the rest of the session.
- A match split across formatting (part of it bold, say) is counted, and its message scrolls into view, but it may not be highlighted.
- While the keyboard focus is in the built-in browser, Cmd/Ctrl+F finds in that page instead. **Find in session** is also in the command menu.

## Attaching the window you are looking at (macOS)

From any app, press **Cmd+Shift+2**. CoWork takes a picture of the window in front, comes forward, and attaches two files to the message box of the open session (or a new one):

- the picture of the window, and
- a short note with the app, the window title, the page address for Safari, Chrome, Edge, Brave and Arc, and the text read from the picture when Tesseract OCR is installed.

Nothing is sent to a model until you type your question and send. Remove either attachment first if you don't want it sent.

- The first capture asks for **Screen Recording** permission (System Settings > Privacy & Security > Screen & System Audio Recording). Without it, CoWork says so and attaches nothing.
- Pressing it while CoWork itself is in front attaches nothing; switch to the window first.
- Turn the shortcut off in **Settings > System & Security > Menu Bar > Capture the window in front with ⌘⇧2**. If another app already uses Cmd+Shift+2, CoWork can't register it.
- Windows and Linux don't have it yet.

## Dictating into any app (macOS)

Turn on **Settings > System & Security > Menu Bar > Dictate into any app with ⌃⇧Space**. Then, in any app:

1. Put the cursor where the text should go and press **Control+Shift+Space**. A small pill at the bottom of the screen shows that CoWork is listening; the app you are in keeps the cursor.
2. Speak, then press **Control+Shift+Space** again (or click **Done** on the pill).
3. CoWork writes down what you said and pastes it where the cursor is, as one line.

- **Esc** cancels while CoWork is listening or writing down; nothing is pasted. Listening stops by itself after 3 minutes.
- Speech goes to the speech-to-text provider set up in **Settings > Voice** (OpenAI Whisper or Azure), whether or not voice mode is on. Without one, the pill says so. The text goes only to the app in front, never into a CoWork session.
- The first time, macOS asks for **Microphone** permission. Pasting needs **Accessibility** permission (System Settings > Privacy & Security > Accessibility); without it the text is put on the clipboard and the pill says to press Cmd+V.
- If you switch to another app while CoWork listens or writes down, nothing is pasted: the text is put on the clipboard and the pill says so.
- CoWork pastes by putting the text on the clipboard and pressing Cmd+V for you, then puts back what the clipboard held a moment before, unless something else was copied in between. A password manager's copied password is never put back, and the old contents aren't kept when they can't be held (a very large picture, for example); the dictated text then stays on the clipboard instead.
- If speech-to-text fails (a dropped connection, a provider error), the recording is kept for 15 seconds and the pill offers **Try again**, which sends it once more. It is kept in memory only and is gone once the pill closes, you cancel or you start a new dictation.
- With the setting on, a checklist under it shows what dictation needs: a speech-to-text provider, Microphone permission, Accessibility permission (to paste for you) and the shortcut itself, with **Allow** or **Open System Settings** for each missing part and **Check again**.
- If another app already uses Control+Shift+Space, CoWork can't register it, and the checklist says so. Windows and Linux don't have it yet.

## Sending while the agent works

While the agent is working, a message you send can go three ways:

- **Steer now**: the agent reads it at its next step, inside the run it is doing. This is what Enter does by default and what CoWork always did.
- **Send after this run**: it waits until the agent finishes, then starts a new turn with it. It shows under **Queued messages** marked **After this run**, and you can edit it there until it starts.
- **Run in the background**: a new session starts from this conversation (everything said so far) and works on the message while this session keeps going. You stay where you are; a notice names the new session and **Open** takes you there. It is listed in the sidebar like any session, titled after this one with **(background)**.

| | macOS | Windows / Linux |
|---|---|---|
| Send the default way | Enter | Enter |
| Send the other way | Cmd+Enter | Ctrl+Enter |
| Run in the background | Cmd+Shift+Enter | Ctrl+Shift+Enter |

Pick which one Enter does in **Settings > Appearance > Composer**. A hint under the message box says what each key does while the agent works. When the agent is idle both keys simply send.

Messages keep the order you sent them: anything you send after a message that waits for the run also waits behind it.

A background session works in the same workspace folder with the same access as this one, so the two can change the same files at once; give them separate work. It takes text only: send attachments in this session, or remove them first. Slash commands always run here.

In the app served in a browser, a message sent while the agent works always steers, and there is no background send.

## Where the full list lives

The list in the app covers shortcuts for the app window, the composer, question cards, the built-in browser, the Inbox, the video player, the image viewer, presentations and the Live Canvas preview. Details for some of them:

- Built-in browser: [Browser workbench](browser-workbench.md)
- Live Canvas preview: [Live Canvas](live-canvas.md)
- Command menu keys: [Command menu](command-menu.md)

**Cmd+N** (new session) and **Cmd+,** (Settings) come from the macOS app menu and are listed on macOS only.

## Limits

- Shortcuts cannot be changed yet.
- None of these reach the app while the keyboard focus is inside a page in the built-in browser; that page's own browser shortcuts apply there.
- In the app served in a browser, the browser may keep some chords for itself (for example Alt+1–8 switches tabs in Chrome on Linux).
- While a dialog is open, only Cmd/Ctrl+K and Cmd/Ctrl+/ work, and only to switch the command menu.

## For developers

- `src/renderer/components/CommandMenu/keyboard-shortcuts.ts` holds the list and the chord checks. The list describes shortcuts handled elsewhere (App.tsx, SidebarRail.tsx, the composer, the browser, the app menu), so change it together with a handler.
- `src/renderer/utils/session-navigation.ts` picks the next waiting session and the session at a position. The sidebar reports its session order through `onSessionOrderChange`, so long lists that draw only the visible rows still count correctly.

```bash
npx vitest run src/renderer/components/CommandMenu src/renderer/utils/__tests__/session-navigation.test.ts
```
