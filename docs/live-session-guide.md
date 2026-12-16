# Live session guide: examples and tips (macOS)

This guide walks you through using a live session day to day, with examples of what to say and what happens next. For every setting, limit and rule, see the [Live session reference](live-session.md).

A live session is a voice helper for **one app**. Bring that app to the front, press **Control+Shift+L**, and say what you want done there. CoWork does it without talking, then waits for your next request. Most things are done in the background, so your mouse stays yours. When a request needs your real mouse (a web page, a drag, a drawing, or another app), CoWork asks once before using it.

## Before your first session

1. Open **Settings > Voice Mode**, scroll to **Live session** and turn it on.
2. Work down the checklist until every row is ready:
   - **Microphone**, **Screen Recording** and **Accessibility** for CoWork;
   - a key for the voice model you picked (**Settings > AI Models**);
   - a reviewed price for that model (sessions can't start without one, so spending always has a cap);
   - the shortcut is registered.
3. Leave **Speak replies** off to start with. CoWork then works silently and shows its few replies in the pill, which is the fastest way to work.
4. Leave **Ask to use my mouse when needed** on if you want web pages, drags and drawing to work. Turn it off to keep every session in the background.

## Your first session, step by step

Try this in Notes, which works fully in the background:

1. Open Notes and click into a note, so Notes is the app in front.
2. Press **Control+Shift+L**. The pill appears at the bottom of the screen and shows **Listening · Notes**.
3. Say: _"Make a new note called Shopping with eggs, milk and bread on separate lines."_
4. Stop talking. The pill shows **Thinking**, then **Acting**, then **Done**. The new note is there. CoWork says nothing.
5. Say your next request, or end the session: press the shortcut again, click **Stop**, or press **Esc** twice.

While CoWork works, keep your hands still for a moment. If you type, click or move the mouse in that app, CoWork pauses (the pill shows **Paused**) and carries on once you stop.

## What to say: examples

Speak the way you would to someone sitting next to you. Name the result, not the clicks; CoWork works out the steps.

### Done in the background (your mouse is never used)

These work through the app's buttons, fields and menus, the same way screen readers work:

| App                            | Say                                                     | What happens                                                    |
| ------------------------------ | ------------------------------------------------------- | --------------------------------------------------------------- |
| Notes                          | "Add 'call the plumber' to the bottom of this note."    | Types the line at the end of the open note.                     |
| Mail                           | "Reply to this saying I'll be there at 3, and send it." | Writes the reply, then shows **Do it / Cancel** before sending. |
| Calendar (the app)             | "Move my 2 pm to 4."                                    | Opens the event and changes the time.                           |
| Reminders                      | "Mark the first three as done."                         | Ticks them one after the other in one go.                       |
| Settings screens inside an app | "Turn on dark mode for this app."                       | Finds the switch by its label and turns it on.                  |
| Any app                        | "Scroll down to the bottom."                            | Scrolls the window, without moving your pointer.                |
| Any app                        | "What does the red badge say?"                          | Answers in the pill (or aloud with **Speak replies**).          |

Several actions in one request are done in one go, in order. If one of them can't be done, CoWork stops there and looks at the window again before deciding what to do next.

### Needs your mouse (CoWork asks first)

Some things can't be done in the background:

- clicks inside web pages in a browser;
- clickable blocks that aren't real buttons (a calendar event in a web app, a custom drop-down list);
- dragging, drawing and resizing;
- canvas-style screens, such as a spreadsheet's cell grid.

The first time a request needs one of these, the pill asks **Let CoWork use your mouse and keyboard for this session?** with **Allow for this session** and **Deny**.

| App                    | Say                                                    | What happens after **Allow for this session**                                        |
| ---------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Chrome, a mail web app | "Click Send."                                          | The pointer moves to Send and clicks it. A send still asks **Do it / Cancel** first. |
| Chrome, a web calendar | "Open the Design review meeting and save it."          | Clicks the event block, then Save in the dialog.                                     |
| Chrome, a sign-up form | "Pick Canada as the country."                          | Opens the custom list, scrolls to Canada and picks it.                               |
| A drawing web app      | "Draw a line from the top left to the middle."         | Presses, drags through the points and releases.                                      |
| Any app                | "Drag this card to the Done column."                   | Drags the card with your real pointer.                                               |
| Any app                | "Make this window's sidebar wider."                    | Drags the divider.                                                                   |
| Safari, a recipe page  | "Put these ingredients in Reminders."                  | Reads the page, opens Reminders, then adds one reminder per ingredient there.        |
| Notes                  | "Open Calendar and add lunch with Sam on Friday at 1." | Moves to Calendar and adds the event; the session now works in Calendar.             |

Before each pointer action a blue dot marks where CoWork is about to click, so you can follow it.

After **Allow for this session**:

- Buttons and fields CoWork can reach in the background still go that way, so your pointer moves only when it has to.
- The answer counts until the session ends. The next session asks again.
- The card is never answered by voice and is never "always allowed".

After **Deny**, the session stays in the background and doesn't ask again. CoWork still tries clicks and drags in the background, which many web pages ignore; it tells you in the pill when something didn't work.

### Things that ask before doing them

CoWork shows **Do it / Cancel** before anything that is hard to undo, whether or not it has your mouse:

- _"Send it."_, _"Post this."_, _"Delete these three emails."_, _"Buy it."_
- pressing Return where it would submit something (the card shows what would be submitted);
- Command-Return, Command-Delete, Command-Q and Command-Shift-D;
- pressing a control with no label;
- anything except scrolling in a terminal or code editor.

An amber ring labelled **Waiting for you** marks the element CoWork means while the card waits. Click **Do it** to go ahead or **Cancel** to stop; your voice never answers these cards.

### Suggesting work for later

Say _"Remind me to follow this up next week"_ or _"Turn this thread into a task"_. CoWork doesn't start it; the pill shows a card with **Open in CoWork** and **Dismiss**. **Open in CoWork** opens the session's record in the main window, where you can read the suggestion in full and start it.

## When you use the computer at the same time

Your keyboard and mouse always win.

- **Before an action**, CoWork waits until your keyboard and mouse have been still for a moment (800 ms by default).
- **If you move or click while it acts**, it stops at once and the pill shows **Paused**. Once you have been still for a moment:
  - if nothing had been sent yet, it carries on with the same action;
  - if you stopped it part way, such as during a drag, it lets go of the mouse button, looks at the window again and decides from what it sees. It never repeats a half-done action.
- **Its own clicks and keys** never count as yours, so they don't pause it, and its Escape presses never end the session.

To take over for good, end the session: press **Esc** twice, click **Stop** or press the shortcut again.

## What CoWork won't do with your mouse

Even with **Allow for this session**:

- It works only in the app the session works in, and moves to another app only when a request needs it. It won't click where another window, a dialog, a menu or the Dock covers that app; the pill says _Something else is over that point, so nothing was done_.
- It types only while the session's app is in front.
- It never clicks or types with your mouse in password managers, Keychain Access, System Settings and other system apps, terminals and code editors, Finder, Screen Sharing, or CoWork itself.
- It doesn't use copy, paste or cut shortcuts, or global shortcuts.
- A drag lasts at most about 9 seconds, and the mouse button is always released at the end, even if CoWork is stopped.

## Tips for good results

- **Bring the right window to the front first.** The session starts in the app that was in front when you pressed the shortcut. With your mouse allowed, name another app in a request ("...in Reminders") to move there.
- **Say the visible label.** _"Click Save draft"_ works better than _"Click the second button"_.
- **One goal per request.** _"Fill in the name and email, then stop"_ lets you check before sending.
- **Keep the target visible.** In a browser, CoWork can scroll, but points far outside the window can't be reached with the mouse; say _"scroll down to the country field"_ first if needed.
- **Pause to correct it.** Move the mouse to pause, then say what to change.

## Troubleshooting

| What you see                                        | Why                                                                                 | What to do                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The shortcut does nothing                           | Live session is off, a checklist row isn't ready, or the app in front can't be used | Open **Settings > Voice Mode > Live session** and check the list.     |
| _Something else is over that point_                 | A dialog, popover, another window or the Dock covers the spot                       | Close or move what's on top, then ask again.                          |
| _You used the computer, so CoWork stopped part way_ | You moved or clicked during an action                                               | Nothing was repeated. Say the request again if it isn't finished.     |
| A web page click "does nothing"                     | The session is in the background only (you chose **Deny**, or the setting is off)   | Start a new session and choose **Allow for this session** when asked. |
| The pill stays on **Paused**                        | Your pointer or keyboard is still in use                                            | Take your hands off for a second.                                     |
| The session ended by itself                         | Quiet for the idle time, the window closed, or a spending or time cap was reached   | Start a new one. Limits are in settings.                              |
| Spend says **not fully tracked**                    | A quick check ran on a model without a known price                                  | Pick **Local rules** or a priced model for quick checks.              |

## Privacy at a glance

- No audio is kept. The session's record lists what was said, every action and its result, approvals and the cost.
- Typed text is never recorded: the record says "Typed 24 characters", not the text. A click with your mouse records the point, not a picture.
- What leaves your Mac depends on the voice model; see [Choosing the models](live-session.md#choosing-the-models).

## Related

- [Live session reference](live-session.md): every setting, limit and rule.
- [Background app control](local-background-app-control.md): how background actions and the real-pointer route work.
- [Computer use](computer-use.md): full desktop control for tasks you type.
