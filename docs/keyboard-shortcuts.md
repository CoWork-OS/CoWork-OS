# Keyboard shortcuts

Press **Cmd+/** (macOS) or **Ctrl+/** (Windows, Linux, and the app in a browser) to see every shortcut in a searchable list. The list opens in the [command menu](command-menu.md) on its **Shortcuts** tab; type to filter by name, by where it works ("browser", "inbox") or by key. Rows that run something, such as **Next session that needs you**, run it on Enter; the others are for reference.

## Changing a shortcut

**Settings > Keyboard shortcuts** lists the same shortcuts, grouped by where they work. Type in the search field to filter by action or by keys ("tab", "cmd+k"). Click **Change** beside a shortcut and press the new keys; they work at once. **Esc** cancels, **Reset** brings back the default and **Reset all** does so for every shortcut you changed. The command menu's list, buttons and tooltips show your keys; the tables on this page show the defaults.

You can change these:

- Open the command menu
- Show keyboard shortcuts
- Next session that needs you
- Close tab (the session tabs)
- Open in your code editor
- Show changes beside the conversation
- Choose where to work, and search models, in a new Git session

New keys are a letter, number or symbol with **Cmd** or **Control** (macOS), or with either **Ctrl** or **Alt** (Windows, Linux); **Shift** may be added. CoWork refuses keys that already do something in the same place, or that belong to the system or the app menu, and names what uses them. Your keys are kept on this device.

The rest are fixed:

- **From the app menu or any app**: Cmd+N, Cmd+, and the shortcuts for the quick task window, window capture, dictation and voice tasks. You can turn the last three off on the same page, and change the live session shortcut in **Settings > Voice Mode**.
- **Shared with the built-in browser**: opening the browser (Cmd/Ctrl+Shift+B) and find (Cmd/Ctrl+F) also answer while a web page has the keyboard focus, where new keys would not. The browser's own keys are fixed too.
- **More than one key**: session, sidebar and tab numbers, next or previous tab, back or forward.
- **Keys of one place**: the message box, question cards, Branch review, Work results, the Inbox and the viewers.

## Moving between sessions

| Shortcut | macOS | Windows / Linux |
|---|---|---|
| Open session 1–9 in the sidebar list | Ctrl+1 … Ctrl+9 | Alt+1 … Alt+9 |
| Next session that needs you | Cmd+Shift+U | Ctrl+Shift+U |
| Open sidebar destination 1–9 (Home, Inbox …) | Cmd+1 … Cmd+9 | Ctrl+1 … Ctrl+9 |
| Command menu | Cmd+K | Ctrl+K |

- **Session 1–9** counts the sessions in the sidebar's session list from the top, as they are shown: pinned sessions first, then projects and days. Sessions inside a collapsed group, sub-agents and the **Automated sessions** drawer are not counted. With the sidebar hidden, it counts the session icons in the icon strip. Cmd/Ctrl+number stays with the rail; Option+number types characters on macOS, so sessions use Ctrl there.
- **Next session that needs you** opens the next session, in sidebar order, that waits on an approval or a question, or that finished while you were elsewhere and is still marked unread. It wraps to the top, and also reaches waiting sessions the sidebar is not showing. If nothing waits, a short notice says so.
- **Mark all sessions as read** (command menu action, no shortcut) clears the unread dot on every finished session. Sessions waiting on an approval or a question stay marked until you answer.

## Git projects

| Action | macOS | Windows / Linux |
|---|---|---|
| Search draft models in a new Git session | Cmd+Shift+M | Ctrl+Shift+M |
| Choose where to work, or compare approaches, in a new Git session | Cmd+Shift+O | Ctrl+Shift+O |
| Open the session's folder, or the project, in your code editor | Cmd+Shift+E | Ctrl+Shift+E |
| Toggle changes beside the conversation | Cmd+Shift+D | Ctrl+Shift+D |
| Move between branches in Branch review | Option+↑ / Option+↓ | Alt+↑ / Alt+↓ |
| Find text or a file in a patch | Cmd+F | Ctrl+F |
| Find text in the terminal, with the cursor in it | Cmd+F | Ctrl+Shift+F |

## Tabs

Keep several sessions and pages open and switch between them with one click. Open a session in a tab from its row's **…** menu (**Open in new tab**), with **Cmd-click** (macOS) or **Ctrl-click** (Windows, Linux), or with a middle-click; add **Shift** to the click to switch to the new tab at once. The **+** at the end of the tabs opens Home in a new tab. A plain click in the sidebar still opens the session in the tab you are in. [Watch it (26 s)](https://coworkosapp.com/clips/tabs-for-sessions.mp4).

| Shortcut | macOS | Windows / Linux |
|---|---|---|
| Next or previous tab | Option+Cmd+Right / Option+Cmd+Left | Ctrl+PageDown / Ctrl+PageUp |
| Go to tab 1–8, or the last tab | Option+Cmd+1 … Option+Cmd+9 | Ctrl+Shift+1 … Ctrl+Shift+9 |
| Close tab | Option+Cmd+W | Ctrl+Shift+W |
| Back or forward within this tab in Sessions, Work or Library | Cmd+[ / Cmd+] | Alt+Left / Alt+Right |

In Work, press Down from search to reach results, Up or Down to browse, Right to inspect and Left to return. In Library, Down moves from search to the first result. In an empty session composer, Up edits the most recent queued message or reaches Reply, Copy, Fork and **…**, which holds Ask aside, Select text and the other answer actions. Escape returns to the composer from the action row. Ask aside opens a separate draft and leaves the current run alone.

- The tabs appear in the title bar once two or more are open; with one, the window looks as it always has.
- Opening something that is already open in a tab switches to that tab instead of opening it twice.
- Closing the tab in front switches to the tab to its right (or its left, for the last tab). The last tab can't be closed. A session that is archived or deleted loses its tab.
- Each tab has its own Back and Forward: they move through the places you visited in that tab, never into another tab's.
- A running session's tab shows a pulsing dot, and a session waiting on you shows a steady one, as in the sidebar.
- Open tabs and the one in front come back after a restart; sessions that no longer exist are left out.
- With the keyboard focus on a tab, Left and Right move between tabs, Enter opens one and Delete closes it.
- Cmd+W still closes the window on macOS; the tab keys use Option+Cmd so they never clash with the rail (Cmd+number), the sidebar's session keys (Ctrl or Alt+number) or the built-in browser's own tab keys.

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
- Turn the shortcut off in **Settings > Keyboard shortcuts > Capture the window in front with ⌘⇧2**. If another app already uses Cmd+Shift+2, CoWork can't register it.
- Windows and Linux don't have it yet.

## Dictating into any app (macOS)

Turn on **Settings > Keyboard shortcuts > Dictate into any app with ⌃⇧Space**. Then, in any app:

1. Put the cursor where the text should go and press **Control+Shift+Space**. A small pill at the bottom of the screen shows that CoWork is listening; the app you are in keeps the cursor.
2. Speak, then press **Control+Shift+Space** again (or click **Done** on the pill).
3. CoWork writes down what you said and pastes it where the cursor is, as one line.

- **Esc** cancels while CoWork is listening or writing down; nothing is pasted. Listening stops by itself after 3 minutes.
- Speech goes to the speech-to-text provider set up in **Settings > Voice** (OpenAI or Azure), whether or not voice mode is on. Without one, the pill says so. The text goes only to the app in front, never into a CoWork session.
- The first time, macOS asks for **Microphone** permission. Pasting needs **Accessibility** permission (System Settings > Privacy & Security > Accessibility); without it the text is put on the clipboard and the pill says to press Cmd+V.
- If you switch to another app while CoWork listens or writes down, nothing is pasted: the text is put on the clipboard and the pill says so.
- CoWork pastes by putting the text on the clipboard and pressing Cmd+V for you, then puts back what the clipboard held a moment before, unless something else was copied in between. A password manager's copied password is never put back, and the old contents aren't kept when they can't be held (a very large picture, for example); the dictated text then stays on the clipboard instead.
- If speech-to-text fails (a dropped connection, a provider error), the recording is kept for 15 seconds and the pill offers **Try again**, which sends it once more. It is kept in memory only and is gone once the pill closes, you cancel or you start a new dictation.
- With the setting on, a checklist under it shows what dictation needs: a speech-to-text provider, Microphone permission, Accessibility permission (to paste for you) and the shortcut itself, with **Allow** or **Open System Settings** for each missing part and **Check again**.
- **Vocabulary** in **Settings > Voice** lists names and words speech-to-text should get right (people, products, jargon), one per line. They are sent to OpenAI or Azure as its transcription hint, for dictation and every other recording.
- **Microphone** under the checklist picks the microphone to record from; **System default** follows the one macOS uses. It is the same setting as **Settings > Voice > Microphone**, used by the message box, dictation, voice tasks and the meeting recorder. If the picked microphone isn't connected, the system default is used until it is.
- If another app already uses Control+Shift+Space, CoWork can't register it, and the checklist says so. Windows and Linux don't have it yet.

## Starting or steering a session by voice (macOS)

Turn on **Settings > Keyboard shortcuts > Start or steer a session by voice with ⌃⇧Return**. Then, from any app:

1. Press **Control+Shift+Return**. The pill at the bottom of the screen listens and shows where your words will go: **To: New session**.
2. Say what you want done, then press **Control+Shift+Return** again (or click **Done**).
3. The pill shows what it heard for 3 seconds. **Send now** sends it at once; **Esc** or **×** cancels and nothing is sent.
4. A new session starts in the background, in the workspace you used most recently. The app you are in stays in front. The pill says **Started** with **Open**, which shows the session in CoWork. You get the usual alert when it finishes.

To steer a session that is already working, click the **To:** chip while the pill listens or shows your words. It steps through up to three sessions of yours that are working now, most recently active first, then back to **New session**. Your words go to that session as a message that steers it, like a message you send while the agent works, and the pill says **Sent to** with **Open**.

- Only sessions you started in CoWork, by typing or by voice, are offered. Sub-agents, bots, automations, channel sessions and Mission Board workers aren't, nor is a session waiting for you to answer a question or an approval: your words never read as that answer. If the session finished or started waiting in the meantime, nothing is sent and the pill offers **Try again**.
- What you say is sent without being read first, so audio playing nearby could put words in it. That's why the pill shows the words before sending them, and why a spoken request never counts as typed: it can't use the tools that change CoWork's own settings, persona, rules or check-ins. Type those requests instead. Everything else works under the session's usual access and approvals.
- Speech goes to the speech-to-text provider in **Settings > Voice**, whether or not voice mode is on, and never appears in the main window as you speak. Nothing is pasted and the clipboard isn't touched, so Accessibility permission isn't needed; Microphone permission is.
- If speech-to-text fails, the recording is kept in memory for 15 seconds and the pill offers **Try again**. If the session couldn't be started or the message couldn't be sent, the written-down words are kept for **Try again** instead, so you don't have to say them again.
- Dictation and voice tasks share the microphone and the pill, so one waits while the other is under way. A checklist under the setting shows whether the provider, the microphone and the shortcut are ready. If another app already uses Control+Shift+Return, CoWork can't register it, and the checklist says so. Windows and Linux don't have it yet.

## Talking to CoWork while it works in an app (macOS)

Turn on **Settings > Voice Mode > Live session**. Then, in the app you want help with, press **Control+Shift+L** and talk: CoWork answers out loud and works in that app while you watch. Press **Control+Shift+L** again, click **Stop** on the pill, or press **Esc twice** to end.

- You can change the shortcut in the same place. Escape, Control+Option+Space (macOS switches input sources with it) and CoWork's other voice and Quick task shortcuts can't be used.
- Escape is never taken from the app you are in; CoWork only notices two presses within a second.
- Dictation, voice tasks and live sessions share the microphone and the pill, so one waits while another is under way. A running live session can always be ended with its shortcut.
- If another app already uses the shortcut, CoWork can't register it, and the checklist under the setting says so. Windows and Linux don't have it.

See [Live session](live-session.md).

## Bringing back an earlier message

Press **Option+↑** (macOS) or **Alt+↑** (Windows, Linux) in the message box to bring back the last message you wrote. **↑** goes on to older ones and **↓** back to newer ones; below the newest, your draft returns.

- In a session, its own messages come first, then the first messages of other sessions in the project, then those of other projects. In a bot's conversation or a session on another computer, only that conversation's messages come back.
- Type a word first to get only the messages that contain it.
- Nothing is sent until you press **Enter**. Once you change the text, or move the cursor away from its end, the arrow keys move the cursor again.
- In an empty message box on Home, **↑** alone starts too. In a session it edits your latest waiting message, or moves to the actions of the last answer.
- Attached files don't come back, only the text. Messages that arrived through a chat channel are left out, since other people may have written them.

## Keeping a draft for later

Press **⌘S** (macOS) or **Ctrl+S** (Windows, Linux) in the message box, or click the bookmark, to set aside what you are writing and send something else first. It waits in a line above the message box.

- Press the shortcut again in the empty box, or click **Bring back**, to go on with it.
- If you have started another message, the two swap places. Nothing is overwritten.
- Attached files, mentions and a quoted answer go along. The model, mode and folder stay as they are in the box.
- Each session keeps one draft, and so does Home for each folder. On Home it follows you when you choose another folder, unless that folder has one already.
- It survives a restart and is removed after 30 days. **×** discards it, after asking.

## Sending while the agent works

While the agent is working, a message you send can go three ways ([watch it (28 s)](https://coworkosapp.com/clips/steer-while-it-works.mp4)):

- **Steer now**: the agent reads it at its next step, inside the run it is doing. This is what Enter does by default and what CoWork always did.
- **Send after this run**: it waits until the agent finishes, then starts a new turn with it. It shows on a line above the message box, marked **After this run**, and you can edit it there until it starts. In a session that runs in your own Claude Code, **Send now** beside it gives it to the running work after all.
- **Run in the background**: a new session starts from this conversation (everything said so far) and works on the message while this session keeps going. You stay where you are; a notice names the new session and **Open** takes you there. It is listed in the sidebar like any session, titled after this one with **(background)**.

| | macOS | Windows / Linux |
|---|---|---|
| Send the default way | Enter | Enter |
| Send the other way | Cmd+Enter | Ctrl+Enter |
| Run in the background | Cmd+Shift+Enter | Ctrl+Shift+Enter |

Pick which one Enter does in **Settings > General**. When the agent is idle both keys simply send. While it waits for an approval or an answer, Cmd+Enter still queues.

While the agent works, the empty message box names the other way: **⌘↵ to queue** (**Ctrl+Enter to queue** on Windows and Linux), or **to steer** when Enter is set to send after the run.

Until the agent reads it, a message that steers shows above the message box as **At the next step**, or **Sent, read after this step** in a Claude Code session. It goes ahead of messages that wait for the run; those start in the order you sent them.

A background session works in the same workspace folder with the same access as this one, so the two can change the same files at once; give them separate work. It takes text only: send attachments in this session, or remove them first. Slash commands always run here.

In the app served in a browser, a message sent while the agent works always steers, and there is no background send.

## Where the full list lives

The list in the app covers shortcuts for the app window, the composer, question cards, the built-in browser, the Inbox, the video player, the image viewer, presentations and the Live Canvas preview. Details for some of them:

- Built-in browser: [Browser workbench](browser-workbench.md)
- Live Canvas preview: [Live Canvas](live-canvas.md)
- Command menu keys: [Command menu](command-menu.md)

**Cmd+N** (new session) and **Cmd+,** (Settings) come from the macOS app menu and are listed on macOS only.

## Limits

- Only the shortcuts listed under [Changing a shortcut](#changing-a-shortcut) can be changed.
- None of these reach the app while the keyboard focus is inside a page in the built-in browser; that page's own browser shortcuts apply there.
- In the app served in a browser, the browser may keep some chords for itself (for example Alt+1–8 switches tabs in Chrome on Linux).
- While a dialog is open, only Cmd/Ctrl+K and Cmd/Ctrl+/ work, and only to switch the command menu.

## For developers

- `src/renderer/components/CommandMenu/keyboard-shortcuts.ts` holds the list and the chord checks. The list describes shortcuts handled elsewhere (App.tsx, SidebarRail.tsx, the composer, the browser, the app menu), so change it together with a handler.
- `src/renderer/components/CommandMenu/shortcut-overrides.ts` keeps the person's own keys in `localStorage` and holds `matchesShortcut`, the one check every changeable shortcut goes through, with its default keys. To make another shortcut changeable, add its id and default check there and call `matchesShortcut` in its handler. `shortcut-recording.ts` turns a key press into new keys and refuses the ones already used; `src/renderer/components/ShortcutSettings.tsx` is the page.
- `src/renderer/utils/session-navigation.ts` picks the next waiting session and the session at a position. The sidebar reports its session order through `onSessionOrderChange`, so long lists that draw only the visible rows still count correctly.

```bash
npx vitest run src/renderer/components/CommandMenu src/renderer/components/__tests__/shortcut-settings.test.tsx src/renderer/utils/__tests__/session-navigation.test.ts
```
