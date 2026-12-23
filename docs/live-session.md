# Live session (macOS)

A live session lets you talk to CoWork while it works in one app on your Mac. You press a shortcut in the app you want help with, say what you want, and CoWork does it in that app: it sees the app's window, clicks and types, then waits for your next request. It works without talking. It replies only to answer a question you asked, to ask you back, or to say that something failed, and the reply shows in the pill (or is spoken, with **Speak replies** on). Your own keyboard and mouse always come first.

Live session is off until you turn it on, and it runs on macOS only. New to it? Start with the [Live session guide](live-session-guide.md), which walks through a first session and gives examples of what to say.

## Turning it on

Open **Settings > Voice Mode** and scroll to **Live session**. Turn it on, then work through the checklist under it:

- **Microphone**, **Screen Recording** and **Accessibility** for CoWork. Each row that isn't ready has **Open System Settings**.
- **Voice model key**: a key for the voice model you picked, added in **Settings > AI Models**.
- **Voice model price**: CoWork caps spending only for models it has a reviewed price for. A model without one can't start a session.
- **Quick-check key**, when the quick checks use a model rather than **Local rules**.
- **Shortcut**: whether it is registered. If another app holds it, pick another.
- **Spent so far**, against the cap for all sessions.

The microphone menu under the checklist is the same one dictation and voice tasks use.

## Starting and ending a session

1. Click into the app you want help with, so it is the app in front. Password managers, Keychain Access and System Settings can't be used: a session doesn't start there.
2. Press **Control+Shift+L** (or the shortcut you chose). A pill at the bottom of the screen shows that CoWork is listening and which app it works in.
3. Say what you want. CoWork does it at once and doesn't describe what it is doing; the pill shows **Done** for a moment when it has finished. With **Speak replies** on, start talking over a spoken reply and it stops to listen.

A session ends when you:

- press the shortcut again,
- click **Stop** on the pill,
- press **Esc twice** within a second, in any app,
- stay quiet, with nothing happening, for the idle time in settings (2 minutes by default),
- or reach the session's spending or minutes cap.

It also ends when the app's window closes. A window that is missing from the window list for one check (about half a second) and back on the next, as can happen while a browser shows a date picker, doesn't end it.

Escape is never taken from the app you are in: CoWork notices two presses without stopping them from reaching the app.

Each session is recorded as a session in CoWork, named after the app, with what was said, every action and its result, approvals and the cost. No audio is stored, and neither is anything CoWork typed: the record says "Typed 24 characters" or "Pressed a key", never the text or the keys. The record is closed when the session ends; you can't send it a follow-up, resume it or fork it. Start a new task instead.

## The pill

The pill shows:

- what CoWork is doing: **Listening**, **Thinking**, **Speaking** (with **Speak replies** on), **Acting**, **Done** (for a moment after a request), **Paused** or **Waiting for you**;
- the app it works in;
- what you said last, or CoWork's latest reply;
- what the session has cost so far, against its cap, and **not fully tracked** when some of it couldn't be counted (a quick check or `look` on a model without a known price);
- **Stop**, and the reminder **Esc twice to stop**.

Questions for you appear as a card above the pill, answered only with a click:

| Card | Buttons |
| --- | --- |
| CoWork needs your permission for an action it is taking in this session, for example in another app | **Allow for this session** / **Deny** |
| An action that is hard to undo, such as sending, deleting, buying or posting | **Do it** / **Cancel** |
| CoWork suggests a separate piece of work for later | **Open in CoWork** / **Dismiss** |

Speech never answers these cards, so nothing said in the room (or by the app) can approve an action. **Always allow** for an app is offered only in the main CoWork window. Before an action, and while a **Do it** card waits, a ring on screen shows the element CoWork means. A **Do it** card for Return shows what it would submit: the focused field and its text, on the card only.

The pill shows only approvals for the session's own actions; anything else waiting on you stays in the main window. One card shows at a time, and a newer one waits until you answer or dismiss the one on screen. A new card's buttons stay inactive for a moment after it appears, so a click meant for something else can't answer it.

A suggested task is never started from the pill. **Open in CoWork** opens the session's record, where the suggestion shows in full as a **Suggested task** card; read it and start it there. The started task runs with your usual access limits, without the extra tools a task you typed yourself may get, and it is marked as coming from content CoWork read on screen.

The pill and the ring never take focus: the app you are in keeps the keyboard.

## How CoWork works through a request

When you finish speaking, CoWork reads the app's window and gives it to the voice model with your request, so the model can act straight away instead of looking first. When it knows several actions, it does them in one go: each is checked, and asked about when it needs to be, exactly as on its own. It stops at the first one that can't be done or that you cancel, and continues from what the window shows then.

## Your keyboard and mouse come first

CoWork works in the app through Accessibility and input aimed at that app alone, the same way as [background app control](local-background-app-control.md). Until you let it use your mouse, it never moves your pointer or types into another app.

The app you are talking about is usually the app in front, so CoWork acts there only after your keyboard and mouse have been still for a moment: **Wait for your keyboard and mouse to be still for** in settings, 800 ms by default (300 to 5000 ms). If you type, click or scroll while an action is under way, CoWork stops, looks at the screen again and doesn't repeat the action; moving the pointer does that only during a click, scroll or drag. Between actions, any use of the app, moving the pointer included, pauses CoWork: the pill shows **Paused** until you stop, and CoWork looks at the window again before it acts. After a pointer move it carries on with the same control if it is still in the same place; after a click or a key, or if the control moved, it decides again from what it now sees.

## Letting CoWork use your mouse

Some things can't be done in the background: clicks and drags in web pages, clickable blocks that aren't buttons (a calendar event, a custom list), drawing, and canvases such as a Numbers table. The first time a request needs one of them, the pill asks **Let CoWork use your mouse and keyboard for this session?** Your answer counts for the rest of the session. It is never always allowed, and only your click answers it, not your voice.

- **Allow for this session**: CoWork clicks, scrolls and drags with your real pointer from then on. Buttons and fields it can reach in the background still go that way. A button with no background route is clicked at its centre.
- **Deny**: CoWork stays in the background for the rest of the session and doesn't ask again. Drags and clicks are sent to the app in the background, which many web pages ignore.

While CoWork has your mouse, it waits for your keyboard and mouse to be still before each action, as above, and checks for your input before every event it sends. The moment you move or click the mouse, or press a key, it stops: the pill shows **Paused**. If nothing had been sent yet, it carries on with the same action once you have been still, provided the window hasn't moved. If you stopped it part way through, a drag for example, it releases the mouse button, looks at the window again and decides from what it sees; it never repeats the action. CoWork's own clicks and key presses never count as yours, so they don't pause it, and its Escape key never counts toward ending the session.

Before each click, scroll or drag with your pointer, a blue dot marks the point for a moment, so you can see where CoWork is about to act. While a **Do it** card waits, the element it is about gets an amber ring labelled **Waiting for you**. Neither one takes clicks or focus.

With your mouse, CoWork still works only in the app the session works in. It doesn't click where another window, a dialog or the Dock covers that app, and it types only while that app is in front. It never clicks or types with your mouse in password managers, Keychain Access, System Settings and other system apps, terminals and code editors, Finder, Screen Sharing, or CoWork itself. Each session asks again: an earlier Allow for this session never carries over.

### Working across apps

With your mouse allowed, a request can move the session to another app: *"Put these ingredients in Reminders"* while you are in a browser, for example. CoWork brings that app to the front (opening it if it isn't running) and works in its front window from then on: the pill shows the new app's name, and the session watches and acts in that window only. The first time a request needs another app counts as needing your mouse, so the pill asks first if you haven't allowed it yet. CoWork never opens the apps it never works in (listed above). It sees only the window of the app it works in, never the rest of your screen.

When **Ask to use my mouse when needed** is off, or you chose **Deny**, a session stays in the app it started in; start a new session in the other app.

Turn **Ask to use my mouse when needed** off in settings to keep every session in the background.

## Choosing the models

**Voice model** is the model you talk to. It hears you, sees the app's window and decides what to do.

| Choice | How it sees the window | What leaves this Mac |
| --- | --- | --- |
| OpenAI Realtime | Pictures of the window when you speak and after each action | Your voice and pictures of the window, to OpenAI |
| Azure OpenAI Realtime | Pictures of the window | Your voice and pictures of the window, to your Azure OpenAI resource |
| xAI Grok Voice | No pictures; it asks for a description of the window when it needs one | Your voice, and those descriptions as text, to xAI |
| Gemini Live | A low-rate video of the window while you speak or it acts | Your voice and the video, to Google |
| Any CoWork model (voice pipeline) | The latest picture with each turn | Your voice to your speech-to-text provider, pictures to the model you pick, replies through your text-to-speech provider. With local models, nothing leaves this Mac. |

You can set the model id and voice for each provider; empty means the provider's default.

**Speak replies** is off by default: CoWork works silently and shows its few replies in the pill. Turn it on to hear them in the voice you chose. With it off, OpenAI and Azure OpenAI answer in text alone. xAI Grok Voice and Gemini Live always answer in audio, so their replies are still made (and billed) as audio, just not played; the pill shows what they said. The voice pipeline skips text-to-speech.

**Quick checks** answer small yes-or-no questions during a session: was that speech meant for CoWork, did the last action do what it should, and is the next action risky.

| Choice | What leaves this Mac |
| --- | --- |
| Local rules (default) | Nothing |
| OpenAI Decisions | Each question, your recent words and a picture of the window, to OpenAI |
| TypeSafe Jev | The same, to TypeSafe or to OpenRouter, depending on the route |
| Gemini | The same, to Google |
| Any CoWork model | The same, to the model you pick |

Quick checks can only make CoWork more careful, for example by asking you before an action. They never allow anything on their own: an action CoWork's own rules ask about is always asked about, whatever the quick check says, and a quick check that fails leaves the decision to those rules.

The TypeSafe key is stored encrypted on this Mac and is never shown again; a vault reference (`op://`, `bws://` or `bw://`) works too. The OpenRouter route uses your OpenRouter key from **Settings > AI Models**.

**Ignore speech not meant for CoWork** holds each reply until the quick check says you were talking to CoWork rather than to someone in the room. Replies start a little later with it on.

## Spending and limits

| Setting | Default | Range |
| --- | --- | --- |
| Spending per session | $2.00 | $0.10 to $100 |
| Minutes per session | 15 | 1 to 120 |
| Spending in all | $20.00 | $0 to $10,000 |
| End after this many quiet seconds | 120 | 30 to 900 |
| Wait for your keyboard and mouse to be still for | 800 ms | 300 to 5000 ms |

Before the model may answer, CoWork sets aside the most that answer could cost and settles it with the usage the provider reports. The pill shows what has been spent; amounts set aside for answers still running aren't in it until they settle. If a provider reports nothing, the amount set aside stays charged. An answer the provider gives after the cap was reached is still recorded. A session ends when it reaches its cap, and no new session starts once spending in all reaches its cap. A model without a current reviewed price can't start a session, so spending is never uncapped.

Quick checks on a model count toward the session too, priced with CoWork's own model prices: each sets aside the most it could cost and is settled with the usage reported; one that reports none stays charged in full. A quick check on a model CoWork has no price for (TypeSafe's own route always) still runs, and the pill then says spend is **not fully tracked**.

## What CoWork may do in a session

A live session uses the same rules as any other CoWork session:

- Every action goes through the background app tool and its checks, including your access profile, approvals and always-allowed apps.
- Working in an app for the first time asks for your permission, unless the app is always allowed.
- Secure text fields, controls that changed since CoWork last looked, and an outcome CoWork can't confirm are refused; it looks again instead of repeating an action.
- CoWork asks before sending, deleting, buying, posting and similar actions, before pressing a control with no label or a row or container, and before Return, Command-Return, Command-Delete, Command-Shift-D (sends mail) and Command-Q (quits the app).
- In terminals and code editors, every action but scrolling is asked about, since typing there can run commands.
- Other tools, such as the shell or files, aren't available in a live session.

## Settings reference

All of these are under **Settings > Voice Mode > Live session** and are saved encrypted on this Mac.

- **Live session**: on or off (off by default).
- **Shortcut**: click it and press the new keys. It needs two of Control, Option and Command, or one of them with Shift; a function key may use one. Escape can't be used, and neither can Control+Option+Space (macOS switches keyboard input sources with it) or CoWork's dictation, voice task and Quick task shortcuts.
- **Voice model**, **Model**, **Voice**, and the model that sees the window for the voice pipeline.
- **Quick checks**, **Route** and **TypeSafe key** for TypeSafe Jev, and **Quick-check model**.
- **Speak replies** (off by default).
- **Ask to use my mouse when needed** (on by default). Also lets a session move to another app.
- **Ignore speech not meant for CoWork**.
- **Limits** and **Wait for your keyboard and mouse to be still for**.

## For developers

- `src/electron/live-session/`: the session controller behind `LiveSessionHost` (`host.ts`, created through `createLiveSessionHost` in `index.ts`), voice model adapters, quick-check deciders, the price table and budget ledger, and `live-watch.ts` (window frames, input activity and Esc twice from the helper).
- `src/electron/live-session/pill/`: the pill window (`live-pill-window.ts`, the `LivePillBridge`), its page (`live-pill-html.ts`), its preload and the highlight ring. The pill is a non-focusable floating panel in its own in-memory session (`cowork-live-pill`) that may use the microphone (audio only) and has no network (`connect-src 'none'`, and its session cancels any http, https, ws or wss request). Its sandboxed preload hands the page one `MessagePort`; main validates every message from it with zod: microphone PCM16 within a size cap, played milliseconds for replies main sent, and button ids. Free text, prompt ids and task ids never come from the page; main gives each card a sequence number and accepts one answer to the card on screen. Microphone audio is captured with an AudioWorklet and resampled with a windowed-sinc filter to the model's rate; replies play through Web Audio, and the page reports how much of each was actually heard so an interrupted reply is cut where you stopped hearing it.
- `src/electron/live-session/settings/`: the encrypted `live-session` settings category. Numbers are clamped to `LIVE_SESSION_LIMITS` and unknown ids fall back to the defaults. The TypeSafe key never reaches the renderer (`hasTypesafeApiKey` only).
- `src/electron/live-session/live-session-shortcut.ts`: the global shortcut, registered from `TrayManager` only while Live session is on. Dictation, voice tasks and live sessions don't run at once.
- `src/electron/ipc/live-session-handlers.ts`: `liveSession:*` IPC for the settings screen, from the main window only, with zod validation and rate limits. Starting takes no arguments: the session works in the app in front.
- Background control: the helper's `liveIdleMs` allowance; see [Background app control](local-background-app-control.md#live-session-allowance). The allowance is bound to the session's own tool registry, not to its task id: `LiveTaskRegistry.register` returns an unforgeable `LiveSessionCapability` that the controller attaches to its own `ToolRegistry` (`attachLiveSession`), and `liveIdleMsFor` requires it along with the exact process and window. A registry the daemon builds for the same task id gets no allowance. Approvals raised while the controller's own `native_app` call waits are marked on the capability, and only those reach the pill.
- Speed: with **Speak replies** off, `LiveSessionConfig.outputAudio` is false. OpenAI and Azure sessions then ask for `output_modalities: ["text"]` and turn `response.output_text.*` into captions; xAI and Gemini keep audio, which the controller drops. Adapters with `capabilities.preloadContext` (OpenAI, Azure, the voice pipeline) hold every turn: on `user_turn_ended` the controller reads the window (at most 400 ms, on the tool chain) and adds the compact view and a new frame with `addContext()` before `releaseResponse()`; only the latest context item is kept. The `steps` tool runs up to 40 single actions in order, resolving later element ids by identity in the view the previous step read back. `press` and `set_text` (alone or as steps) name their element by the label the view shows, by id, or both; a label must match exactly one listed element (ignoring case), and an action named by label alone may read the window first when there is no current view. A live action's readback in `native_app` skips the screenshot. The compact view leaves out the window, layout containers and rows with nothing to do or read.
- `controller/risk-rules.ts`: deterministic confirmation rules (labels, keys, typed text, app categories from `computer-use/always-allowed-apps.ts`) and the record-only action descriptions. A flagged action is always confirmed; a quick check may only add a confirmation.
- The session's task carries `agentConfig.liveSession`: startup recovery closes it, and the daemon refuses `startTask`, `sendMessage`, `resumeTask`, forks, durable-wait resumes and watchdog recovery or requeueing for it. It also carries an untrusted `app-window://<bundle id>` source in `initialUntrustedSources`, which suggested tasks (`TaskProposalService`) inherit.
- Decider requests refuse redirects (`redirect: "error"`). Gemini Live keeps the key in the `key` query parameter, the only form its WebSocket guide documents; the socket refuses redirects and never logs its URL.
