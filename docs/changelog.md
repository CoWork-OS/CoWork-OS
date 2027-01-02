# Changelog

All notable changes to CoWork OS will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Choose the model of a scheduled task.** The editor under **Settings > Automations > Scheduled Tasks** has a **Model** choice with an optional effort, and an agent can set it when you ask, as in "run this every morning on Haiku". If that model's provider isn't connected when a run is due, the run doesn't start and the task asks for your attention, instead of using another model. See [Task Automations](task-automations.md#schedule-presets).

### Fixed

- **Arabic, Hebrew, Persian and Urdu read from right to left** in answers, messages, lists, quotes, tables, Markdown files and session titles, and while you write. Code and file paths stay left to right, and so does an English sentence that only quotes one of these languages. Before, everything was laid out from the left, with the punctuation on the wrong side.
- **Remote connectors can be added by their address alone.** Under **Remote (OAuth)**, a client ID is needed only if the provider gave you one. CoWork OS registers itself with the server, and it can now also sign in to servers that don't register apps but read an app's public description.
- **The image viewer stops at the first and last image** of a set. Before, the arrows and the left and right keys went round to the other end. The arrow with nothing on its side is now dimmed.
- **Repositories cloned through an SSH alias** are recognized as GitHub or GitLab. If you keep two accounts apart with a `Host` in your SSH config, such as `git@github-work:acme/widgets.git`, the project now appears in **Work**, and a pull request finds its checkout. Before, only names such as `github.com-work` worked, and only in **Work**.
- **A slow disk stops fewer connector calls.** CoWork OS saves a record of each call before it sends it, and refuses the call with "Pause journal timed out" when saving takes longer than half a second. Saving now waits for the disk once instead of about four times.
- **Exporting a profile no longer disturbs its open databases.** After an export, another CoWork OS process on the same profile, such as a `cowork` command, could miss what the app saved next. The export now also holds each database as it was at one moment.
- **A message you send is shown.** If you had scrolled up in a long session, the view stayed there after sending, and you saw neither your message nor the answer. Now it goes to the end and follows the answer. A message that waits for the running turn leaves you where you are, and so does a message that couldn't be sent.
- **Automated Tasks Model** under **Settings > AI & Models > Profile-Based Routing** was saved but had no effect. Scheduled, heartbeat and other automated tasks now use it, unless the task or its agent has its own model. If you chose one earlier, those tasks start using it.
- **Profile-Based Routing** under **Settings > AI & Models** now does what it says: the strong model plans and verifies, the cheap model carries out the steps. Before, tasks used the selected model for everything. Nothing changes while both are the same model, or for a session, task or agent with its own model. If you turned it on earlier with two different models, your sessions start using both, and the model menu shows them.

## [0.5.71]

See [Release Notes 0.5.71](release-notes-0.5.71.md) for highlights and upgrade notes.

### Added

- **Images, video, speech and transcripts in [Studio](studio.md#create-images-video-and-speech).** Write a brief in the project's channel, choose **Media**, and one agent makes it with your own account. Sign in to **fal.ai** for images, video and audio, or to **ElevenLabs Cloud** for narration, transcripts, images and video. With a Gemini API key it makes images, video and speech with **Google Gemini**, and asks you before each one. The results are saved in the project. It works with agents that run a model from your providers, not with Claude Code, Codex or agents on a server. What you make can cost credits at the provider. **Muse** is there as an experiment through musectl, an unofficial local server, with generating turned off until you change its settings.
- **Answer your crew on the project page.** When an agent of a Studio project needs your permission or asks you something, its card appears under the tabs, whichever tab is open. Before, the page only said **Needs you**, and the buttons were in the agent's own session. See [The crew](studio.md#the-crew).
- **Start a [Studio](studio.md#start-a-project) project from one sentence.** **New project** asks what you want to get done. **Start** makes the folder and the project and adds one agent, **@lead**, that plans the work and begins. The folder, the model, the type and the full form are behind **Options**.
- **Paste pictures into a Studio channel.** Up to five go along with a message, and agents on this computer can open them. Agents on a server can't, and the message box says so. See [The channel](studio.md#the-channel).
- **Let messages start agents on your plans.** In a [Studio](studio.md#let-messages-start-agents-on-your-plans) project, messages between agents can now start Claude Code, Codex, agents you added and models on a plan by themselves, so nobody waits for **Hand over**. Turn on **Messages start agents on your plans** on the **Crew** page. It is off by default, set for each project, and limited to 12 starts an hour for each agent; **Pause crew** holds it.
- **The channel in [Studio](studio.md#the-channel) can be resized.** Drag its left edge, or focus the edge and use the arrow keys. Double-click goes back to the normal width. CoWork OS remembers the width you choose.
- **Watch a shot that has no frames folder**, such as the soundtrack of a film. Its newest version plays on the **Shots** tab, with the older ones listed below it. See [Shots](studio.md#shots).
- **[Let a session rent a GPU](cloud-gpu.md#let-a-session-rent-a-machine)**: say "rent a Lambda GPU for this render" and the agent compares the prices of your Lambda, Runpod or Shadeform account, estimates time and cost, and asks you with a budget. After your yes it rents the machine, works there, downloads the result, ends the machine and tells you what it cost. It asks every time, also in Full access, and CoWork OS ends the machine at the budget. You can attach a Lambda disk you already have, and choose one of your own SSH keys under **Studio > Machines > Clouds**.
- **A new address for a server that was replaced.** When a machine in Studio doesn't answer, **New address…** lists the machines running in your Lambda, Shadeform and Runpod accounts, and one click moves the entry to the one you choose. You can also paste the address or the whole `ssh` command. See [When a server you added is replaced](studio.md#when-a-server-you-added-is-replaced).
- **Start a session from inside another one.** Write "open a new session and write the release notes", and the agent starts it at once with what it needs to know. A card in the conversation shows how it is going, and the sidebar lists it under the session it came from. Only you can ask for it, and it never gets more access than the first session. See [Child sessions](child-sessions.md).
- **Your own coding agents can use your connectors and skills.** Turn it on for Claude Code, or for each agent you added. CoWork OS checks every connector call against your rules and asks you before one that changes something. The agent never sees a connector's sign-in. Off until you turn it on. See [Your connectors and skills](claude-code-runtime.md#your-connectors-and-skills).
- **Go on with another agent when a plan's limit stops a session.** The card about the limit now offers **Continue with…**, where you choose another agent or model and see what goes along before you approve it.
- **[Runpod and Shadeform connectors](cloud-gpu.md#runpod-and-shadeform-connectors)**: the agent can compare prices, read billing and manage machines in your account there. Every call that can change your account asks each time, and is refused in Full access. CoWork OS sets no budget for what such a connector starts.
- **TrustedRouter** and **Nodecode** are among the [model providers](providers.md). Each needs your own API key.
- The **unbroker** skill can look up data brokers registered in Oregon and Texas, from a dated copy of their registers.
- **See who is waiting behind an agent**: when someone else starts a session from a chat, such as Slack or email, its approvals and questions say who asked, as in **Asked by Dana on Slack**, and come before others of the same kind. The name comes from the chat, not from the agent, and stays with the work when a helper takes part of it or you continue it with another agent. If you write to CoWork OS from your own account there, set **Your Account on This Channel** in that channel's settings, so your own messages aren't listed as someone else's.
- **[Skill suggestions](skill-suggestions.md)**: after you correct the agent, or ask for the same kind of work three times, it offers what it learned as a skill draft under its answer. Read the whole draft, then **Save**, **Edit** or choose **Not now**. Nothing is saved without your click, and text from quoted messages or attached files never counts as a correction. It uses one extra model request and can be turned off in **Settings > Skills**. The template drafts that earlier versions wrote unseen are no longer made or listed.
- **[Run a model on this computer](providers.md#run-a-model-on-this-computer)**: on a Mac with Apple silicon and 16 GB of memory or more, CoWork OS downloads a model that fits your computer, runs it and selects it, with one button on the first screen or in **Settings > AI & Models**. No account, API key or other program is needed. You can pause and resume the download, choose another model under **Options**, and remove it again. The model leaves memory after 15 minutes without a request. Only models that passed CoWork OS's own tool-use test are offered.
- **GitLab merge requests** work like GitHub pull requests, for projects on gitlab.com. **Work** lists the open ones, a session shows the status of those it opened, and you can watch, read, review and merge them in CoWork. It uses your own `glab` sign-in: install the GitLab CLI and run `glab auth login --hostname gitlab.com`. GitLab issues and self-managed servers are not covered yet. See [GitLab merge requests](pull-request-review.md#gitlab-merge-requests).
- **Codex runs directly, also with Ask for approval.** CoWork uses the `codex` command you installed, with its own sign-in and models. The separate adapter is no longer needed; if you added it, it keeps working. With **Ask for approval**, Codex asks you before every change and before a command goes online, whatever its own settings allow. It can still read files without asking, and its web search, hooks, plugins and helpers are off then. If you saved commands in Codex to always allow, it needs Full access, and CoWork names the file. Your first task on the start page can run in Codex too. See [Ask for approval with Codex](connected-agents.md#ask-for-approval-with-codex).
- **OpenCode works with Ask for approval.** CoWork starts it so that it asks you before every command, change, web page and tool of its servers, whatever its own settings allow. Before, it needed Full access. The agents other than Codex and OpenCode still do, because they can't be made to ask reliably. OpenCode runs outside CoWork's sandbox either way. It needs OpenCode 1.18 or a later 1.x, or 2.7 or later. See [Ask for approval with OpenCode](connected-agents.md#ask-for-approval-with-opencode).
- **Computer use on Linux.** The agent can work in your own desktop apps in the `.deb` and `.rpm` version, with the same approval card as on macOS and Windows. On Linux it asks once per app and task, before the first look at the app. In an X11 session it can click, type, press keys, scroll and drag. A Wayland session allows only buttons, menus and text fields, and only on desktops that give out window pictures. GNOME and KDE Plasma don't, so they need an X11 session. CoWork OS says so instead of reporting an action the desktop dropped. **Settings > Tools & Integrations > Built-in Tools > Computer use** shows what works on your desktop and what is missing. See [Linux behavior](computer-use.md#linux-behavior).
- **Undo works for your own agents.** When Claude Code, Codex or OpenCode changed files in a turn, its last line now offers **Review** and **Undo**, as with CoWork's own agent. A turn that only deleted files has it too. What commands changed stays as it is, and CoWork says so before you confirm. See [Undo what an agent changed](connected-agents.md#undo-what-an-agent-changed).
- **Write to Codex while it works.** Your message joins the running turn, and Codex reads it as soon as it can, also while a command still runs. **⌘Enter** keeps it for after the run. See [Write to Codex while it works](connected-agents.md#write-to-codex-while-it-works).
- **Plan first in Claude Code and Codex.** Choose **Plan** instead of **Do**, also on the start page. The program looks around, asks you questions and shows a plan, and changes nothing, also with Full access. Write what should be different, or choose **Start the work**. CoWork OS's own sessions in **Plan** have the same button. See [Ask, Do and Plan](interaction-modes.md#plan).
- **Codex's plan limits** show beside the message box, in the model menu and in Settings, with when each one resets. The message box also shows how full the conversation is, for Codex, OpenCode and other agents that report it.
- **[Run your project's app](run-your-app.md) with one click.** **Run**, beside the session's title, starts the project's `dev` or `start` script in that session's checkout and opens the page beside the conversation. It uses the package manager of the project and offers to install missing packages. If the app doesn't start, you see its output and can hand it to the agent. It replaces **Local preview** in the files panel.
- **Tick off the files you have read.** **Viewed** folds a file in **Diff**, Branch review and pull requests, and a count shows how far you are. When the file changes later, the tick goes and **Changed since** shows that it needs another look. The name of a file now stays in view while you scroll through it. See [Read changes beside the conversation](worktrees.md#read-changes-beside-the-conversation).
- **Find text in the terminal.** Press **⌘F**, or **Ctrl+Shift+F** on Windows and Linux, with the cursor in the terminal, or click the magnifier. It starts at the newest match and marks the others, also in the output of processes the agent started. See [Find text in the terminal](terminal-tabs.md#find-text-in-the-terminal).
- **Bring your own colors.** **Settings > Appearance** has color themes for light and dark mode, **High contrast** among them, and imports a VS Code color theme file, terminal colors included. See [Visual Theme System](features.md#visual-theme-system).
- **Keep a draft for later.** Press **⌘S**, or **Ctrl+S** on Windows and Linux, in the message box to set aside what you are writing, files included, and send something else first. It waits above the message box, also after a restart. Press it again to bring the draft back, or to swap it with what you have written since. See [Keeping a draft for later](keyboard-shortcuts.md#keeping-a-draft-for-later).
- **Sessions of all your computers in one sidebar**: the sessions of a connected paired computer are listed with your own, each with the computer's name, and one click opens them. A session that waits for you counts under **Needs you**, in the badge and in notifications. You can answer a question, or allow or deny an approval once, from here, and it clears on both computers. Lasting answers and requests that can't be shown in full are left to the computer itself, and the chat says which one. When a computer is off, its sessions stay, marked **Offline**. **Filter sessions** can hide a computer's sessions. See [Sessions of paired computers](remote-access.md#sessions-of-paired-computers).
- **[Password-protected pages](browser-workbench.md#private-login-password-managers-2fa-and-checkout) in the built-in browser**: a site that asks for a name and password before it shows a page, such as a staging site, now opens a private window for them instead of only showing its refusal. An agent that opens such a page waits while you sign in and never sees the password. It is not saved.

### Changed

- The **Work** tab of a Studio project is now called **To-dos**, and a line says what belongs there and who can add to it. While it is empty, it says so instead of showing "0 of 0 done".
- The approval card of a connector shows the content first. Before, the title of a page to be created could be hidden behind **Show all 12 lines**.
- The limits for web searches now hold in follow-up messages too, and each message you send starts with a fresh allowance. Before, follow-up messages could search without a limit.
- When thousands of files change at once, for example when you switch a branch, Activity shows one entry with the counts. Before, each file made its own entry and some background updates were lost.
- A busy session writes about half as much to the disk.
- Bots have a friendly face as their icon instead of three different robots.
- The app says **CoWork OS** everywhere. Some texts used the short name.
- **Pausing a film crew takes effect soon.** In Studio, **Pause crew** now also asks agents that are at work to stop after their present step, and their cards say **Pausing**. Before, an agent first finished its whole turn, which could take hours. When you end the pause, the agents it stopped go on where they were.
- **Crew** is now the first tab of a Studio project.
- **Quote an agent of your crew.** In Studio, select words under **Latest work** and click **Quote** to write to the agent about them.
- **A message you send while the agent works stands where the agent read it.** Before, it stayed where you sent it, above work and answers that came before it was read. The rows that repeated it, **Queued a follow-up** and **Started a follow-up**, are gone. **Undo** and editing such a message go by the same moment. Older sessions show it too.
- **Follow a film crew from its own page.** In Studio, **Latest work** on the **Crew** page shows what each agent wrote and did in its own session, with the pictures it made or looked at. **Crew** at the top of an agent's session leads back. What agents write to one another is only in the channel now, where a line says who has read each message. While the crew is paused, every agent's card and session says so, and the page names the agents that still finish a turn. See [The crew](studio.md#the-crew).
- With Full access, OpenCode 1.18 and later now asks CoWork before it changes a file. Your permission rules answer, usually without a card, and protected places such as `.git` are refused.
- The start page gives each agent on your computer one row with one button, instead of paragraphs. **Use** says what applies to that agent, checks its account and starts new sessions in it. If you only have OpenCode, your first task can run in it with Ask for approval. Before, it needed a model or Claude Code.
- When an agent asks to change a file, the card shows the lines it would remove and add, in color, with the buttons on top. A file that would be written whole is compared with the one you have, and a new file says so. While a card is open, nothing around it repeats that the task waits for you.
- Steps say what they are about: "Reading total.js" while it runs, and "Couldn't read total.js" or "Ran 3 commands, 1 failed" when something didn't work. Before, a step that failed could just say "Worked".
- A turn that went well ends with one line, its files, instead of two. **See changes** in that line opens the changes beside the conversation.
- **Project changes** lists every changed file with the lines added and removed. Open a file to read its changes.
- **Calm** is the default visual style for new installs. If you use Modern, you keep it.
- **Settings > Appearance** is simpler. Color modes and styles are small pictures of the app on one line, the accent colors are a single row, and one preview shows both fonts. **Reset to defaults** appears once you change a font setting.
- The start screens are minimal. In Calm and Modern, Home is one line of greeting and a message box near the middle of the window, without the logo, the date and **Recent work**, which the sidebar already lists. What waits for you still appears below. **Browse examples** is in the message box's **…** menu, and below the box until your first session. Build has the same layout, and its starter cards are now one line of links.
- A small leopard stands beside **CoWork OS** at the top of the left sidebar, and the name is in the interface font instead of the logo's spaced capitals.
- When you review, reply to or merge a pull request, CoWork shows which GitHub account sends it, and refuses if another account became active since. When GitHub can't find the pull request or refuses the merge, the message names the account. See [Which account sends it](pull-request-review.md#which-account-sends-it).
- **The [Library](feature-tour.md) shows what is in your files**: a frame and the length of each video, pictures, the shape of a sound, the first page or lines of a document and the first cells of a table. Files that a session made in one go stand together under its name and folder, so two files called `music.wav` can be told apart. Results are large, and the sound tracks, notes and code that go with them are small. A new menu shows only videos, pictures, audio or documents, and the arrow keys move between files in every direction. **Project files** and **Recently opened** look the same way.

### Removed

- The line under the message box that said CoWork OS can make mistakes. The message box sits lower in its place.
- The **Terminal** visual style. If you used it, CoWork now opens in Calm, with your color mode and accent color unchanged. The built-in terminal and shell commands work as before.

### Fixed

- In Studio, every shot card in a film's row has the same width. Before, a film with few shots showed them stretched across the page.
- An agent that has used up the web searches of one step is told that the limit is for that step only, and how many searches the task has left. Before, it could conclude that it may not search again at all.
- In Studio, a crew agent that runs on a model from your providers is told to read the project and the files a message names before it plans its work, and to answer the message at the end.
- The length of a film in Studio no longer counts a try of a part of a shot on top of the shot itself.
- The card of a rented machine in Studio says when the machine really ends and why, for example when its cost limit is used up. For Lambda, where nothing ends a machine by itself, it says so.
- When you open a machine to a Studio crew, its agents get a message. Before, agents that had asked for one kept waiting. They can also see whether a rented machine is still starting, is ready but not open to them, or is open, and when it ends.
- An agent looks at pictures and PDF pages with the provider and model of its own task. Before, it could be told that no provider was set up when only the task had one.
- In Studio, a crew agent whose tools are locked because it seems stuck can still hand over what it found. Before, its result was lost to the crew.
- In Studio, a finished render of a few picked frames is no longer described as if most of its frames were missing.
- In Studio, an agent that waits for messages or reads its inbox sees that a message came from you. Before, your message reached it without a sender, and it could ignore what you asked.
- The message box of a Studio channel keeps the agents you chose when your text names another one. A name counts wherever it stands in the text, and a line under the box says who will not get the message.
- A session that waits for a [usage limit](providers.md#when-a-plans-usage-limit-is-reached) to reset goes on as soon as the plan works again, not only at the time the provider stated. A reminder for Claude Code or Codex comes early too, and **Try now** sends a waiting session on at once.
- In Studio, the card of an added agent such as Codex says "Writes a message" instead of a technical tool name, and **Latest work** no longer lists your answer to a card as if the agent had written it.
- **Word files keep their content when you save them in the document viewer.** Pressing Enter at the end of a paragraph could delete that paragraph from the file, text in tables could change or get lost, and choosing **Title** or **Heading** for the whole text could remove the pictures, the header and the footer.
- **Connector tools that never worked now do**: creating a Zendesk ticket or a ServiceNow record, searching Jira Cloud and Asana, every Figma tool, and Linear with a personal API key. Google Chat replies in the thread you name, and Discord lists up to 100 members instead of one.
- A connector with a long list of tools shows all of them. Before, only the first page was read, so some tools were missing.
- **Test** no longer disconnects a connector that sessions are using.
- A Google Calendar event can be changed one field at a time, such as only its room, and a date without a time makes an all-day event.
- Schedules accept the names of days and months and 7 for Sunday, as in `0 9 * * MON-FRI`.
- Spreadsheet previews show fractions of a second, and round percentages the way Excel does: 0.285 is 29%, not 28%.
- On a Mac, a command such as `node build.js` runs in any project folder. In folders such as `~/Downloads`, it stopped with `EPERM: operation not permitted`.
- The window no longer needs more and more memory while a long session is open.
- A shell that you stopped is no longer sometimes recorded as failed.
- The card of a film no longer shows an empty picture for its soundtrack.
- Links in step rows are readable in dark mode.
- Screen readers get a name for three more buttons that show only a symbol.
- **A web page shows its own pictures, sound and video in the preview.** Files saved beside the page, or elsewhere in the workspace, now load whatever their size, and its fonts do too. Before, only stylesheets and scripts did, and pictures showed as broken. The agent sees the same when it checks a page, and is told which files are missing. The page still can't read those files or go online. This now also holds in the file window, which used to load pictures from the web. See [Web page artifacts](web-page-artifacts.md#preview-model).
- Answers show ranges such as 1~3 and 4~9 as written. Before, two single tildes in a line crossed out the words between them. Two tildes on each side still cross out.
- Pictures and file links in answers work when the path has a space, as in `My Docs/report.docx`, and links to Windows paths such as `C:\Users` open. Before, the first showed as raw text and the second did nothing.
- A permission rule for a command with `rm` covers only that exact command. Before, a rule for `rm notes.txt` also let your own agents, such as Codex, run `rm notes.txt -rf src` in Full access without asking. To allow other files too, write the rule for `rm` or `rm -f`.
- A permission rule for a command no longer covers a second command on the next line. Before, a rule for `git status` also let an agent in Full access run `git status` with `killall Finder` below it, without asking.
- The progress bar in Studio's **Review** moves while a cut that is only sound plays. It stood still at 0:00, because the player counted pictures.
- Agents in **Full access** can use the in-app browser and computer use, and open links and apps. Every such call was refused with "This operation requires explicit consent", without anyone being asked, for every model. Apps that hold passwords, run commands or change system settings, and your real mouse and keyboard, now show a card there instead of being refused unseen. Your site rules, uploads, saved logins and your own signed-in Chrome keep their protection. See [Access profiles](access-profiles.md).
- Saving or reloading a skill no longer hides the skills of feature packs from every task until CoWork OS is started again.
- **Report an issue** for a failed session now says enough to act on. You can write what you were doing and choose to include the masked error text, and the issue also names the agent, how far it came and error codes such as `ENOENT`. Before, a report sent without pasting said only that something failed.
- Claude Code sessions follow the project's own instructions. CoWork now gives Claude Code the `AGENTS.md` and `CLAUDE.md` at the top of the session's folder, and lists them among the steps of the first turn. The repository's own Claude Code settings are still not loaded. See [Project instructions](claude-code-runtime.md#project-instructions).
- Deleting a session, temporary ones included, now also deletes the second copy of its conversation that CoWork keeps in its database. Copies left by sessions you deleted earlier are removed in the background after the update.
- The database grows more slowly. Conversation snapshots are stored once instead of twice, and the 90-day clean-up of finished sessions now covers both copies.
- Giving freed database space back to the disk no longer freezes the window.
- A connector over Streamable HTTP reconnects by itself when its server ends the session, for example after a server restart. Before, its tool calls could keep failing while it still showed as connected. The call that found the session ended is not sent again.
- A hosted MCP server that you sign in to, such as Notion or Sentry, is turned on when you install it, so **Sign in** works at once. Before, it was off and **Sign in** was grayed out without a reason. CoWork doesn't contact it at startup until you have signed in.
- Computer use in a [Cua Space](computer-use.md#run-computer-use-in-a-cua-space) follows the current Cua Driver: key combinations, moving the pointer, scrolling, typing into fields and finding the window in front of a Linux Space. A drag follows its whole path, and the Linux app can use a Space too.
- **A second local page in a workspace opens in the browser.** While a tab of another session stayed open, the browser refused a `localhost` address that only this session had opened, and the page stayed empty. Each tab still reaches only the local addresses opened in its own session.
- A [queued message](queued-inputs.md) is no longer sent with its old text while you edit it. It waits until you save or cancel, even when the run ends in the meantime, and what you wrote after it keeps its place.
- An agent that builds a web page or web game can check it with CoWork OS's page preview again. The tool was hidden from it, also in the **Build** view, whose instructions tell the agent to use it. See [Agent checks](web-page-artifacts.md#agent-checks-with-preview_web_page).
- Sessions of a paired computer no longer count as this computer's own work in reports, usage figures and briefings, and restarting CoWork OS no longer changes their status. Two computers with a session of the same id no longer overwrite each other's.
- The sidebar keeps showing what your own sessions are doing while a session of a paired computer is open.
- A paired computer no longer stays disconnected after it was off for a while. CoWork OS gave up after 10 tries, about 25 minutes, and did not connect again after a restart. It now keeps trying until you disconnect or remove the computer, at most 5 minutes apart, and at once when your own computer wakes, gets a new network address or you open **Devices**. Devices you saved earlier benefit too. A computer that is simply off shows **Offline, trying again** instead of an error. CoWork OS stops only when trying again can't help, such as for a refused token, a changed SSH host key or an incompatible version, and says what to do. See [Staying connected](remote-access.md#staying-connected).
- **Disconnect** and **Remove** now reliably end a paired computer's SSH tunnel, a removed computer no longer comes back into the list, and a connection that looks open but no longer answers is replaced.
- When CoWork's own final check of a task runs out of time, the card no longer says "The model provider took too long to answer". It now says that the final check ran out of time and that the files may be fine, and offers **Check again**, which asks the agent to look at the finished files without redoing them. Other time limits that CoWork sets, such as those for a whole task, a tool, a command, an approval or a GPU job, now say so too. Time-outs of the model provider are still shown as before.
- The final check, and any other helper that can only read, is no longer failed for not producing a file. Its own instructions mention file types such as PowerPoint, and it quotes the request it checks, so CoWork could demand a presentation from it that nobody had asked for. A task that asks for a presentation must still deliver one, and a check that cannot find the file still fails.
- A task that has its work reviewed by a sub-agent, corrects it and has it checked again no longer fails on the way. A reviewer, which can only read, is told to report at once instead of waiting for the next version, and the task starts a new one for the second look. A step no longer fails for a file it can't write until its sub-agent is done, a picture that does not exist yet is reported as missing instead of as an access problem, and the final check no longer fails a task for a rule that only the plan had added, such as which reviewer approves. A reviewer that finds a fault in the final version still counts.
- An MCP server that stays down for more than a moment is connected again once it is back. CoWork tried only once, about a second after losing the connection, and then left the connector in error until someone reconnected it. It now makes as many attempts as **Settings > MCP Servers** allows, waiting longer each time. It does not retry after you disconnect the server, when the server asks you to sign in, or when a connection you started yourself fails.

### Thanks

Pull requests in this release came from @AyazAI, @bryanlundberg, @ChengFengZhao2001, @EricJunior1, @jperla, @Memedunth, @Raze00003, @shyup2004-arch, @Sinchu-xD, @therajchhetri, @ThomShark and @ysfce. Thank you.

## [0.5.70]

See [Release Notes 0.5.70](release-notes-0.5.70.md) for highlights and upgrade notes.

### Added

- **[Studio](studio.md)** brings agents into one desktop project for research, writing, film or general work. Assign tasks, reserve files and follow conversations in a shared channel with Markdown. You can hand a draft from Claude Code on your computer to Codex on a Linux server, then review the exact version submitted. Edits need a new approval.
- **[Studio machines](studio.md#run-a-job-on-linux)** run CPU and GPU jobs over SSH. Choose the files to send, inspect logs and collect results. Film projects add shot tracking, missing-frame retries and frame notes. You can also rent through Lambda, Runpod or Shadeform. A Lambda spending alert leaves the machine running until you end the rental.
- **Coding agent logos** identify built-in programs such as Codex, Hermes Agent, Factory Droid, Cursor, Kiro and Pi in the agent picker and conversations. Programs added from the public registry keep the generic icon.
- The Gmail approval card shows recipients including Bcc, the subject, attachments and message text. It flags long lists or text that do not fit. For a stored inbox draft, you see the email before sending and a later edit requires a fresh review.
- Zipline is available in the hosted MCP server registry.
- **Phone screen**: keep the live screen of an iPhone simulator, an Android emulator or a connected Android phone beside a session. Click, swipe, scroll and type on it, start or turn off a simulator, and put a picture of the screen into your message. Choose **Open phone screen** in a session's **…** menu. It needs Xcode or Android's `adb` on your computer, and agents get no access through it. See [Phone screen](phone-screen.md).
- **Several repositories in one project**: when a project folder holds more than one Git repository, such as a shop and its API, **On a new branch** starts one session that works on a branch in each. **Diff** has a tab per repository, one check command answers for all of them together, and each is merged on its own. **Work > GitHub** lists the open pull requests and issues of each. See [Worktrees](worktrees.md#several-repositories-in-one-project-folder).
- **Review a pull request**: click a pull request in **Work > GitHub** to read its description, checks, discussion and changes in CoWork. Comment on single lines, reply, resolve, approve or request changes, and merge exactly the commit you see. What you write is kept until you send it, also after a restart. It uses your own `gh` sign-in. See [Reviewing a pull request](pull-request-review.md).
- **Interactive screens from connectors**: a connector can show its own page in the conversation, such as a ticket board or a form, and you work in it directly, with any model. It follows the MCP Apps standard. The page runs in a sandbox, asks under the same permissions as the agent before it changes something, and stays with the conversation. Each connector has a switch for it. See [Interactive screens](connector-screens.md).
- **Continue a chat from Claude Code or another agent**: a chat you began in a terminal, an editor or the program's own app goes on in CoWork, with its earlier messages, in the same folder and as the same conversation. Press **Cmd+K** and type `continue a chat`, or choose **Continue a chat…** in a project's menu. It works for your own Claude Code and for agents you added, such as OpenCode or Codex through its adapter. CoWork looks for chats only when you open the list, and nothing is sent until you write. See [Continuing a chat](outside-chats.md).
- **More coding agents**: a session can also run in GitHub Copilot, Cursor, Grok Build, Kiro or Pi, with the agent's own sign-in and models. For others, such as Gemini CLI, Goose or Cline, choose **Browse the registry** in **Settings > AI & Models > Agents**, which searches the public list of agents. CoWork installs nothing: it shows the install command, and before you add an agent, the program and command it would start. See [More agents from the registry](connected-agents.md#more-agents-from-the-registry).
- **Claude Code and Codex outside CoWork**: **Settings > Usage & Diagnostics > Usage Insights** can show how much you use them in a terminal, an editor or their own apps: tokens, sessions, models and the cost at API prices, for any period or project. Sessions CoWork started are kept apart. Off until you press **Show usage**; only counts are read from the records on your computer, and nothing is sent anywhere. See [Usage Insights](features.md#claude-code-and-codex-outside-cowork).
- Run a session in your own installed Claude Code, with its own sign-in, an approval for each write, command and web request, and your plan limits shown. A message you send while it works steers it, and **⌘Enter** queues one for after the run. Off by default. See [Running a session in your own Claude Code](claude-code-runtime.md).
- Run a session in another agent you already have on your computer: Codex through its ACP adapter, Antigravity, OpenCode, Hermes Agent, Factory Droid or, as an experiment, Muse Code. Add it in **Settings > AI & Models > Agents**, then pick it in the model menu beside your providers. It works with its own sign-in and models, and CoWork shows its answers, commands, files and questions in the conversation, continues it after a restart and lets you move the session to another provider and back. An agent runs outside CoWork's sandbox and decides itself what to ask, so it needs Full access and works only on messages you send yourself. See [Running a session in another agent](connected-agents.md).
- The first start is now one page. Connect an AI, press **Find my projects** to bring in the folders you already work in with Claude Code or Codex, and write a first task if you like; every part is optional. CoWork reads that history only after you press the button, and nothing leaves your computer. See [First-result onboarding](first-result-onboarding.md#find-my-projects).
- The first screen lists the AI subscriptions already signed in on your computer: your own Claude Code, and ChatGPT when Codex is signed in with it. Each takes one step to use. CoWork asks those programs and never reads their credentials. See [Accounts found on this computer](first-result-onboarding.md#accounts-found-on-this-computer).
- **Linux desktop app**: a `.deb` for Ubuntu and Debian and an `.rpm` for Fedora, both 64-bit and with in-app updates. The window uses your desktop's own frame, and the tray icon, alerts and background settings work as on Windows. **Settings > Security > Permissions** now says when a computer has no sandbox for shell commands and what CoWork does then. Computer use and live sessions stay on macOS and Windows or macOS only. See [Linux Installation](linux-installation.md).
- **Work** has a **GitHub** tab with the open pull requests and issues of your projects, what waits for you first. **Start**, **Review** or **Continue** writes the request in a new session of that project, on its own branch, and leaves sending to you. A row leads to the session that is on it already. See [Work](getting-started.md#today-work-and-team-calm).
- **Watch until it can merge** keeps an eye on a pull request a session opened after you leave it. When checks fail, a conflict appears or a teammate comments, CoWork asks the session to fix it, then tells you when it is ready. **Merge…** merges exactly the commit you saw, and only while nothing stands in the way. **Work** lists every pull request you're watching. See [Getting Started](getting-started.md).
- **Compare 2 approaches**: give one prompt to two models or agents, each on its own branch from the same commit. **Compare approaches** then lines up both versions, marks the lines that differ and shows each check result. **Use A** or **Use B** merges the one you pick after you confirm its commit, and the other keeps its branch. See [Worktrees](worktrees.md).
- **Branch review** lists the branches waiting to be merged, runs your check command on the exact commit and points out branches that conflict with each other. A new edit, a failed check or a moved target blocks the merge until you check again. **Cmd+Shift+D** opens the changes beside the conversation.
- **Release review** ties one accepted patch to its checks, a CSV export and the customer message. A change to any of them withdraws the approval. See [Release review](release-review.md).
- When a session's pull request is merged on GitHub, its checkout and local branch are removed, as after a merge in CoWork. A checkout with anything the pull request doesn't have stays, and the pull request's menu says what it is. **Start a new branch** then continues from the merged work, even before you pull. See [After the merge](worktrees.md#after-the-merge).
- When a session reaches your plan's usage limit, CoWork says so and shows when it resets. **Continue when it resets** goes on by itself at that time, also after a restart; **Choose another model** goes on now. A waiting session has an hourglass in the sidebar and is under **Later** in **Work**. Off by default, with a setting to do it for every session. See [Model Providers](providers.md#when-a-plans-usage-limit-is-reached).
- Ask another connected model for a **second opinion** on a reply. Press the glasses icon under it, or type `/second-opinion`. The model reads the reply, the files that turn changed and the rest of the folder, can change nothing, and lists its points beside the session. Tick the ones you agree with to send them back. It works in every kind of session, also one that runs in Claude Code. See [Second opinion](second-opinion.md).
- **Edit and run again**: point at a message you sent, press the pencil, change it and run the session again from there. The new version runs in its own session with the conversation up to that message, and the first one is kept. Files changed since the message stay unless you tick **Put back**; a session with its own branch gets a new branch from the last commit before the message. The arrows under the message switch between versions. See [Editing a Message You Sent](getting-started.md#editing-a-message-you-sent).
- **Snooze a session** from its **…** menu: for an hour, until this evening, tomorrow or next week. It moves to **Snoozed** at the end of the sidebar and comes back under **Needs you** with a notification, or at once when it asks you something. See [Snoozing a Session](getting-started.md#snoozing-a-session).
- **A session in its own window**: choose **Open in own window** in a session's **…** menu to keep it beside your other work, for example on a second screen. It has the conversation, the message box and the files, without the sidebar. Its draft moves with it, and **Move to main window** brings it back. See [Getting Started](getting-started.md#a-session-in-its-own-window).
- **Open in** your code editor: a file opens with its project at the line the reply names, and a session opens its own checkout. It is in the menus of files, sessions and projects, on each file of a diff, and on **Cmd+Shift+E**. CoWork uses the editor you used last; pick another in **Settings > General**. See [Getting Started](getting-started.md#opening-files-and-projects-in-your-code-editor).
- **⌥↑** (**Alt+↑** on Windows and Linux) in the message box brings back earlier messages: this session's first, then those of the project and of other sessions. Type a word first to see only messages that contain it; **↓** brings your draft back. See [Keyboard shortcuts](keyboard-shortcuts.md#bringing-back-an-earlier-message).
- Tasks can use a GPU machine you rent, such as a Lambda instance, or your own Linux workstation, over SSH. Add it in **Settings > Git & Machines > GPU Machines**; the agent asks before a task uses it, runs long renders, simulations and training as jobs that survive closing the app, waits for them without using the model, shows you frames or a short clip in the chat when you ask or when it is worth a look, and brings the files back. The task shows each job's time, progress and state, with a stop button. See [Cloud GPU machines](cloud-gpu.md).
- **Device runs and team rooms** under **More > Devices**: split work across computers you have paired, follow each part, answer its approvals and get the files back. A room keeps 2 to 12 computers on one job for up to 30 days. Work can move to another computer when one drops out, and an encrypted copy can go to your own private S3 or Google Cloud bucket. Each computer keeps its own permissions. See [Run tasks across devices](remote-access.md#run-tasks-across-devices) and [Team rooms](remote-access.md#team-rooms).
- **Settings > Keyboard shortcuts** lists every shortcut and lets you change eight of them, among them the command menu, the next session that needs you and closing a tab. It refuses keys that are already taken and says by what. See [Changing a shortcut](keyboard-shortcuts.md#changing-a-shortcut).
- Settings search finds single settings, not only pages: type "dark mode", "alert sound" or "backups", press Enter, and the page opens at that setting. The command menu finds the same ones.
- `cowork run --keep-background` leaves servers and other processes the task started in the background running after the run ends, and prints how to stop them. Without it the run still stops them, and now says so. See [Task results and exit codes](cli.md#task-results-and-exit-codes).
- `cowork tools auto-approve run_command on|off` lets shell commands such as `rm` run without asking, for unattended runs in a disposable container. Commands that discard Git changes, force-push, publish or destroy infrastructure still need consent. See [CLI](cli.md).
- **Always allow** on a request to look at a picture or PDF pages now covers all of them in that workspace, for later tasks and sub-agents too, instead of one file, and the card shows the picture. A new switch, **Look at pictures and PDF pages without asking** in **Settings > Tools & Integrations > Built-in Tools > Shell Commands**, or `cowork tools auto-approve analyze_image on|off`, covers every workspace, so an unattended run can use them. It is off by default. Each picture or page is sent to your model provider, and files outside the workspace can still ask first. See [Looking at pictures and PDF pages](permission-system.md#looking-at-pictures-and-pdf-pages) and [CLI](cli.md).
- **Settings > Security > Permissions** now lists your recurring approvals: the answers you gave an approval prompt with **Remember for** set to **Recurring**. Each shows its exact request (secrets redacted), workspace and expiry date, and can be revoked, so CoWork asks again. Before, one could only run out after seven days. See [Permission system](permission-system.md).
- The file preview opens more files: any readable text file, whatever its name (`Dockerfile`, `LICENSE`, `.gitignore`, `.lua`), `.heic`, `.tiff` and `.avif` pictures, and `.m4v`, `.mkv`, `.avi` and `.mpg` videos. Pictures up to 50 MB open instead of 10 MB. Videos in those formats need `ffmpeg`, and HEIC photos need macOS or `heif-convert`.
- Clicking a `.mov` file now plays it in the preview. Files the player can't decode, such as ProRes, are converted to a temporary copy first, with `ffmpeg` or, on a Mac without it, the converter that comes with macOS. Converted previews now keep their sound, and videos over 500 MB open too.
- Continue a session with another agent, link a branch in a second repository and test the pair, save a visual check from a local preview, or receive a session handoff with selected code changes from another computer.
- Pick the model, the agent and the checkout for a new Git session in the message box. **Cmd+Shift+M** searches the models and **Cmd+Shift+O** chooses the checkout.
- When CoWork asks to open or control an app, the card now shows the app's icon and name, why the agent needs it, how far the access goes and how long it lasts, with a warning for apps that hold passwords, run commands or change system settings. **Esc** denies and **⌘Enter** allows. An app the agent starts and then controls in the background is asked about once instead of twice. See [Computer use](computer-use.md#the-card-that-asks-for-an-app).
- The left sidebar can be resized: drag its right edge, or focus the edge and use the arrow keys. The width is kept after a restart. Double-click the edge to go back to the automatic width. See [Getting Started](getting-started.md#sidebar-left).
- Claude Opus 5.6 and Claude Sonnet 5.6 can be selected on the Claude API, Azure Anthropic, Amazon Bedrock, OpenRouter, OpenCode Zen, Vercel AI Gateway and NanoGPT. Existing model choices and defaults do not change. See [Models and Access](providers.md#claude-opus-56-and-sonnet-56).
- Select text in a reply to ask about it in a **side chat** or to quote it in your next message. A side chat shows which session it belongs to, and **Add to chat** puts its latest answer in the main message box without sending it. See [Side Chat](side-chat.md).
- **Settings > Appearance** has a typeface and a size for the interface and for code, and **Word wrap** for code blocks, diffs and file previews. Word wrap is on by default.
- In the browser app you can create and edit bots, start Build on a fresh Linux computer, watch a bot's own desktop live and take it over. The agent waits while you have control. Bots can also use their own desktops on a server without a screen.
- Each sub-agent of a task that works on a private Linux computer has its own screen, pointer and browser, so two of them no longer get in each other's way. You can watch and take over each one.
- **Settings > Security** has a **File deletion** switch for each workspace. Workspaces from before deletion became the default had it off, with no way to change it; the sidebar now points that out.
- The left and right arrow keys step through the pictures of a task when one is open.
- Depot, Roam and Mint join the hosted MCP servers, and GLM-5.4 Uncensored the Scrokroad preset.
- A queued message can be deleted before it is sent.

### Changed

- After ten finished tasks, CoWork may ask once per profile for a GitHub star during a quiet moment. The button opens the repository in your browser.
- Settings has 18 pages in five groups instead of 29 in eight, and opens on a new **General** page. Everything the agent can use is on **Tools & Integrations**; permissions, safety limits, secrets and organization policies are on **Security**; notifications have their own page. **Appearance** holds only looks, and the setup wizard, message box, Home and menu bar settings are on **General**. Your settings are unchanged.
- The icon rail on the left is the one place to switch screens. **Build** has its own icon there in every visual style, so the **Home / Build / Bots** tabs above the Calm session list are gone. Pinned screens sit with the other icons and can be moved anywhere among them, and **More** comes last with the rest. **Bots** has a robot icon, so it no longer looks like Team or Mission Control. **Add tools** left the More menu; it is the first tab of **Settings > Tools & Integrations**. In the Modern and Terminal styles the shortcut for Devices is now Cmd/Ctrl+8.
- **Library** opens on the files your sessions made, in every project, instead of the project folder. They are grouped by day, pictures show a preview, and each row links to its session; what else you can do with a file is behind **…**. Pick one project to see only its files. Documents, spreadsheets, slides, notes and web pages that a session wrote are now listed too, not only pictures, videos and PDFs, and so is what a command made when the answer names it; files from the sessions of the last 90 days are added after the update. A file that a session saved several times is listed once. The project folder is under **Project files**, now for any of your projects, and the smallest window shows several files instead of one.
- **Home** and **Build** have the same message box, with one line under it: the folder, the branch and your existing edits. The branch opens a menu to work in this folder, on a new branch or in a comparison, and in Build also on a fresh computer. What a new branch or a comparison needs, such as a check command, appears only when you choose one. The budget and the access details stay in the model and access menus. In the Modern and Terminal styles, **Ask**, **Do** and **Plan** are in the box, and **Temporary** is in its **…** menu. While **Temporary** is on, a button on the line says so and turns it off.
- **Work** lists what needs you, then what is running, then everything else by time, so old failures no longer come before today's work. Runs of one schedule share a row, how work ended is a **Result** menu instead of five more tabs, and a failed session says what went wrong.
- A row in **Work** says how the work stands only when that matters: it needs you, runs, stopped or is partly done. Finished sessions show their title and time, without "Completed" or "Unverified" and the repeated "View result"; the panel beside the list still has all of it.
- **Add tools** starts with the apps and channels you can connect, and says plainly how each tool stands: **Connected**, **Account added**, **Off** or what a skill still needs. It used to say "readiness unknown" on nearly every card. A search puts tools with that name first, and a catalog that can't be reached is named instead of passing for no result, also in the Skill Store and the Feature Pack store.
- A finished answer shows less around it. The buttons under it are now four icons: **Reply**, **Copy**, **Fork** and **…**, which holds **Ask aside**, **Select text**, **Second opinion**, **Retry** and feedback. **Memory used** appears once per turn instead of under every message. Commands that ran after the answer are inside **Worked for**, and the file line keeps **File checks** and **Session files** under its own **…** unless a check found something.
- A running session says each thing once. The plan names the step, and the conversation always ends with what happens now; the bar above the message box repeats that only when you have scrolled up. The three no longer show the same step, or disagree about whether a tool still runs. The bar no longer reads "Working · Activity complete", a failed tool no longer looks like the state of a run that goes on, and tools have plain names, such as "Searching memory" instead of "Using context recall".
- The window can be as small as 680 × 560 instead of 1200 × 800, so two fit side by side on a laptop. Below 900 px the sidebar opens over the page from its title-bar button. The task panel closes when the conversation needs the room, and its button then shows it floating. Both come back when the window is wide again. A file, diff or browser pane shares the width with the conversation instead of shrinking to nothing, and the Inbox, Settings and Mission Control no longer cut off buttons.
- **Home** always opens Home. While a session was open and the session list showed, clicking it did nothing, and from another screen it went back to the session. Your unsent reply is kept, and **Back** returns to the session.
- Library, Build, the diff pane and every settings page open at once instead of showing "Loading..." first. They load in the background while the app is idle. If one isn't ready yet, you see the fading app mark, and words such as "Loading files…" appear only when a load takes longer than a moment.
- A session that is named after your request now has a title that ends on a whole word, up to 72 characters, instead of stopping after 50, often inside a word. Titles cut earlier are shown the new way too, in Work, the session list, the tabs, search and Home.
- Every page title in the Calm style now has the same typeface and size. Work, Library, Team, Automations, Build, Devices and Mission Control used a serif one, while Home, Bots and Inbox did not.
- The start screens are shorter. On Home a suggestion is one line that opens to the full card, and **Recent work** is folded until you open it; it then stays open. Build no longer explains the folder and keys on every visit, and **Build a personal app** is below the examples.
- The agent's messages stand out from its steps in the session feed. The steps between two messages are one small grey line close under the message they belong to, and it says what was done, such as "Edited 2 files, ran 19 commands", instead of the last raw command. In Claude Code sessions a single command shows what it is for; click it for the command and its output.
- The desktop app opens sooner when it was installed with npm or built from source. Its startup code now loads from one file instead of about 1,800, which matters most where antivirus software checks every file.
- Hiding the left sidebar now leaves a useful icon strip instead of only the page icons. It starts a new session and shows a colored icon for each project and for each pinned, waiting, running, unread and recent session, with a dot when one needs you, is running or has a new result. The AI provider a session already uses picks an icon that fits its title. Click a session to open it, or a project to list its sessions. Project folders have the same colors in the full sidebar, and the app remembers whether the sidebar was hidden. See [Getting Started](getting-started.md#sidebar-left).
- Videos in the chat are shown as the picture itself, with rounded corners and a play button. The controls appear over its lower edge when the pointer is on it, in place of a boxed card with a file header.
- The panel beside a task is shorter and calmer. The task's files come first, five at a time, then its sub-agents on one line. The folder, connectors, skills, tools used and files read are one **Context** section with a line each; open a line for its details. "In flight" is now **Other tasks**, a single line that leaves out the task you have open. Lists no longer scroll inside the panel.
- In the Calm visual style, the top bar no longer has a vertical line between the sidebar and the session title. It stopped just above the rounded corner of the main view.
- Every notice around a task now has the same look and stands clear of the message box: errors, warnings, questions, approvals, queued messages, and paused, blocked, cancelled, interrupted and partly done tasks. Each state is told once, with the rest under **Details**. The bar that shows the current step is a card of the same width instead of a tab tucked behind the message box. The cards stay small: a long question or queue scrolls inside its card, and the running plan takes one line per step.
- The view of a running task is tidier. Sections are evenly spaced, also in long tasks, where the space between rows used to disappear. An approved command is listed once instead of three times, and the request for your decision goes away once you answer. Internal names such as "Tool batch (1)" are gone, finished rows no longer say they are running, and all rows use the same arrow.
- A task's conversation is more compact. Replies, steps, sub-agent rows and images sit closer together, and the copy and bookmark buttons of your message show beside it, so they no longer leave an empty band below. The current step keeps its spinner while its work is listed under it, and the app's own instructions to the agent no longer show as a row name.
- Pictures stay in view. Those a Claude Code session looked at show below its steps, larger and uncropped, instead of disappearing when the steps fold. Each stays as it was then, also when its file is drawn over later. When a turn is finished, its pictures show in one row above the answer; before, only the last ones did.
- The message box no longer shows a line of keyboard shortcuts while the agent works. The shortcuts still work, and are listed in [Keyboard Shortcuts](keyboard-shortcuts.md#sending-while-the-agent-works).
- Activity rows in a task use thin line icons of one size and color, chosen by what the row did (reading, searching, running a command, editing, waiting and so on). The icon of the running row moves, unless reduced motion is on. An approval no longer has a green badge. The icons are no larger than the text beside them, and all these rows share one text size.
- A failed task now shows one card above the message box instead of three stacked notices. It says in plain words what happened and which steps are unfinished, offers **Try again**, and keeps the original error under **Details**.
- Plans now state each step's type, the files it changes and the tools it needs. Before, the app guessed the tools from the wording of the step, which depended on English phrasing.
- Diagrams now use Mermaid 13. It draws them faster and checks every diagram the agent makes for mistakes before showing it; before, most kinds were shown unchecked. Diagrams that ask for the ELK layout or the hand-drawn look now use the standard ones. A diagram keeps the colours of the app's light or dark theme even when it names another Mermaid theme.
- Sizes around a task are balanced. In the Calm visual style, the message box is 50px tall for one line instead of 70px, its text is the size of the replies, and its buttons stay beside the last line when you write several. Buttons in every message box are one size, icons fit the text beside them, a queued message takes one line under its title, and **New session** and **Filter sessions** match the other sidebar rows.
- Questions a task asks have a card of their own above the message box, with lettered answers. Letters and digits only highlight an answer; a click or Enter gives it. What you answered stays in the conversation as one card.
- The card that asks to run a command says who asks and what the command is for, groups its warnings by reason and folds a long command behind **Show all**.
- The app icon has a light and a dark version. On macOS 26 and later it follows the system.
- Model menus and Settings show each provider's own logo.
- Tables in answers have a light, rounded frame and normal text size, and a quoted reply shows inside your message instead of in a wide card above it.
- A finished sub-agent reports in a sentence or two, with a link to the full report, instead of posting all of it in the conversation.

### Removed

- The `scrape_page`, `scrape_multiple`, `scrape_extract`, `scrape_session` and `scraping_status` agent tools and their Scrapling bridge. Nothing in the app could turn them on and every call failed. The Web Scraper, Price Tracker, Site Mapper, Lead Scraper, Content Monitor and Link Research skills now use `web_fetch` and the browser tools. An old `scraping-settings.json`, which could hold a proxy password in plain text, is deleted from a profile when it is next opened.
- Claude subscription tokens (`sk-ant-oat...`) can no longer be used as a model credential, because Anthropic's terms don't allow it in third-party apps. The **Claude Subscription** tab is gone, and a saved token is deleted from CoWork's encrypted settings when they are next read; API keys and other settings stay. Deleting it does not revoke it at Anthropic, so revoke it in your account there and add an API key from the Claude Console. See [Claude subscription tokens](providers.md#claude-subscription-tokens).

### Fixed

- When the agent asks to archive, trash or label an email thread, mark it as read or discard a draft, the request says which of these it is and shows the subject. Before, it said only "Apply mailbox action". Only the thread or draft on the card is changed. See [Inbox actions](permission-system.md#inbox-actions).
- When the agent turns an email into a calendar event, the request for your approval shows the event: title, time and guest. Only that event is created. **Always allow** for an inbox action such as archiving no longer covers sending drafts or creating events. If you saved one before, the next draft or event asks again. See [Inbox actions](permission-system.md#inbox-actions).
- The short messages at the top right have a close button you can see, a warning has its own icon, and the second button can be read in the Calm theme. They are also quieter: a plain card with a small status icon, just below the title bar.
- A plan step that only runs a script, such as "Run check_totals.py on the spreadsheet", no longer has to change a file. Before, a task could end as "The task didn't finish" or "Partly done" although the script had run without an error. A file saved by the step before it no longer counts for or against a step either, and a command that waits for your approval is no longer shown as run.
- Gmail reviews raw messages from their decoded source and rejects requests that mix raw source with separate message fields. Line breaks in email headers are replaced with spaces.
- Outgoing SMTP mail preserves lines beginning with a dot, including a line with just a dot.
- MCP servers using Streamable HTTP receive encoded tool and event names when needed and the requested `Mcp-Param` headers. Saved event triggers send those headers after a restart.
- **Security:** a window that accepted a session invite can no longer do what only the owner may. It could change permissions and settings, answer questions of any session, add MCP servers, open a terminal, delete private sessions and see their titles, messages and notifications. Such a window now reaches only what the shared session needs, and it reloads when it accepts the invite, so nothing of the owner's stays on the page.
- **Security:** a command run with bash no longer picks up the keys and paths that your `.bashrc` exports. Commands get a minimal environment on purpose, and this went around it.
- Installing a ClawHub skill keeps to the author on its card or in the page address you paste. When several authors use one name, such as `pdf`, every card said "ClawHub skill not found", an address lost its author, and one author's installed skill counted as everyone's. Now the right one installs, only its card says **Installed**, and CoWork refuses when ClawHub answers with another author's skill. See [ClawHub](skill-store-and-external-skills.md#2-clawhub).
- A skill imported from Git, a web address or a local folder can no longer pass for a ClawHub author's skill. Its file could name a ClawHub page and author, and that author's card then said **Installed** and installing it did nothing. CoWork now goes by where it got the skill, which it records at install, and only skills from ClawHub carry the **ClawHub** badge. Skills you already installed from ClawHub are still recognized. See [Identity and matching](skill-store-and-external-skills.md#identity-matching-and-clawhub-compatibility).
- Words such as "from scratch" or "comprehensive" in a request no longer turn on autonomous mode or auto-approve terminal commands. Only the autonomous switch, or an operator policy, does that. Tasks created before this change keep the settings they were saved with.
- Bots set to work in **Its own folder** (the default) start their scheduled, heartbeat, channel and other unattended runs again. Since 0.5.65 those runs stayed queued without an error. A responsibility now works in the project it was set up in, limited to the files and actions you approved, instead of moving to the bot's folder.
- A command left running in the background no longer blocks the task's later commands or makes a finished task end with "Needs attention". This affected 0.5.65 and 0.5.66.
- A follow-up answered in a few words, such as "Paris.", shows that answer. Before, the session, its alert and the reply to another bot or a channel could carry an answer from an earlier turn instead.
- A session shows every message and its answer. When a follow-up began with the same words as the first message, or an answer repeated an earlier one, some of them were missing from the conversation.
- A bot's answer no longer disappears when the bot gave the same answer before, and neither does a question you ask again.
- The agent settings show the right command to set up Hermes Agent in a terminal, `hermes acp --setup`. Before, they showed one that doesn't exist.
- A link in a reply to a line of a file, such as `app.ts:42`, opens the file. Before, the preview looked for a file with that whole name, and a file at the top of the project gave a link that did nothing.
- In a small window, a session's **…** menu no longer runs off the right side, and scrolls when it is too long.
- In a narrow window, a pull request's details no longer run off the right edge, and its label no longer lies over the menu button beside it.
- Installed packages such as `node_modules` no longer keep a merged worktree from being removed. Before, any file Git ignores did, so **Auto-Cleanup After Merge** rarely removed one in a project with dependencies.
- Switching an installed skill off, or editing it, no longer sends it to quarantine. CoWork took its own change for tampering, so the skill disappeared from the list. An edit is now scanned like an import and saved only if it passes, and **Settings > Tools & Integrations > Skills** says why when it isn't. Deleting an installed skill also removes its folder and security report, which could quarantine the next skill with that name, and a skill that belongs to a feature pack can no longer be overwritten or deleted there. See [Skill Store & External Skills](skill-store-and-external-skills.md).
- In a session with its own worktree, the line under the answer shows the lines added and removed again, and says **Review** and **Undo** instead of "Review 1 file" and "Undo 1 file".
- On a Mac, a file that an outside agent makes in a session without a folder now counts as made. The session was reported as "Partly done", because the agent and CoWork wrote the temporary folder's path differently.
- The folder menu under the message box shows each folder on one line with its location, fits more folders on the screen and can be used with the arrow keys. It no longer jumps above its button while you search, and the button that removes a folder shows its icon again in the Calm theme.
- `.m4a`, `.ogg`, `.flac` and `.aac` files over 25 MB play in the file preview instead of failing.
- A plan step that needs the result of a sub-agent it started now waits until the sub-agent is done, then goes on with that result. Before, the step was judged while the sub-agent was still at work, so it failed, and so did the later steps that built on it. Your messages, **Stop** and **Wrap up** still get through during the wait, and a step that only starts a sub-agent in the background does not wait.
- A task whose early steps failed because their input did not exist yet is no longer reported as failed once the repair after the final check has done their work and the re-check passed. Before a failed step can fail a task, CoWork now also weighs what its tools and sub-agents returned, not only its commands and files. A missing file, a refused permission or a failed re-check still fails the task.
- A sub-agent that checks work and passes it with a small remark no longer reaches the main task as a failure. Its pass now counts, with the remark in its report. A sub-agent that finished only part of its work still counts as partly done, but the main task now gets its report, with what was done and what is missing, instead of only a note that the work is blocked.
- A finished task is no longer reported as failed or "Partly done" because an automatic check tripped on the way, for example when a tool the plan guessed did not return success, an early command failed before a later one worked, or a check looked for the wrong kind of file. Before such a check can fail a task, the model now looks at the request, the step results, the files on disk and the commands that ran, and judges whether the work was delivered. When it was not, or the evidence does not show it, the task is still reported as failed, now with that reason in plain words. A refused permission and a final check that found a blocking fault still count as failures.
- A requested file that a shell command wrote now also counts after a follow-up message, and the final review of an answer sees the files that are really on disk.
- The agent can check on a group of sub-agents with `get_orchestration_status`. CoWork pointed it to that tool when some of them were still waiting to start, but every call failed; it is now offered to the agent at that moment and works. Mentioning Gmail in a task, and the example in **Settings > Tools & Integrations > Connectors > Gmail**, now name the Gmail tool that exists, `gmail_action`, instead of several that don't.
- Compiling a document with LuaLaTeX on macOS takes about two seconds instead of about twenty from the second compile on. CoWork indexed all installed fonts again for every compile; it now does so once, and again when TeX or the system fonts change. Each compile works on its own copy, so a document cannot change what a later one uses.
- In the left sidebar, sessions with a second line, such as **Needs you** or **Running**, no longer touch each other. In the Calm visual style, the filter icon is no longer covered by a count, sub-agent counts line up with the other buttons on the right edge, and **Recent** lists up to eight sessions instead of five while no project is in the sidebar.
- A session started from a channel message with files is no longer named after the "Attachments saved to workspace" note that CoWork adds for the agent.
- A repair after a failed final check is no longer shown as done while the re-check still finds the fault, and the task no longer stops after one repair. CoWork repairs again, starting from what the last repair learned, while the model judges that another try is worthwhile and the task has turns and plan changes left (at most five plan changes per run). When the fault stays, the task still finishes as partly done and says what is wrong.
- Running several different tests through the same scratch or output file no longer counts as repeating one command. The agent was told to stop using the terminal after five of them, which could end a repair halfway.
- A step no longer fails because the agent got a skill's name slightly wrong, such as `gpu-machines` for `cloud-gpu`. When a skill with a similar name exists, the agent is told the close matches and can call the right one. Before, the first wrong name ended the step. A skill that is disabled, blocked or has no close match still ends it, and so does guessing name after name.
- A sub-agent that researches or checks something now opens files and pages before it answers. A researcher, web researcher or verifier gave its answer at once, without any tools, so it could report something it had never looked at and the task passed that on as a finding.
- Asking for sub-agents in everyday English now starts them, as in "start two sub-agents: one renders, the other checks the frames", "split this between two sub-agents" or "check the frames with two sub-agents". Only a few verbs such as "spawn" and "use" were recognized. "Don't start sub-agents", questions about them and work on the feature do not count as a request.
- A task is no longer reported as completed when the answer it delivers does not do what was asked. Before a task finishes, the model reviews the answer against the request and the run's evidence, and a task whose answer gives a made-up value, or says a requested part could not be done, is reported as partly done with that reason in plain words. Work that meets the request is unaffected, including an answer whose finding is a negative one.
- A plan step that creates or builds files on a GPU machine is no longer described to the agent as read-only. The agent declined to write the files and only checked that they were missing, so the work had to wait for a later repair. Steps that only look, read-only requests and roles that may not write stay as they were.
- Files that are only needed on a GPU machine, such as a program built there, frames or checkpoints, no longer have to be downloaded for a plan step to finish. The plan now lists only files that belong in your workspace, so a video or preview you asked for still has to arrive there.
- A step no longer fails because a look-up the plan named beside the real work was not used, once the step has made the change it was for: reading a file, listing a folder, or a command the step did try. A task whose work was finished and correct could be reported as failed because the plan listed a command beside the edit that did the work. A step still has to do everything else it was given, so one that was meant to send mail, drive an app or run the tests is still reported as failed when it did not.
- In deep work and `/goal` tasks, plan steps that fit the task are no longer rewritten because they share few words with it. The model now reviews the plan once and replaces only steps that are off task.
- **Always allow** on one request no longer makes a running task ask again for a GPU machine, app or terminal tab you already allowed for that task. A new or removed rule still ends that permission when it denies something, asks first, or could concern the same tool, and so does a change of access profile, workspace or tool restrictions.
- A coding step that mentions a word like "calculator" or "notes", as in "using the calculator example" or "fix `calculator.py`", is no longer taken for work in the Mac app of that name, which blocked shell commands for the step. A run with no tools to control the desktop, such as one in a container, now always keeps its shell commands.
- A check at the end of a task now accepts files that shell commands wrote, also when no file tool was used at all or the request named only the file type. Finished work was reported as "Partly done" with "missing required artifact types" or "expected artifact file evidence was not detected".
- A check that looks at pictures or video frames and answers with a text report no longer fails with "no canvas session interaction evidence was found". Words such as "rendering" were enough to ask for canvas work. That evidence is now asked for only when the check is about a canvas, going by the tools the plan names and the canvas the task made.
- After a PDF's text was extracted, a command that only looks up or names a PDF or OCR tool, such as `which pdftotext` or `tesseract --version`, is no longer refused. Only running such a tool on a file is.
- A step that only reads an image no longer has to use `read_file`, which cannot open one. Such a step could not be completed however the task went. `read_file` now also points to `analyze_image` when it refuses an image.
- When you ask for sub-agents, they are no longer started before there is anything for them to do. If the plan, in any language, already has a step that starts them, CoWork no longer puts its own step in front of it. In one run that extra step started two agents that only confirmed their role. Where the extra step is still needed, it hands out only work that can start, and an agent that checks a result starts once that result exists.
- A step check now sees a requested file that a command wrote, such as `openssl ... > verification.txt`, instead of calling it missing and reporting the task as "Partly done".
- A deliverable of a less common type, such as `merged_users.parquet`, now counts as saved output when a command wrote it. Tasks that produced one were reported with "I could not verify a saved output from this turn".
- The plan card above the message box shows the step the task is working on, and "Step N / M" matches it, after a step has failed. It went back to the first failed step between steps and during checks, so a task on a later step read as still on an early one. The failed step keeps its mark in the unfolded list. The card also no longer disappears for a moment when a sub-agent reports back.
- A finished task is no longer reported as "Partly done" because an early look-up step failed, for example when it tried a command that isn't installed. Once a later check of the work passes, including a recheck after a repair, the failed look-up no longer counts.
- A step check now accepts a program or other file without an extension, such as `/app/sqlite/sqlite3`. It was called missing even when the check had just run it.
- A picture the agent opened in one step of a plan, such as a rendered frame from a GPU machine or a preview of a page it built, can now be judged in a later step. The later step no longer had the picture, so checking a render could end with "could not see the picture". The last four are kept while the task runs, only for the type of model provider they were opened with, and are never saved.
- Short questions in **Ask** can start faster and cost less on local models and other routes that reuse a cached prompt. The folder path, completed-task count, recent projects and memories recalled for a message now come after the fixed instructions; before, any change to them made the model read most of the prompt again.
- A file a request lists only as input, such as "`climate_data.csv` - Input data", is no longer counted as a file the task must produce.
- A verifier sub-agent can now look at pictures and PDF pages, so checking a rendered frame no longer ends with "could not see the picture". It needs the same consent as any other sub-agent: **Always allow** in the workspace, or the setting for every workspace. It stays read-only, and a verifier started from a session that may not look at pictures still can't. See [Looking at pictures and PDF pages](permission-system.md#looking-at-pictures-and-pdf-pages).
- A sub-agent that needs to look at a picture or PDF page now waits while its main task's question about sending pictures is open. A check started together with the main task's own look at the picture used to finish without seeing it, before you could answer. **Always allow** lets it look. See [Looking at pictures and PDF pages](permission-system.md#looking-at-pictures-and-pdf-pages).
- A sub-agent that has to look at a picture or PDF page now asks you when nobody has answered that question yet. The card appears in its main task's chat with the picture, one at a time, and a main task that waits for the sub-agent does not give up while the card is open. Before, a check that started and ended before the main task asked could not look at all. See [Looking at pictures and PDF pages](permission-system.md#looking-at-pictures-and-pdf-pages).
- A sub-agent started as a researcher to look at pictures or PDF pages now runs as a verifier, which can see them. Before, it could only confirm that the files exist, and the task had to start another sub-agent. Researchers still never get the picture tools. See [Worker roles](execution-runtime-model.md#worker-roles).
- One slow handoff no longer costs a task every later command. When the pause journal closes itself after a missed deadline, the next call reopens it. The call that missed still fails and is never sent twice, and a command that had not been sent no longer blocks the commands after it.
- A file the task asked for is now accepted when a shell command wrote it, not only when a file tool did. Runs that saved the requested file with `openssl` or a script were reported as failed with "expected an output artifact ... but no matching created file was detected".
- A step that did its work no longer fails because a sub-agent it checked on was still running or had finished only part of its work, or because the sub-agent's result had already arrived another way. A task that delivered everything could end as failed with "Completion blocked: unresolved mutation-required step(s)". What a failed or partly done sub-agent reported is now also passed on to the later steps, and a step that never asked for a result it needed still fails.
- A check step that builds something no longer fails before it runs because the file it is about to build is not there yet. A step's own listed outputs are no longer required to exist beforehand.
- A step check no longer asks for both files when the task offers a choice, as in "create `requirements.txt` OR `pyproject.toml`". Saving one of them now satisfies the step.
- A task that shows how to run its deliverable, such as "when run with `node extract.js a.out > out.json`" or "Usage: `python convert.py in.csv > out.csv`", no longer counts the files in that example as something CoWork must save. Before, the task was reported as failed for a missing output file even when the requested program was written and worked.
- When a command runs out of time, the agent is now told the limit it hit, that `timeout` can be raised to 30 minutes, and that `background: true` has no such limit. Before, it saw only that the command timed out, and in one run it gave up on a model training at 73% and trained smaller models instead.
- An `edit_file` call that misspells one of its parameters now gets a message naming what is missing and the keys the call carried. Before, the agent got an internal error about an undefined value and had nothing to go on.
- A file type a task only reads, as in "read the CSV file using pandas", is no longer treated as a file the task must produce. A run that did everything asked was reported as "Partly done" over a missing CSV it was never meant to write.
- New Groq setups start on `openai/gpt-oss-20b`. The old default, `llama-3.1-8b-instant`, and `llama-3.3-70b-versatile` were shut down for free and developer accounts on 2026-08-16. If you saved a model Groq shut down, it stays selected, because enterprise accounts can still use some of them; **Settings > AI & Models** explains this and offers the replacement, and a refused request now names it.
- When a shell command is refused because nobody can approve it in an unattended run, the agent is now told why — the rule or boundary that stood in the way — and that no approval can be asked for. Before, it was told only that the command "was not approved", and the logged event carried no reason either.
- Data a program only prints, as in "print the table as CSV", and the file in a sample command's redirect, as in "when run with `node extract.js a.out > out.json`", are no longer treated as files the task has to save.
- A task whose first step could not read something, but which then got the work done another way and checked it, is reported as done instead of "Partly done". The failed look-up no longer decides the outcome once every later step finished and a check passed.
- A step that names a file outside the project folder, such as `/etc/app.cfg` or `/usr/local/bin/tool`, now counts as done when a shell command writes that file, also when a later part of the same command fails. Before, CoWork stopped such a step after a few rounds and called the task failed. Rounds spent building or installing also no longer use up the limit meant for steps that only read.
- `cowork tools auto-approve run_command on` now really lets `rm` run without asking, as it says it does. The setting was checked against the same list that decides whether a command needs consent at all, so `rm -rf build` kept asking; an unattended run with no one to answer then ended there. Taking another identity (`sudo`, `doas`), overwriting a device (`dd`, `mkfs`, `diskutil`) and `shutdown` or `reboot` are never cleared by the setting, not even hidden behind `bash -c` or a variable, and discarding Git changes, force-pushing and publishing still need consent. Only the CLI command covers `rm`: the desktop switch "Auto-approve safe commands" still leaves `rm` asking. If you turned the setting on with the CLI before this change, run the command again to include `rm`.
- A task that says "implement the provided `BaseTerminal` interface" is no longer taken for a request to build a web page. CoWork then looked for a rendered app, found none and reported the finished work as failed; only "user interface" counts now.
- A step that failed to write its file no longer fails the whole task once a later recovery step has written it. Before, the task was reported as failed although the work was done. The recovery step must really have changed the file.
- A command that only mentions `sudo`, `rm` or another sensitive command — in a quoted string, a commit message or a file it writes — no longer needs your consent. The guard now reads where a command runs, and still asks for `sudo apt-get install`, `rm -rf build` and anything it cannot read plainly, such as `bash -c` or a name from a variable.
- A command that only names `dd`, as in `for x in ls dd od; do command -v "$x"; done`, or only reads with it, as in `dd if=archive bs=1 count=160 | od -c`, is no longer blocked or held for consent. A `dd` that writes a file or a device, or that could, is handled as before.
- A task that asks for one file or another, such as "`a.txt` or `b.txt`", now counts as done when either is saved. Before, CoWork wanted both and reported the task as partly done.
- Reading an image or another binary file as text now fails with a clear message. Before, the agent got the raw bytes, which filled its context and told it nothing.
- A coding task that mentions a simulator, a calculator, a terminal, mail, music or a preview no longer loses its shell. CoWork read those words as a request to drive a desktop app; it now needs app context, such as "Calculator.app", "the Notes app" or "open Preview".
- A command that times out after starting a daemon, such as a mail server, now ends at its time limit and returns its output. The daemon kept the command's output open, so the call ran on for minutes, ended as "Outcome unknown", and every later command in the task was refused.
- When the agent runs a pytest file with plain `python`, such as `python3 test_app.py`, the result now says that no test ran. Before, the silent exit looked like a pass, and the task could be reported as checked although nothing was.
- A bot responsibility now runs on a model without a known price instead of failing with "No model price is available to enforce this task's spending limit". Its cost budget can't be applied there, so its token budget is the only limit; the responsibility form says so. Other tasks with their own cost budget still refuse such a model.
- Unattended runs, such as `cowork run` in a container, are no longer offered tools that need a person's consent, such as the browser and image analysis. Before, the agent called one, was refused, and the run stopped to wait for an answer nobody could give. A saved rule that allows such a tool keeps it available.
- A request that says what the user will do, such as "when I run your test function, it should print the results", is no longer read as an order to run tests. Before, a finished task could be reported as partly done because no known test command had run.
- `compile_latex` now works on a computer without an OS sandbox, such as a plain Linux container, when the task runs in Full access. There the agent could already run `pdflatex` itself without a sandbox. Other access profiles still refuse, and the message now says why and what to do instead. Before, it refused everywhere and the agent kept retrying.
- Claude Code plan limits no longer show outdated figures as if they were current. A limit that has reset shows no percentage until it is read again, and another account's figures are removed. The panel updates about every five minutes while it is open, says how old its figures are, and tells you when a refresh failed or a limit could not be read. See [Plan limits](claude-code-runtime.md#plan-limits).
- A Claude Code session in **Full access** no longer stands still for hours when nobody answers an approval. After 15 minutes the step counts as not allowed, and the work goes on without it. See [Full access while you are away](claude-code-runtime.md#full-access-while-you-are-away).
- Fewer needless approvals: a variable named `dd` or the word "format" in a script is no longer taken for a command that erases a disk. In Full access, Claude Code also deletes files and puts back named files without asking. It still asks when that reaches far, such as the home folder, a whole project, a Git repository or a place the command doesn't tell for certain. See [Deletes in Full access](claude-code-runtime.md#deletes-in-full-access).
- Side Chat works beside a session that runs in Claude Code. It failed before; now your default connected model answers it.
- A session started without a folder no longer loses its files when the computer restarts. Its folder was in the system's temporary folder, which a restart empties; it is now in CoWork's data folder and counts under **Settings > Storage**. Folders of existing sessions stay where they are. A session whose folder has gone says so and goes on in an empty one, instead of failing. Leaving a **Temporary** session also deletes the files it made there.
- Going to another session and back no longer turns the pictures and file previews of a session into "Preview unavailable". They were looked up in the other session's folder and never tried again.
- The saved run time of a follow-up counts from the message that started it, not from an earlier or later one.
- "Tools used" and "Files read" count a whole session after it is reopened, not only its latest part.
- A finished turn shows its answer first and the player of its video right below, with even space around it.
- Sessions no longer open with a stock line ("I'll start by inspecting the relevant context…") when there is no first step to name.
- The session feed no longer moves each time a line such as "Thinking for 2 s" or "Preparing the next action" comes or goes, and pictures in it no longer turn into a grey box and load again while a session runs or when a turn ends.
- Fewer needless approval questions with **Full access**. Words such as "shutdown" or a variable named `dd` in a Python program or source file that a command writes, builds or runs are no longer taken for commands, also when the command builds in the background, runs a program with settings in front, or calls ffmpeg from Python. Real `rm`, `sudo` and `shutdown` commands still ask.
- In a Claude Code session, a file a command downloaded for reference is no longer shown as the result of the turn. It is still shown when the reply names it.
- Steps of a Claude Code session name the file they read, the site they fetched or the words they searched for. In the **Verbose** view, commands now stand where they ran instead of a few steps later.
- **Files read** in the task panel counts every file instead of stopping at 10, and lists the newest 20.
- The bar above the message box says what a running task is doing, for example "Writing a command", also when it shows changed files and results. The note about replies since your last visit goes away once you write in the session.
- The final check of a task now gets time that fits what it has to look at. It always ended after 120 seconds, so finished work with a few pictures and a video was reported as failed although the check was still going. The limit is now 5 minutes plus more for each file, up to 15 minutes, and a check that makes no progress for 150 seconds ends earlier. The check is also no longer sent after temporary files the task has since moved or deleted.
- A final check that runs out of time is now stopped. Before, the task was reported as unverified while the check went on in the background, still counted as running and still calling the model. The same goes for the sweep for stale notes and leftovers after a task. A check that was waiting when the app closed is no longer started again at the next launch.
- Waiting for a sub-agent that is still at work no longer shows up as a failure. The step and the plan card said "Using wait for agent failed" or "An activity failed" when only the wait had ended; they now say that the sub-agent is still running. A sub-agent that failed, was cancelled or does not exist is still shown as a failure.
- When the agent corrects a file it saved, it also stops if another file in the same correction changed in the meantime, such as the PDF of a Word and PDF pair. Before, such a PDF could be overwritten if its review had run out of time.
- A sentence that opens with an ordinal, such as the Turkish "49. kare üretildi." ("The 49th frame was made."), is shown as a sentence in agent messages. It used to look like item 49 of a numbered list. Real numbered lists are unchanged.
- A video or picture the agent made stays in view when its turn ends. It was folded away behind "Worked for ...", so only its file name was left.
- Videos in the chat play the original file, with its sharpness and sound, and open faster. When FFmpeg was installed, every MP4 was first turned into a small, silent, blocky copy; that now happens only for a file the app can't play itself.
- A system notification such as "Input needed" goes away once it no longer applies: when the request is answered, denied, dismissed or times out, from any window or channel, and when the task finishes, is stopped or is deleted. Marking a notification read or deleting it in the inbox closes the system one too. They used to stay in Notification Center until you cleared them, and a stopped task also kept its entry in the inbox.
- Asking for sub-agents in your own words ("spawn a sub-agent to…", "have separate agents look at…") now starts them. The plan got a step to hand out the work, but the tools for it were hidden from every step, so that step failed and no sub-agent ran.
- Asking for sub-agents in Turkish now starts them too, as in "bu işi iki alt ajana böl", "iki alt ajan başlat" or "bunu iki sub-agent ile yap". Only English requests were recognized. "Alt ajan kullanma" and work on the sub-agent screens do not count as a request.
- A task can now read up to 120 web addresses a minute with `http_request` or `web_fetch`; before, the 21st was refused. Requests that send or change data keep the limit of 20. A call refused by a per-minute limit is now recorded as `rate_limit_exceeded` and counted in `rateLimitBlocked`, not as a duplicate call.
- **Run now** on a routine that is turned off no longer says a run was requested when nothing started. The button is now unavailable in **Automations > Library** and in the routine settings until the routine is turned on.
- Files that a task changes with a shell command now count in its "files changed" and line totals, when the command names them. Before, only edits made with the file tools counted. The saved result of a finished task is now its final answer, not a longer text from an earlier step.
- The final check no longer passes because its reply contains words such as "complete" or "verified". "Complete, but the totals are off by 400" counted as a pass. The check's stated verdict decides, and the model is asked once for it when the reply gives none.
- When the final check finds a problem, the final message now opens with it in plain words, such as "The totals do not match: 900 against 1300", instead of with completion notes.
- The figures a final check measured, such as a word count or a test result, now reach the final message. When only you can finish a check, for example by signing in, the task ends as needing you and says what to do, instead of as failed.
- A step that fixes code no longer counts as failed because its plan did not name the file it would change. Tasks you ask to be read-only still fail when a file is edited.
- A step that runs the tests to reproduce a failure no longer counts as failed because those tests fail. A failed command now also reports its exit code instead of only "error".
- Stopping a terminal command while its shell was still starting now reports it as stopped, not as "Persistent shell unavailable".
- On an overloaded computer, a "matches" condition no longer treats text it had no time to check as not matching.
- On a slow disk, the connector pause journal no longer times out while it is created for the first time.
- Text in diagrams is easier to read, above all in the dark theme: labels on coloured boxes, notes, charts, timelines and packet diagrams no longer take a colour that disappears into the background.
- System notifications show an answer as plain text instead of with its formatting marks.
- Scheduled tasks can be created and edited in the browser app again, and opening a session there no longer shows "Action unavailable" notices.
- A bot's question about a change it wants to write stays open when the app restarts. Before, the change was marked as possibly made and the task was blocked, although nothing had been written.
- A new bot responsibility starts with a budget of 200,000 tokens instead of 8,000, which was too small for any run. A finished answer is also kept when an optional rewrite of it fails.
- A DeepSeek reply that was cut off on their side no longer passes for a finished answer. When DeepSeek is out of capacity, CoWork waits and tries again.
- `write_file` can create an empty file.

### Thanks

Pull requests in this release came from @akshit9162, @carrabre, @deiniellecruz, @garrett-serviss, @jmmunoz-code, @lwy785050-blip, @MikeiasYuri, @mnm364, @pcaarvalho, @robpalumbowow and @shmuelhizmi.

The notes for 0.5.62 to 0.5.66 left out the people who contributed to them: @AndreIsraelAO, @binyangzhu000-sudo, @danruif, @fab-keak, @FiendSaws, @HeyImBG, @hskl18, @leggetter, @LetMeSleep8h, @pcaarvalho, @pdonohoe02, @robpalumbowow, @rogerthat68, @s1reyash, @sachinkrgarg and @wang2-lat. Thank you.

## [0.5.66]

See [Release Notes 0.5.66](release-notes-0.5.66.md) for highlights and upgrade notes.

### Added

- `cowork run --no-step-limit` lets one step of a plan run as long as the task needs, instead of stopping after 15 minutes or 32 model turns. See [Task results and exit codes](cli.md#task-results-and-exit-codes).

## [0.5.65]

See [Release Notes 0.5.65](release-notes-0.5.65.md) for highlights and upgrade notes.

### Added

- [Live session](live-session.md) (macOS): press Control+Shift+L in an app and say what you want. CoWork does it in that app while you watch, without talking, and then waits for your next request; your keyboard and mouse always come first. It replies only to answer a question, ask you back or say something failed, in the pill, or out loud with **Speak replies** on. Turn it on in **Settings > Voice Mode > Live session**, pick the voice model and quick checks, and set spending caps. Risky actions wait for a click. When a request needs your pointer, such as a click or a drag in a web page or drawing, CoWork asks once per session to use your mouse and keyboard, and pauses the moment you touch them. With the mouse allowed, a request can move the session to another app ("put these in Reminders"); a blue dot marks each pointer action's point, and an amber ring marks what a confirmation waits on. The [Live session guide](live-session-guide.md) walks through a first session with examples of what to say.
- **Projects**: turn a folder into a project with a goal and a short plan. CoWork runs the steps, keeps going after a restart, and lists what needs you and the finished files. Open it from **More > Project plan** or a folder's **Plan work**. See [Project outputs and revision review](project-delivery.md).
- **File checks**: CoWork inspects the Office files, PDFs, text, HTML, data and images a turn saved, lets the agent correct a concrete problem, and checks the new version again. The turn shows what was checked and what remains. See [Reviewing the work before delivery](artifact-review.md).
- **Linked memory**: let CoWork recall notes you keep elsewhere, read-only: a Markdown file, a folder, an Obsidian vault, a Git repository, Notion, an MCP server, Supermemory, Letta or GBrain. Set it up in **Settings > Memory > Linked memory**. See [Linked memory](memory-engine.md#7b-linked-memory-notes-kept-elsewhere).
- **Memory for other agents**: coding agents and MCP clients on this computer can search an owner-safe part of CoWork's memory through `cowork mcp serve --memory`, `cowork memory search` or a local endpoint with tokens you can revoke. They cannot write to it. See [Memory engine](memory-engine.md#7b-linked-memory-notes-kept-elsewhere).
- **Pause external writes**: stop connector, API, shell and browser actions for every agent in a workspace, review the calls already sent, and resume after a confirmation. The pause survives a restart. CoWork also pauses by itself when a connector's read-back contradicts an update it just made. See [Emergency pause](enterprise-connectors.md#emergency-pause-for-external-writes).
- **Verified record updates**: updates to Salesforce, Jira, HubSpot, ServiceNow and Zendesk show the proposed change before approval, are read back afterwards, and are not sent twice when a reply is lost. Closing a support case can require evidence that it is resolved. See [Verified record updates](enterprise-connectors.md#verified-record-updates).
- **Guided Salesforce work**: search accounts and cases, prepare an account brief, review queues or schedule a weekday morning review. New installations start with guided reads; broader queries and record changes are separate choices. See [Salesforce CRM](enterprise-connectors.md#salesforce-crm).
- **Taste profile**: save what you make, the looks you like and a few references, and design work starts from them. Add it during onboarding or in **Settings > Personality > Taste**.
- **Examples to match**: give a bot up to five pieces of finished work, and its tasks follow their structure, length and tone without reusing their facts. Add them in **New bot** or **Edit bot**.
- **Finished work in the examples gallery**: **Home > Browse examples > Finished work** shows eight finished results you can open, download or turn into a draft. See [Finished work](finished-work-examples.md).
- **Find and reuse past outputs**: **Library** searches every saved output by file name, returns to the session that made a file, and attaches it to the draft of a new one. See [Feature Tour](feature-tour.md).
- **Open a search result at the message**: in **Cmd/Ctrl+K > Messages**, results are grouped by session, and each one opens the session at that message with the phrase highlighted.
- **Choose connectors for one task**: **Task connectors** in the new-session composer turns configured MCP servers off for that task only. See [Feature Tour](feature-tour.md).
- **See a routine's next run before saving**: **Create routine** shows the next date, time and timezone, and saves only a schedule that still matches. See [Task Automations](task-automations.md).
- **Incident review and detection coverage**: after a pause, review the affected calls and records and note what was corrected. **Detection coverage** shows which external actions were checked in the last 24 hours. See [Incident recovery](enterprise-connectors.md#incident-recovery).
- **Case closure pilot in Usage Insights**: counts each verified case once across retries and tasks, with model cost, review time and a printable decision memo. See [Case closure pilot](features.md#case-closure-pilot).
- **Proof Lab**: `/proof` searches for Lean 4 proofs and counterexamples and checks each candidate against a locked statement, with a receipt you can replay. See [Proof Lab](plugin-packs.md#proof-lab).
- **Models and providers**: GPT-6.3 Astra on ChatGPT, OpenAI and compatible routes, and presets for Atlas Cloud, Atlara, Hopscotch, bf16.ai, Cheaper Inference and Scrokroad. Floo joins the hosted MCP servers. See [Models and Access](providers.md).
- **Game brief (`.cowork/GAME.md`)**: an optional one-page brief for the game in a workspace (engine, launch, controls, core loop, a two-take check and limits), set up from **Settings > Memory > Settings > Advanced > Workspace kit > Game brief**. CoWork reads it on game tasks only, shows a **Game brief** receipt under **Memory used**, asks before every agent edit to it, and lets games be played in previews with key presses and a state read. In a game workspace every paid generation call asks you when you can answer; unattended runs may only make paid calls with a listed price inside the per-task limit, and a figure in the brief never approves spending. Comes with the bundled **Playable Game Loop** skill and a Build gallery starter. See [Game Brief](game-brief.md).
- **Checks a session must pass before it finishes**: a `before_finish` lifecycle hook, such as `npm test`, sends its output back to the agent when it fails, for up to three rounds; if it still fails, the answer says so and the session counts as a partial result. See [Getting Started](getting-started.md).
- `cowork run --trajectory <file>` [records what the agent did](cli.md#recording-a-run-as-a-trajectory) as an ATIF document that evaluation tools can read.
- `cowork run` can set the [reasoning effort, context window and reply limit](cli.md#choosing-the-model-for-one-run) for one task, and send earlier reasoning back to custom endpoints that expect it.
- [Review an uncertain change](work-session-model.md#recovery-actions) after stopping or reopening a task. Record what you found without repeating the action. If only an independent check failed, you can retry verification on the saved result.
- [Project deliverables](project-delivery.md) can require text, a file or a receipt. Approval applies to the file revision you reviewed. If its contents change, CoWork keeps the earlier decision and asks for a new review.
- [Standalone Linux command line](cli.md#first-run): `cowork` for Linux x64 with its own Node.js, for containers and CI jobs that have neither Node.js nor npm.

### Changed

- **Home starts with the composer**: waiting, active and recent sessions sit under it, drafts stay with their folder, and a turn's files tell repeated names apart. An open document refreshes after a write and asks before replacing your unsaved edits. See [The core desktop experience](core-desktop-experience.md).
- **Faster with long histories**: switching sessions, searching a workspace, ranking memory and streaming replies do less repeated work, and the diagram library loads with the first diagram instead of at startup. See [the measurements](runtime-benchmarks-2026-12-14.md).
- **Bundled skills ask before they act**: developer growth analysis, Calendly and iOS development show the target and the exact change before they send, cancel or erase something. Playwright QA fixes code only when the request asks for a fix.
- **Reporting a failed session fills in the basics**: **Report an issue** in **Session diagnostics** now opens the GitHub issue with the app version, system and status codes already in it, and says plainly that the rest still has to be pasted. Error text, the model and the session ID stay on the clipboard for you to check first. See [Getting Started](getting-started.md#task-view-right).
- **OpenAI voice moved to current models**: OpenAI shuts down `tts-1` on January 6, 2027 and `whisper-1` on February 26, 2027. OpenAI speech now uses `gpt-realtime-2.1-mini` and transcription `gpt-transcribe`, in the app and in the OpenAI transcription skill. The Nova, Onyx and Fable voices are gone from OpenAI's new API, so a saved one becomes Marin, Cedar or Ballad; seven more voices are in **Settings > Voice**. OpenAI voices now speak at up to 1.5x, long texts are read in full (up to 25,000 characters), and narration made with OpenAI or the system voice is saved as `.wav`. Azure OpenAI deployments are unchanged.
- **Sidebar notices are a card deck**: notices above **Automated sessions** now show as stacked cards with a short description and an action button. Drag or flick the top card sideways to see the next one, use the dots or the arrow keys, and close one with its X to hide it for good. See [Sidebar Notices](sidebar-notices.md). [Watch it (13 s)](https://coworkosapp.com/clips/notice-deck.mp4).
- **CLI exit codes changed for partial results.** Following a partly finished task now exits with `1` instead of `0`. Results needing a person exit with `3`. Remote follow checks the current run after reconnecting. JSONL followers emit a final `task_outcome` record and keep startup diagnostics on stderr. [Task results and exit codes](cli.md#task-results-and-exit-codes)
- Direct and routed DeepSeek V4 Pro continuations now default to 16,000 tokens under equivalent settings. [Budget limits and overrides](providers.md#output-budgeting)

### Fixed

- Typing Chinese, Japanese or Korean with an input method no longer closes the candidate window in the composer.
- `cowork sessions prune` stops with an error when a time, token or cost filter cannot be read. It used to ignore the filter and select more sessions.
- A follow-up that asks to sort a workbook now has to save the workbook. If the file did not change, the turn says so and counts as partly done.
- A paused task in WhatsApp and other text channels now says why it paused, and direct and group messages from hidden WhatsApp numbers reach the right chat.
- Home opens in a paired browser that has an active workspace.
- **Local models with a 16K context window reach their first tool call**: a fixed 8,000-token reply reserve took half of a 16K window (for example Ollama at `COWORK_OLLAMA_NUM_CTX=16384`), so a file-producing step could stop with `CONTEXT_CAPACITY_RECOVERY_EXHAUSTED` before any tool ran. Windows under 32K now keep a quarter of the window for the reply, each request carries only the tool definitions that fit the window (the step's own tools are always kept), and if the task still does not fit, the error names the window and the setting to raise. See [Context Compaction](context-compaction.md#small-context-windows).
- `cowork run` finds its bundled skills, plugin packs and connectors when it is started in another folder.
- A task that saved the requested file no longer ends as partly done when a command runs after the save.
- Mentioning an external agent in a question or quoted text no longer triggers delegation. The first task can be retried after a lost response without creating a second task or team.
- `cowork providers configure` no longer puts the API key in the arguments of the process that saves it, where other local accounts could read it. This applied even when the key came from an environment variable. [Saving a provider key](cli.md#saving-a-provider-key)
- A long summary or a file from earlier work can no longer satisfy a failed write. A partial result, missing required verification or explicit provider refusal keeps dependent work blocked.
- When a successful write is recorded just before a crash, CoWork checks the saved step before resuming. If the step cannot be safely skipped, it asks you to review the change.
- Memory and mailbox search now compare whole Turkish, accented and non-Latin words in their similarity ranking. Letters such as ç, ğ, ı, ö, ş and ü were dropped before ranking, so words were compared as fragments. Affected entries are re-indexed automatically after the update.
- Memory and mailbox similarity ranking now treat Turkish ı, I, İ and i as the same letter, so "ığdır" matches "Iğdır" and "IĞDIR". Affected entries are re-indexed automatically after the update.

### Security

- **Folder rules can no longer be sidestepped by spelling**: a denied or protected folder is now matched whatever its letter case (macOS and Windows) or accent encoding (macOS), and a file whose name starts with two dots no longer counts as outside its folder.
- **API keys with hyphens are redacted** from notes and memory before they reach a prompt.
- **WhatsApp library update**: Baileys 7.2.4 and a patched libsignal include the fixes for the December security advisories.
- **Irreversible commands need your OK**: commands that discard uncommitted work (`git checkout -- .`, `git restore .`, `git clean -xfd`, `git stash drop`), rewrite or delete shared branches (`git push --force`), merge a pull request (`gh pr merge`), publish a package (`npm publish`) or destroy infrastructure (`terraform destroy`) now ask first, as `rm` and `git reset --hard` already did. Full access, which never asks, refuses them unless you saved an allow rule for that command. An allow rule for `git push` no longer covers `git push --force`. See [Irreversible commands](permission-system.md#irreversible-commands).
- **Automatic review checks the whole command**: in **Approve for me**, a safe read such as `git log` was approved without asking even when another command followed it on a new line or after `&`. Such commands now ask, as they already did after `;`, `&&` or `|`.

## [0.5.64]

See [Release Notes 0.5.64](release-notes-0.5.64.md) for highlights and upgrade notes.

### Added

- **Sessions in tabs**: Cmd-click (Ctrl-click) a session, or **Open in new tab** in its **…** menu, to keep several open and switch with one click. See [Keyboard shortcuts](keyboard-shortcuts.md#tabs). [Watch it (26 s)](https://coworkosapp.com/clips/tabs-for-sessions.mp4).
- **Float or dock the task panel**: float it as a card over the session, drag it to the edge to dock it, or drag it out again. See [Getting Started](getting-started.md#task-view-right). [Watch it (23 s)](https://coworkosapp.com/clips/float-the-panel.mp4).
- **What needs you comes first**: a session waiting on an approval or a question moves into **Needs you** at the top of the sidebar and goes back to its place once you've answered. See [Getting Started](getting-started.md#sidebar-left). [Watch it (22 s)](https://coworkosapp.com/clips/needs-you-first.mp4).
- **Three ways to send while the agent works**: Enter steers the current run, Cmd/Ctrl+Enter sends after this run, and Cmd/Ctrl+Shift+Enter starts a separate session in the background. See [Keyboard shortcuts](keyboard-shortcuts.md#sending-while-the-agent-works). [Watch it (28 s)](https://coworkosapp.com/clips/steer-while-it-works.mp4).
- **Point at part of a web page**: **Edit** in the web page viewer lets you click an element and say what to change; the agent gets your words and the element. See [Web Page Artifacts](web-page-artifacts.md#changing-part-of-a-page-edit). [Watch it (28 s)](https://coworkosapp.com/clips/point-and-edit.mp4).
- **Format spreadsheet cells**: a formatting bar in the spreadsheet viewer sets bold, italic, text and fill colour, alignment and number formats for the selected cells, saved into the workbook. See [Spreadsheet Artifacts](spreadsheet-artifacts.md#spreadsheet-interaction).
- **Point at a part of a slide**: in a full-screen deck, **Point** and click a title, text box, picture, table or chart, then say what to change there; the agent gets the slide and that element. See [Presentation Artifacts and PPTX Preview](pptx-generation-and-preview.md).
- **Comments pinned on an image**: in an image from the session, pin comments where things should change and ask for them as one edit, saved as a new version; earlier versions stay in a strip beside it. See [Getting Started](getting-started.md#task-view-right).
- **Your own sidebar sections**: move sessions into sections you name from their **…** menu; sections fold, and can be renamed, reordered or removed. See [Getting Started](getting-started.md).
- **Old sessions**: **Settings > Storage** archives idle sessions and deletes long-archived ones automatically, or now after a preview; pinned and running sessions are never touched. See [Getting Started](getting-started.md).
- **@-mention an open browser page**: the `@` menu lists pages open in the session's browser; picking one links it and names its tab. See [Composer Mentions](composer-mentions.md#open-browser-pages).
- **Bookmarks on turns**: bookmark a turn from your message and jump back from the session's **…** menu. See [Getting Started](getting-started.md#task-view-right).
- **Lifecycle hooks with a trust review**: a workspace's `.cowork/policy/hooks.json` can run commands before or after the agent's tools, after file edits and when a session finishes; each runs only after you approve its exact content in **Settings > System > Lifecycle hooks**, in the OS sandbox without network. See [Getting Started](getting-started.md).
- **What CoWork may do on each site**: in **Settings > Browser**, set Browse, Act, Download and Upload to Allow, Ask or Block for each website. See [Downloads, Uploads, Dialogs, And Permissions](browser-workbench.md#downloads-uploads-dialogs-and-permissions).
- **What went wrong, and what to do**: errors in a session say what happened in plain words, with buttons for the next step (AI settings, switch model, try again, the provider's status page, permissions, diagnostics). See [Getting Started](getting-started.md#task-view-right).
- **Review an agent's changes and put back one file or one change**: **Review** at the end of a turn lists each file's changes; **Revert** puts back a single change, **Revert file** a single file, and the rest stays. The agent is told what you put back. See [Getting Started](getting-started.md#task-view-right). [Watch it (31 s)](https://coworkosapp.com/clips/undo-a-file.mp4).
- **Retry a reply with a change**: **Retry** under the last reply redoes it as is, shorter, more detailed or with a change you type, and keeps every version to flip between. See [Getting Started](getting-started.md#task-view-right).
- **Rules for each connector**: write your own rules for an MCP server ("Never delete tickets"); the agent sees them with each of its tools, and calls that can change something ask you first, showing them. See [Getting Started](getting-started.md).
- **Setup for new worktrees**: per workspace, files to copy into each new task worktree (such as `.env`) and a setup command the agent runs there first. See [Build in a Git worktree](worktrees.md#setup-for-new-worktrees).
- **Temporary session**: a session that keeps no memory and is deleted for good once you leave it. See [Getting Started](getting-started.md#task-view-right).
- Build personal apps from a description, save workspace records, revise the app with version history, and share templates. The Client follow-ups starter lets you create a Gmail draft after reviewing the account, recipient, and message. [Personal apps](personal-apps.md)
- Import a folder of receipts or notes into a personal app. Select the files, review and correct the fields, then save the records. The app recognizes sources imported earlier. [Folder imports](personal-apps.md#import-a-folder-of-receipts-or-notes)
- Schedule, edit, or cancel one-time reminders on a personal app record. Open the record from the notification, even after restarting CoWork. [Record reminders](personal-apps.md#set-a-reminder-on-a-record)
- Refresh an imported personal app record from an updated file or pasted text. Review current and suggested values, then choose which fields to replace. [Source refresh](personal-apps.md#refresh-an-imported-record)
- Link records across collections and show the same records in a table, board, or calendar. The Project tracker starter links tasks to projects and supports board moves and due dates. [Collections and views](personal-apps.md#link-records-and-switch-views)
- Calculate numeric fields, chart grouped counts and totals, and attach local files to personal app records. The Work estimates starter demonstrates all three. [Charts and formulas](personal-apps.md#calculate-values-and-chart-records)
- Review how field changes and deletions affect saved personal app records before applying them. See record counts, before-and-after examples, and values that need attention. [Schema migration previews](personal-apps.md#review-a-schema-migration)
- Update an installed personal app from a newer template file. Review field, view, action and record changes before applying the update to the same installation. [Template updates](personal-apps.md#update-an-installed-app-from-a-template)

- **Follow up on pull requests the session opened**: a chip beside the session title shows each GitHub pull request the agent opened, with live checks, review, comments and what blocks the merge. **Repair** asks the agent to fix failing checks, address review comments or update with the base branch. Status is read with your `gh` sign-in. See [Getting Started](getting-started.md#task-view-right).
- **Vocabulary for speech-to-text**: **Settings > Voice > Vocabulary** lists names and words speech-to-text should get right, one per line. OpenAI and Azure Whisper get them as a transcription hint, for the message box, dictation, voice tasks and the meeting recorder. See [Keyboard shortcuts](keyboard-shortcuts.md#dictating-into-any-app-macos).
- **Fix a memory where it was used**: under a reply, each fact in **Memory used** now has **Why**, **Correct** and **Delete**. See [Getting Started](getting-started.md#task-view-right).
- **Turn off single connector tools**: **View tools** on an MCP server lists its tools with a switch each; a tool turned off is never offered to the agent and a call to it is refused. **Refresh tools** asks the server for its list again. See [Getting Started](getting-started.md).
- **When a scheduled task notifies, and when it ends**: each scheduled task has **Notify me** (after every run, only when a run needs attention, or never) and repeating ones an optional **Ends on** date. See [Task Automations](task-automations.md#schedule-presets).
- **While you were away**: opening a session that got replies since you last looked shows how many, with **Jump to the first**. See [Getting Started](getting-started.md#task-view-right).
- **Diagram toolbar and Ask to fix**: Mermaid diagrams in replies have **Source**, **Copy source** and **Save PNG**; a broken interactive answer has **Ask to fix**. See [Getting Started](getting-started.md#task-view-right).
- **Reconnect a built-in integration from the task**: the **Connect** card now also covers Google Workspace, Notion, Box, OneDrive, Dropbox and SharePoint. It appears when a call to one of them fails because it needs sign-in, or when the task needs one that is turned on but signed out. **Open settings** opens that integration's page in **Settings > Integrations**, and the card closes by itself once you have signed in there; the task then retries. See [Remote MCP servers with OAuth](remote-mcp-oauth.md#built-in-integrations).
- **Pick the microphone**: **Settings > Voice > Microphone** chooses the microphone CoWork records from, by name, instead of always the system default. The message box, dictation into other apps, voice tasks and the meeting recorder all use it, and the same picker sits under the dictation and voice task checklists and in the meeting recorder's settings. If it isn't connected, the system default is used until it is. See [Keyboard shortcuts](keyboard-shortcuts.md#dictating-into-any-app-macos).
- **Mention an earlier session**: type `@` in the message box and pick a session from **Sessions** to point the agent at it. It reads that session's conversation (only sessions you mentioned yourself) to continue from, compare with or build on it. In the sent message the session shows as a link that opens it. See [Composer Mentions](composer-mentions.md#sessions).
- **Secrets**: **Settings > Advanced > Secrets** keeps API keys and tokens the agent can use without seeing them, each sent only to the sites you list. When a task needs one you haven't added, the session shows a card naming the site it would go to; paste it there and the task continues. A secret already saved for those sites is used at once. CoWork asks you before every request that uses a secret. The old request box in the session's side panel is gone. See [Secrets](secrets.md).
- **Record a meeting on this computer**: **Settings > Integrations > Meeting recorder** (or **Record a meeting** in the command menu) records the microphone and, by default, the computer's sound, which is how the other people on a call are heard. A pill in the corner shows it's recording. It's written down by your speech-to-text provider a few minutes at a time while you talk, and saved as a meeting transcript the agent can read. **Write notes** starts a session that turns it into notes with decisions and action items. A recording cut short by a quit or crash is saved when CoWork starts again. See [Meeting Artifacts](meeting-artifacts.md#recording-a-meeting-on-this-computer).
- **Start or steer a session by voice** (macOS): turn on **Start or steer a session by voice with ⌃⇧Return** under **Settings > System & Security > Menu Bar**. From any app, press **Control+Shift+Return**, say what you want done and press it again. The pill shows what it heard for 3 seconds (**Send now**, or Esc to cancel), then a new session starts in the background in your most recent workspace. While a session of yours is working, click the pill's **To:** chip to send your words to it instead, as a message that steers it. **Open** on the pill shows the session. Spoken requests can't use the tools that change CoWork's own settings, persona or rules. See [Keyboard shortcuts](keyboard-shortcuts.md#starting-or-steering-a-session-by-voice-macos).
- **Security findings workbench**: a full audit's `findings.json` now opens in the side panel as **Security findings**, highest severity first. Each finding shows who can exploit it, how it happens and the suggested fix. **Fix it** asks the agent in the session to make the smallest fix and add a test; **Check if it's real** asks it to validate an unconfirmed finding. **Mark fixed**, **Accept risk** and **Not a problem** are kept by CoWork, with a copy in `triage.json` beside the findings that the next audit lists in its report. See [Security Findings Workbench](security-findings-workbench.md).
- **Keep a file current**: right-click a file the agent wrote and choose **Keep current…** to have the agent update it every hour, day, weekday or week, as a follow-up in the same session or in a new session each time. The file's chip shows that it is kept current, and the same menu offers **Update now**, changes and **Stop updating**. It is saved as a routine. See [Task Automations](task-automations.md#keeping-a-file-current).
- **Build a generated app to preview it**: opening an unbuilt React, Vite or Next.js project in the web page viewer (including a Vite project's own `index.html`) now says it needs a build and offers **Build and preview**, which asks the task to build it under its usual approvals; the built page appears when the build lands. Built Vite pages also render now: their module scripts used to run before the page's elements existed. See [Web Page Artifacts](web-page-artifacts.md#building-a-project-to-preview-it).
- **Point at what to change in a generated page**: the web page viewer has **Edit**. Click it, click the part of the page you want changed, describe the change, and press Enter: it goes to the task naming that element (file, selector, text). The page file itself is untouched. See [Web Page Artifacts](web-page-artifacts.md#changing-part-of-a-page-edit).
- **Sign in to an integration from the task**: when a session you started needs an MCP integration that is signed out, a **Connect** card asks you to sign in. **Sign in** opens the server's own sign-in page (for OAuth servers) or **Open settings** goes to MCP Servers; the card closes once the server connects and the task retries the call. **Not now** lets it go on without it. Only integrations you set up are offered, and only in sessions you started. See [Remote MCP servers with OAuth](remote-mcp-oauth.md#signing-in-again-from-a-task).
- **Find in session**: **Cmd/Ctrl+F** in an open session searches its messages (your prompt, your follow-ups and the replies), highlights the matches and moves between them with Enter and Shift+Enter, scrolling to matches in parts of a long session that aren't drawn yet. **Search earlier messages** loads older history first. Steps and tool output are not searched. See [Keyboard shortcuts](keyboard-shortcuts.md#finding-text-in-a-session).
- **Session actions in the command menu**: while a session is on screen, **Cmd/Ctrl+K** also offers its actions: find, rename, pin, fork, side chat, create routine, copy as Markdown, copy link, copy working directory, diagnostics and archive. See [Command menu](command-menu.md).
- **Session diagnostics**: a session that failed or hit an error offers **Diagnostics** under the error, in the **…** menu and in the command menu. It shows the app version, model, settings and errors (not your messages or files), with folder names, emails and anything shaped like a key masked, and can be copied or taken to a new GitHub issue. Error text appears as written, so read it before sharing. See [Getting Started](getting-started.md#task-view-right).
- **Dictation keeps the recording when speech-to-text fails**: the pill offers **Try again** for 15 seconds, sending the same recording once more. A checklist under **Dictate into any app with ⌃⇧Space** shows whether the speech-to-text provider, Microphone and Accessibility permissions and the shortcut are ready, with a fix for each. See [Keyboard shortcuts](keyboard-shortcuts.md#dictating-into-any-app-macos).
- **Context meter**: the session composer shows how full the context was on the latest turn. See [Context compaction](context-compaction.md#context-meter).
- **Long pastes become an attachment**: pasting more than about 5,000 characters or 100 lines adds a **Pasted text.txt** attachment instead of filling the message box, with **Put it in the message instead** to undo. See [Getting Started](getting-started.md#task-view-right).
- **Find files from the command menu**: **Cmd/Ctrl+K** now finds files anywhere in the current workspace by name or folder, in the combined view and on a new **Files** tab. Enter opens the file in the file viewer. Hidden files, dependency and build folders, and symbolic links are skipped; in a very large folder only part is searched, and the Files tab says so. Not available in the app served in a browser. See [Command menu](command-menu.md).
- **Run a message in the background**: while the agent works, **Cmd+Shift+Enter** (Ctrl+Shift+Enter on Windows and Linux) starts a new session from the conversation so far and works on your message there, while the current session keeps going. You stay where you are; a notice with **Open** names the new session. It works in the same folder with the same access, takes text only, and isn't available in the app served in a browser. See [Keyboard shortcuts](keyboard-shortcuts.md#sending-while-the-agent-works).
- **Dictate into any app (macOS)**: with **Dictate into any app with ⌃⇧Space** turned on in **Settings > System & Security > Menu Bar**, press **Control+Shift+Space** in any text field, speak, and press it again. A small pill shows that CoWork is listening; your words are written down by the speech-to-text provider from **Settings > Voice** and pasted where your cursor is, and the clipboard is put back as it was. **Esc** cancels. Needs Microphone and Accessibility permission; without Accessibility the text is copied for you to paste. Off by default. See [Keyboard shortcuts](keyboard-shortcuts.md#dictating-into-any-app-macos).
- **Storage settings**: **Settings > Storage** shows how much space CoWork's profile folder takes, split into the database, backups, browser data, cache, undo history, Chronicle, files CoWork made, skills and tools, memory and the rest, with the free space on the disk. **Clear cache** empties the app's and the built-in browser's caches (sign-ins stay), and backups (database and memory copies made before upgrades and cleanups) can be moved to the Trash. See [Features](features.md#storage).
- **Import from Claude Code and Cursor**: **Settings > Import**, `cowork import --from claude-code|cursor` and the first-run offer now read `~/.claude` and `~/.cursor`. Your global `CLAUDE.md` or Cursor's User Rules become **Response guidance**; skills install through the security scan; MCP servers arrive switched off; `Bash(...)` and `Shell(...)` allow rules become command rules (shells, interpreters, wildcards and shell syntax stay approval-gated); and, for a chosen workspace, Claude Code's memory notes go to the memory inbox and Cursor's always-on project rules to the workspace's instructions. API keys and MCP servers that need a token come over only with the credentials box. See [Importing from Claude Code and Cursor](migrating-from-claude-code-and-cursor.md).
- **File tabs in the side panel**: opening another document, sheet, deck or page keeps the first as a tab, so you can switch back without finding it in the conversation again. Tabs show with two or more files (up to 8), name files with the same name by their folder, and close with × or a middle-click. Switching away from a file with unsaved changes now asks first, as closing it already did. See [Everything Workbench](everything-workbench.md#core-model).
- **Chronicle timeline and apps it never captures**: **Settings > Built-in Tools > Chronicle** shows the recent-screen buffer as a timeline (thumbnail, app, window and time, newest first) with delete, clear and **Don't capture <app>**. Chronicle takes no picture while an app on **Never capture these apps** is in front; password managers are on it by default. See [Chronicle](chronicle.md#what-the-ui-shows).
- **Always allowed apps for computer use**: when computer use asks to control an app, the card offers **Always allow**. That app is then controlled without asking (in the background and visibly) in sessions you start; bots and automated sessions still ask. Password managers, terminals, System Settings and CoWork itself can't be always allowed. **Settings > Built-in Tools > Computer Use (macOS)** lists the apps and removes them. See [Computer use](computer-use.md#always-allowed-apps).
- **Undo a turn's file changes**: the file line at the end of each turn shows the lines it added and removed and an **Undo** button. Undo lists the files and what happens to each, then puts them back as they were before that turn: changed and deleted files are restored, and files the turn created go to the Trash. It covers changes made with CoWork's file tools (write, edit, rename, copy, delete), not commands or other apps, and only when no file changed after that turn; undo the latest turn first to step back further. The agent is told which files were put back with your next message. See [Getting Started](getting-started.md#undoing-a-turns-file-changes).
- **Usage by kind of work and top sessions**: **Settings > Usage Insights** shows where model usage went (your sessions, sub-agents, scheduled and automated work, bots, API and hooks, and background work such as inbox replies) and the five sessions that used the most, sub-agents included. Click a session to open it. The split is by cost, or by tokens when nothing had a price. See [Features](features.md#usage-by-kind-of-work).
- **Group the sidebar by activity**: the sidebar's filter menu has **Group by activity**. It lists **Needs you** first (approvals, questions, finished sessions you haven't opened), then every other session by day across projects, and shows the first line of each finished session's result under its title. See [Getting Started](getting-started.md#orientation-where-the-new-product-surfaces-live).
- **Attach the window you are looking at (macOS)**: **Cmd+Shift+2** from any app attaches a picture of the window in front, plus a note with the app, window title, page address and text read from it, to the open session's message box, and brings CoWork forward. Nothing is sent until you send the message. Needs Screen Recording permission; turn it off in **Settings > System & Security > Menu Bar**. See [Keyboard shortcuts](keyboard-shortcuts.md#attaching-the-window-you-are-looking-at-macos).
- **Steer now or send after this run**: a message sent while the agent works can either steer the run at its next step (what Enter always did) or wait until the run finishes and then start a new turn. **Cmd+Enter** (Ctrl+Enter on Windows and Linux) sends the other way, and **Settings > Appearance > Composer** chooses which one Enter does. A waiting message shows on a line above the message box as **After this run** and can be edited until it starts. See [Keyboard shortcuts](keyboard-shortcuts.md#sending-while-the-agent-works).
- **Keyboard shortcut list and session shortcuts**: **Cmd/Ctrl+/** opens every keyboard shortcut in a searchable list (the command menu's new **Shortcuts** tab). **Ctrl+1–9** on macOS, **Alt+1–9** on Windows and Linux, open the session at that place in the sidebar list; **Cmd/Ctrl+Shift+U** goes to the next session waiting on an approval or a question, or finished and unread. The command menu also gains **Mark all sessions as read**. See [Keyboard shortcuts](keyboard-shortcuts.md).
- **Alert when a task finishes**: a task you started now raises a desktop alert when it finishes or fails while CoWork is in the background. **Settings > System & Security > Menu Bar > When a task finishes** chooses Never, When CoWork is in the background (the default) or Always. Scheduled tasks and bots keep their own notification settings.
- **Separate alerts for approvals and questions, and an alert sound**: **Approval alerts** and **Question alerts** turn the desktop alert off for each kind of request while the request stays in your inbox. **Alert sound** picks the system default, no sound or, on macOS, a named system sound.
- **The computer stays awake while a task runs**: CoWork holds off idle sleep while a task is executing and lets go when it ends or waits on you. The display can still sleep, and closing the lid still sleeps. Turn it off with **Keep the computer awake while tasks run**.
- **Asks before quitting while tasks run**: quitting CoWork while a task is executing now asks first, because quitting stops the task. Turn it off with **Ask before quitting while tasks run**.
- **Command menu**: **Cmd/Ctrl+K** opens a search box over actions (new session, Settings, every sidebar destination), your loaded sessions, Settings sections and message text in the current workspace. Arrow keys move, Enter opens, Escape closes; the tabs at the bottom narrow the search to one kind. Cmd/Ctrl+K used to focus the sidebar session search, which is still there to click. See [Command menu](command-menu.md).
- **Browser app: sign-ins survive a restart**: a browser signed in to the full app in a browser stays signed in when CoWork restarts. Through the public HTTPS address it is signed out after 30 days without use, or 90 days after signing in (before: 30 minutes idle and 24 hours at most). On this computer over `http://127.0.0.1` those shorter limits stay. The host keeps only a hash of each session cookie, in its encrypted settings. **Sign out all browsers**, turning the app off and changing its public address still end every sign-in. After a restart an open tab reloads itself once; file, artifact and terminal handles from before the restart stop working. See [Browser application preview](browser-preview.md).

### Changed

- **Command rules match whole commands, not chains**: an allow rule for a command (from **Always allow** or an import) now covers that command with more arguments, but not a longer program name (`git statusx`) or anything chained, piped or redirected after it (`git status; …`, `| sh`, `> file`). Those ask again. See [Access Profiles](access-profiles.md).

### Fixed

- **Settings > Import no longer stops with "Too many requests"**: previewing several sources, or changing the workspace or credentials box a few times, counted against the limit for real imports (5 a minute). Previews write nothing and now have their own, higher limit.

### Security

- **Update signatures use two algorithms**: release files are signed with both Ed25519 and ML-DSA-87 (post-quantum), and the app requires both before installing an update. The signature also covers the file's name, so an older signed file can't stand in for a newer one. This stays inactive until signing keys are generated. See [Release Signing](release-signing.md).
- **The SSH tunnel checks the server's key before connecting**: the built-in tunnel no longer accepts a server key it has not seen before. The host must already be in your `known_hosts`, or you compare its fingerprint and choose **Trust this host** in **Settings > Access > Remote Access**. A key that changes later is blocked with a warning. See [Remote Access](remote-access.md#host-keys-in-the-built-in-tunnel).

## [0.5.63] - 2026-11-15

See [Release Notes 0.5.63](release-notes-0.5.63.md) for highlights, upgrade notes and qualification limits.

### Added

- **Archived sessions can come back**: archiving used to be one-way. The sidebar search field's filter menu now has **Archived** in every theme and density. It lists archived sessions with their project and when they were archived, filters by the search text, and has a restore button; after a restore you can **Open** the session. Archiving from the sidebar row menu or from the task header's **Archive task** shows "Session archived · Undo" for a few seconds. The browser app doesn't offer **Archived** yet. See [Getting Started](getting-started.md#orientation-where-the-new-product-surfaces-live). (#865, #875)
- **Camofox browser (opt-in)**: CoWork can drive a [Camofox](https://github.com/jo-inc/camofox-browser) server you run on your Mac when you ask for it (`browser_provider: "camofox"`). Set it up in **Settings > Browser > Camofox**. The server must be on loopback with an access key, and Camofox must browse through CoWork's network-policy proxy with a password only CoWork and Camofox know: every new tab first proves that with a one-time check page, including for 127.0.0.1 and localhost, or CoWork refuses it. Camofox needs a small CoWork plugin for that last part, shown in Settings. Identities are per task by default, or per workspace if you choose. See [Camofox Browser](browser-workbench.md#camofox-browser). (#856)
- **cookies.txt import**: **Settings > Browser > Import** accepts Netscape `cookies.txt` files. Cookies are saved encrypted in the vault for Camofox (and can also sign in the in-app browser). With your approval each time, `use_saved_cookies` loads a site's saved cookies into a Camofox identity for that task only, which is deleted when the task closes Camofox; values never reach the model, and bots can't use it. See [Importing Cookies And Saved Logins](browser-workbench.md#importing-cookies-and-saved-logins). (#856)
- **Browser app: tab shows when a task needs you**: in the full app in a browser, the tab title shows how many sessions wait on you, as in `(2) CoWork OS`, and the tab icon gets a dot. When a task starts waiting while you are in another tab, the title alternates with the reason until you come back (not under reduced motion). Opt-in **Browser notifications** in the bell show the same alerts the desktop app gives while you are away from the tab, and clicking one opens the task. They need HTTPS or localhost, an open tab, and a desktop browser. Desktop is unchanged. See [Browser application preview](browser-preview.md#when-a-task-needs-you). (#892)
- **GPT-6.1 Terra**: available in the ChatGPT subscription, OpenAI API, OpenRouter and OpenCode model lists, with its own reasoning controls, and as a named Azure deployment. A ChatGPT subscription route no longer swaps a Terra selection for the default model. Seeing the model in the picker doesn't guarantee your account can use it. (#818)
- **LM Studio found at first run**: onboarding now looks for a running LM Studio server next to Ollama and offers **LM Studio · Local**, which sets up the OpenAI-Compatible provider with that server's model and no API key. Embedding-only models aren't offered. See [LM Studio (Local)](providers.md#lm-studio-local). (#847, #883)
- **Memory picks the notes that fit the task**: workspace and bot memory used to fill the prompt in file order, so early unrelated notes could push out a useful one near the end. CoWork now ranks the notes in the files a task may already read against your current request, adds up to five relevant ones per file and always keeps your typed rules and preferences, within the same budgets. Ranking is by shared words, so a synonym may still need an explicit recall. See [Selective memory recall](selective-memory-recall.md). (#871)
- **Dreaming lessons from checks that passed**: dreaming can propose a workspace lesson from a check that actually passed after a task completed (a command, a file that exists, an HTTP status), quoting the full check next to the lesson and the task it came from. Every such lesson waits for your review, and later dreams don't rewrite it. Private and no-memory tasks are never used. See [Lessons from execution](dreaming.md#lessons-from-execution). (#869)
- **Connectors describe their business records**: Salesforce, ServiceNow, HubSpot, Zendesk, Jira and Linear connectors now declare the records they hold (accounts, tickets, issues and so on), their fields, which fields hold personal data and what each tool does to them. CoWork reads this itself and never adds it to the model's tool list. A connector's claims can only make CoWork more careful, never turn a write into a read. See [Object Manifest](enterprise-connectors.md#object-manifest). (#850)
- **Quick Start in Simplified Chinese**: steps 1–4 of the Quick Start are translated in [zh-CN/getting-started.md](zh-CN/getting-started.md), linked from the Chinese README. (#855)

### Changed

- **Quieter running indicators**: the composer's stop button is a still square sized and aligned like the mic button beside it, and a running session's title in the sidebar gets a soft moving highlight instead of a spinning ring. (#827, #891)
- **Archiving waits for running work**: a session with work still running (including a running subtask) can't be archived, since an archived session would keep working with nowhere to show approvals. The Archive items are disabled with a hint while it runs. Archiving a project's sessions archives the idle ones and says how many running ones stayed. (#875)
- **Task framing uses your saved memory**: the short framing CoWork writes before planning now sees the same policy-filtered memory as planning and execution, so it no longer assumes there is no earlier agreement. When memory holds nothing relevant (or memory is off), it says the earlier agreement is unknown instead of asking the model to guess, and makes no model call. Reasoning models get enough output room to finish the framing, with one retry if they run out. (#872, #873, #874)
- **Build page task computer controls**: the computer, variant and branch pickers match the row's other buttons, an access-profile problem shows as a warning, and **Files for this computer** is a card with an `N in · N out` count and example paths. (#822)
- **Copy as Markdown includes the conversation**: **Task actions > Copy as Markdown** now adds each message under a `## Conversation` section, not only the title and opening prompt. (#875)
- **Delegating one task**: `orchestrate_agents` accepts a single task (1–8 instead of 2–8), and "Ask a helper agent…" or "Use a subagent…" counts as a delegation request. A helper asked only to answer no longer fails for missing verification evidence. (#883)
- **Plainer wording**: approvals read like "Allow CoWork OS to open a live canvas?" and "Continue this action only once.", scopes no longer end in "(ordinary)", provider failure replies name the cause (rejected key, rate limit, quota, context too long) instead of "an internal error", and the product is called "CoWork" throughout. (#883)
- **Vault references show as text**: key fields in Settings show `op://`, `bws://` and `bw://` references as plain text, since a reference only says where the key lives. A pasted key stays masked. (#849)
- **Browser app starts with your desktop look**: the full app in a browser uses the desktop's theme, style, accent and density until you change its look there. (#849)
- **Zendesk ticket search returns tickets**: `search_tickets` adds `type:ticket` when your query has no `type:` term. (#850)
- **Model prices and limits**: refreshed from models.dev. (#848, #879)

### Fixed

- **Answers and the conversation view**: code blocks and nested lists keep their indentation; a new file reads "Created a file" with the right line count instead of "Edited a file" with "+3 −2", and an edited file reads "Updated" instead of "Created"; underscores stay in names such as `run_command`; no empty "Worked / Done" block under finished answers; a stopped turn no longer shows the card echo as its answer; a finished canvas turn keeps its canvas card; long URLs and paths in your own messages wrap. (#820, #862, #863, #875, #883)
- **Follow-ups, retries and provider errors**: a follow-up sent while a task waited to retry no longer leaves the session queued for good; changing a provider's key or base URL in Settings reaches an open session on the next message; the status strip shows the retry countdown instead of disappearing; a short follow-up answer is accepted after two nudges instead of using up the turn budget; a failed follow-up stops showing "Working" within a second; an exhausted quota no longer says to wait a minute. (#863, #883)
- **Waiting for your answer**: a task paused to ask you something is shown as waiting for an answer, not as a recoverable session with a Resume button that would skip your answer or re-run the refused step; after you reply, "Response needed" clears; quitting the app no longer marks waiting sessions as interrupted so they resume on their own without your answer. (#867, #883)
- **Agent planning and step checks**: attaching a code-like file such as `.json` no longer asks for a project folder; "Summarize the attached files" with several files uses the normal plan; text requests that say draw, render or sketch ("render this table as HTML") no longer become image tasks; "Count the lines in …" is read-only; a step that found no source document no longer demands an edit; failures that merely mention "author", "1429" or "provided input" no longer pause the task for you; a failed or partly successful task no longer leaves a "Bootstrap artifact stub" file in your folder; session titles are never raw JSON; a build request in Plan mode explains that Plan doesn't change files. (#821, #822, #853, #862, #867, #875, #883)
- **Sidebar, status and composer**: a forked session reads "Ready" instead of "Queued" in the sidebar, dashboard and side chat; suggested-task cards show "Done" when the task finishes; the session dashboard headline no longer shows internal log lines, and page fetches read "fetched a page"; a draft keeps its Ask/Plan/Do mode across navigation and reload; Ask and Plan sessions show the mode picker again; a new session puts focus in the composer; Escape closes the "/" and "@" menus and the composer's other menus; the "/" menu stays inside the window on Calm Home; Enter sends **Reply instead** text. (#819, #849, #862, #863, #864, #867, #883)
- **Text prompts in the desktop app**: Rename task, project Rename, AgentMail's inbox display name and Inbox Agent's forward automation did nothing, because Electron doesn't support browser prompts. They now open an in-app text dialog. (#875)
- **Settings**: search finds newer settings (watchdog, Camofox, proxy, API key, LM Studio and more); sidebar items sit under the right headings; custom skills created in Settings are saved under a name taken from the skill and appear in the "/" menu (a skill saved earlier as `skills/.json` isn't recovered); the Assistant Name field can be cleared; repeated behavioral rules aren't sent twice; OpenAI-compatible **Test Connection** names the host and reason, and **Fetch Models** on an unreachable endpoint keeps the saved list; Managed accounts no longer claims to save on desktop; user-installed Feature Packs can be uninstalled; thumbs up/down survive a restart; Trace Debugger lists all workspaces and fits narrow windows; raw "Error invoking remote method" text is gone from Inbox, Agent Security and Event Triggers. (#862, #863, #867, #875, #883)
- **Automations**: the Builder's variable list offers only the trigger and earlier steps, by step name; its header buttons no longer wrap; the Scheduled Task dialog and Create routine close with Escape; Daily Briefing "All Workspaces" includes sessions without a folder. (#862, #863, #867)
- **Devices and Team**: **Add new device** checks the gateway URL and no longer saves a copy on every retry, **New device** clears the form, and the **This Mac** card on Team no longer opens a remote device. (#828, #863)
- **Appearance**: the Bots page follows dark mode in the Modern and Terminal themes; the window's vibrancy follows the app theme instead of the OS; example cards in the setup wizard and on the Bots page work again; the setup wizard's model picker no longer stays over the recap, and Back after "Personalize first" returns to the task picker; Usage Insights' heatmap colors are back. (#867, #877, #883)
- **Sites with bot checks in the in-app browser**: Cloudflare's "Just a moment…" check could loop. Two causes are removed: all WebSockets were blocked, and theme switching looked like automation. WebSockets now get the same domain policy as page requests, and the theme is set without that signal. Long-lived connections stay open for 10 minutes of silence instead of 30 seconds. (#815)
- **Developer tools in the sandbox**: `clang`, `git` and `make` failed inside the sandbox on a Mac with only the Command Line Tools ("unable to load libxcrun"), and on a Mac with Xcode the shims could not write their lookup cache. The sandbox now allows reading the active developer directory, the Command Line Tools folder and Xcode's license record, keeps the shims' cache in the sandbox's own temporary folder, and lets Xcode's build caches be written when the workspace allows writes. (#860)
- **English README on npm**: the npm and GitHub Packages pages for 0.5.61 and 0.5.62 showed the Simplified Chinese README, because npm packs every README at the package root and picked that one. The Chinese README moved to `i18n/README.zh-CN.md`, and the release now stops if a package ships any README besides `README.md`. (#817)

### Security

- **26 findings from a security assessment fixed**: 5 high, 15 medium and 6 low, across sandbox setup, file operations, email and network transport, approvals, browser access, remote devices and task ownership. Some changes are intentionally stricter: SMTP without verified TLS fails instead of sending credentials; recurring approvals ask once more under a stricter fingerprint; commands without network access on macOS can't start servers, including on loopback; URL installs fail when a proxy can't pin the destination; affected file operations refuse workspace symlinks; and read-only Git runs without configured helpers. See [Network and command behavior](access-profiles.md#network-and-command-behavior). (#878)
- **"matches" conditions can't freeze the app**: a crafted message or run value could make an event trigger's or a routine's "matches (regex)" check run for minutes on the main process. Every check now stops after 50 ms and reads at most the first 20,000 characters, a routine run has a 500 ms total for these checks, and patterns that don't compile or can take too long are refused when you save. (#866, #867, #881)
- **Event trigger changes from the app window are checked**: trigger add and update validate shape and size, refuse fields only CoWork sets, and can change only a trigger's name, description, on/off, conditions and cooldown, so the window can't rewrite what a trigger created by a routine does. (#867)
- **In-app browser keeps loopback out of reach**: with WebSockets allowed, the browser's proxy now refuses every route to this computer except approved local previews, including other loopback spellings, public names that resolve to 127.0.0.1 and DNS rebinding. `http://localhost/` on the default port now needs approval like any other port. See [Browser Automation](security-guide.md#browser-automation). (#815)
- **Skill files stay in the skills folder**: a new skill's id must be a plain file name, so a value sent from the app window can't place a skill file elsewhere. (#863)

### Removed

- **App calls no screen used**: 183 calls from the app window to the main process that no screen made, with their handlers, went away, along with 6 handlers the window had no way to reach and the unused `artifact:preview` stub; 197 channel names went with them (1,228 down to 1,031). Nothing you can click or configure changes. Calls that manage things the app still creates, such as uninstalling a personal Feature Pack or deleting an image profile, stay. (#852, #882)
- **Dead code and a lint setup nobody ran**: modules, helpers and types with no caller, a channel message-queue service that was never started, and a second ESLint configuration that reported over 10,000 problems and was not part of any check. `.npmignore` is gone too: the `files` list in `package.json` already decides what the npm package holds, and the published file list is unchanged. (#882)
- **Leftovers from that cleanup**: 27 service methods nothing called (with the unused stdio transport of the MCP host), the browser host's copies of 14 of the removed calls, and 77 type definitions that `preload.ts` repeated from shared code and now imports instead. (#882)
- **Root-level documents that duplicated `docs/`**: `GETTING_STARTED.md`, `IMPLEMENTATION_SUMMARY.md`, `PROJECT_STATUS.md`, `MIGRATION.md`, `SECURITY_COMPARISON.md`, `SECURITY_GUIDE.md` and `PRIORITIES.md`. The maintained guides are [Getting Started](getting-started.md), [Security Guide](security-guide.md) and [Migration](migration.md); `SECURITY.md` now points there. (#882)

## [0.5.62] - 2026-10-30

See [Release Notes 0.5.62](release-notes-0.5.62.md) for upgrade notes and validation scope.

### Added

- **Task computers**: opt-in Linux guest execution for commands, code, files, browser and desktop tools, with explicit imports/exports, human takeover, durable operation recovery and completion cleanup. Docker/Podman reuse the bot-desktop backend; Cua uses its installed Linux runtime. Existing task routes remain the default. See [Task computers](task-computers.md). (#774)
- **Recovery and review**: background jobs, queued follow-ups, event waits, unknown-outcome records, handoff packages, shared-change coordination, Build Compare, revision-aware annotations, connector write previews/receipts and memory-source freshness checks.

- **Open CoWork OS in any browser**: turn on **Settings > Web Access > Full app in the browser**, then choose **Open in browser**. The whole app opens signed in, with your workspace, chats, files, Git and terminal. No environment variable is needed any more.
  - `cowork web` does the same from a terminal; `cowork web link` prints a sign-in link for another device.
  - A sign-in link works once, for 90 seconds, and its code never reaches the server's logs.
  - **Sign out all browsers** (or `cowork web sign-out`) ends every browser session at once.
  - **Public HTTPS address** lets browsers on other devices sign in through Tailscale Serve or another HTTPS proxy on this computer.

  See [Browser application preview](browser-preview.md).

- **3D models with Meshy**: a pinned Meshy connector in **Settings → Connectors**. Ask for a model ("a low-poly treasure chest for my Godot game", "turn this photo into something I can print"), and the agent makes it with Meshy's 28 tools. They cover text, image and multi-view to 3D, texturing, remeshing, rigging, animation, format conversion and 3D-print prep. Replies show models as interactive 3D cards:
  - orbit and zoom, animation clips, wireframe and grid;
  - a progress ring while Meshy works;
  - a **Download** menu for every format Meshy made, free;
  - a **Next** menu of follow-ups with their credit costs.

  A **3D gallery** lists recent generations and the models on this machine. Any `.glb` saved into the workspace shows the same card, and the bundled `meshy-3d` skill carries Meshy's workflow rules. See [3D Models with Meshy](meshy-3d.md). (#763, #764)

- **Credit costs on MCP approvals**: a connector whose tools spend credits can declare their prices. Meshy is the first. The approval card then leads with the call's estimated cost and what the task has spent. A call that would pass the per-task limit (200 credits for Meshy), or a tool with no listed price, asks again even under **Always allow**. (#763)
- **What a bot can do**: a bot's details panel has a **What it can do** card that lists where the bot works, the files it uses on its own, the services it may use, its schedules, what it remembers and what needs your OK. Each row opens to its details. The card is built from the same checks that enforce each limit, so it can't claim more than the bot's tasks are allowed to do. See [What a bot can do](bots-and-conversations.md#what-a-bot-can-do). (#807)

### Security

- **Only you can change the agent's persona, rules and skills**: the admin-lane tools are offered only when text you typed asks for them, never because agent output, a plan step, an automation, a heartbeat, another agent, page code, an answer button or in-app browser page content mentions them. The admin lane covers persona, quirks, vibes, response style, names, lore, behavioral rules, expertise, heartbeat and integration setup. Your typed text means a task prompt or follow-up from the desktop app, a remote device's view, Web Access or a channel message from the verified owner. The tools no longer stay offered from an earlier turn, and a skill's tool allowlist no longer skips the check. Text from attached files and quoted channel replies never counts, even inside a typed message, and neither does the model-generated task title. Tasks created before this release don't count their original prompt; your next typed message does. See [Agent Self-Modification Gates](security/self-modification-gates.md). (#723, #724, #725, #730, #732)
- **Skill proposals ask you**: approving a `skill_proposal` shows the exact draft in an approval prompt and saves nothing without a yes, so the agent can no longer approve its own proposal. Writes to `.cowork/skills/**` and workspace skill files (`skills/*.json`) need approval even where ordinary edits are allowed. `add_behavioral_rule` and `set_expertise` are admin-only like the other persona tools. (#723)
- **Library file access stays in its workspace**: Library opens, reveals and lists files only inside the workspace root they were listed under, and the file hub validates every request from the app window. (#809, #812)

### Changed

- **Credential storage and runtime**: OS-keychain-protected data keys and asynchronous identity checks replace synchronous safeStorage calls for secret encryption; the desktop runtime moves to Electron 45. Saved sign-ins still require upgrade-path validation. (#789, #795, #796)

- **OpenAI-compatible video provider replaces Sora**: OpenAI shut down its Videos API and the Sora 2 models on 24 September 2026, so the **OpenAI Sora 2** and **Azure OpenAI Sora 2** video providers are gone and an OpenAI API key no longer counts as a video provider. Settings > AI & Models > Video Model gains an **OpenAI-compatible** provider instead: point it at any service that speaks the OpenAI Videos API (base URL, model name, API key) for text-to-video and image-to-video. Saved Sora settings are ignored; Gemini Veo, Vertex AI Veo, Kling and the local model are unchanged.

- **Waiting decisions no longer lapse after 5 minutes**: an approval card (in a session, on Today or in a chat channel) now stays answerable for 24 hours, and the task waits for you instead of being denied and carrying on without the action. Time spent waiting for your decision no longer counts against a tool's time limit or the task watchdog. A granted approval still has to be used within 5 minutes, unattended runs still deny instead of waiting, and high-impact requests still fail closed if the app restarts before you answer.

### Fixed

- **Read-only requests stay read-only**: a question that names an existing file, such as "Explain what README.md covers", no longer makes the model write that file; before, the task could fail after more than 100 model calls. "Don't make any changes", "don't touch anything" and similar wording now count as read-only, and reminders to write a required file stop after three. (#810)
- **Short correct answers complete**: a reply under 20 characters, such as "4" for "What is 2+2", no longer fails the task. Requests that need substance, like a poem, still do. (#810)
- **Provider errors are visible**: when the model provider returns an error, is unreachable or rate-limits, the session says so and shows the retry count instead of only "Thinking". A task that fails at once shows its reason without being reopened. (#810)
- **Shortcuts and menus**: ⌘, and ⌘N work again, and so do the menu bar icon's New Task, Settings, About and Workspaces items. Escape closes the connector profile window, the Plugin Store and the memory import wizard. The "/" and "@" composer menus fit the chat column, and the CoWork Pulse prompt no longer covers Send. (#809, #810)
- **Library**: local files and folders open again, as do Show in Finder and Open with Default App. Search covers every source, file rows work from the keyboard, and Recent lists files you opened, across restarts. (#809, #811, #812)
- **Calm and the sidebar**: Work, Team, Library and Build scroll in the Calm theme, and **All work** lists every session in the sidebar. (#806)
- **Bots**: an idle bot chat no longer counts as scheduled work, and reads "Ready for another message" instead of "Working on the latest request". (#808, #810)
- **Settings and automations**: MCP server arguments that contain spaces survive Save. AI & Models refuses a base URL that isn't an http(s) address. The Automation Builder fits 1200–1280 px windows and keeps an unsaved flow when you leave the page. `/schedule` understands "every weekday at 9am". The Meshy tip no longer reopens with Settings, and AgentMail setup no longer shows a raw error. (#809, #810)
- **Smaller fixes**: correct plurals, Markdown results on the Work page, short .md and .txt files skip the manuscript review, slash commands sent without text get no stand-in "attached files" context, and confirmations use in-app dialogs. (#809, #810)

## [0.5.61] - 2026-10-18

See [Release Notes 0.5.61](release-notes-0.5.61.md) for the upgrade notes and a summary.

### Added

- **One-line installs**: macOS installs with `curl -fsSL https://coworkosapp.com/install.sh | bash` and Windows with `irm https://coworkosapp.com/install.ps1 | iex`. The macOS installer avoids the Gatekeeper "Apple could not verify" dialog that the DMG triggers on first launch: browsers attach the quarantine attribute that drives that dialog for the ad hoc signed build, and `curl` does not. It verifies the ZIP's size and SHA-512 against the published updater metadata and the app bundle's code signature before copying it into Applications, re-runs as an updater, and refuses Intel Macs and older macOS versions with a pointer to npm; the macOS release smoke test now installs each build's ZIP through it. The Windows installer reads the release metadata, verifies the installer's SHA-512, runs a silent per-user install without an administrator prompt and opens the app as a separate desktop process; `-Version`, `-NoLaunch` and `-DryRun` are available through the scriptblock form. The DMG and EXE stay available as a fallback. See [macOS Installation](macos-installation.md) and [Windows Installation](windows-installation.md).
- **Zero-key first task with OpenRouter**: onboarding leads with **Continue with OpenRouter (free models, no key)**. Signing in uses OpenRouter's OAuth PKCE flow through a loopback callback on `127.0.0.1`, stores the resulting key encrypted in the main process (it never reaches the renderer or the logs), and on a first sign-in selects `openrouter/free`, OpenRouter's free-models router. ChatGPT (official Sign in with ChatGPT), Grok and a detected local Ollama model are the secondary choices, and **Use an API key** shows every key route. The first task opens filled with a spreadsheet example and runs as **Do** on **Ask for approval**. See [Sign in with OpenRouter](providers.md#sign-in-with-openrouter-no-key).
- **Task-first onboarding and connector setup in place**: onboarding starts with an editable first task and starter suggestions, reuses model access you already configured, and keeps your request while you connect a required app. New tasks and follow-ups that name an app that isn't connected open its setup without leaving the request. Quick setup keeps existing identity, memory, voice and workspace preferences. See [First-result onboarding](first-result-onboarding.md).
- **Import from Hermes Agent or OpenClaw**: `cowork import --from hermes|openclaw` (with `--dry-run`, `--with-secrets` and `--workspace-id`), **Settings > Import**, and a one-time onboarding offer when `~/.hermes` or `~/.openclaw` exists. The persona, `USER.md`/`MEMORY.md` notes (into the memory folder), skills (through the same security scan and quarantine as a Git import), Telegram, Discord and Slack channels (imported switched off, in allowlist mode), cron jobs (imported paused) and OpenClaw's `AGENTS.md` are carried over; provider keys and bot tokens only with `--with-secrets` or the credentials box. A preview lists every item and why anything is skipped. See [Migrating from Hermes](migrating-from-hermes.md) and [Migrating from OpenClaw](migrating-from-openclaw.md).
- **Hermes Agent as an ACP agent**: when Hermes is installed, it is listed as `runtime:hermes` and a CoWork task can hand work to it over the Agent Client Protocol, including `spawn_agent` with `runtime_agent: "hermes"`. Hermes may read without asking; edits and commands fail closed instead of being approved automatically, and bounded access profiles still refuse it. Hermes uses its own model, keys, memory and skills. See [Hermes Agent as an ACP agent](acp-acpx-integration.md#hermes-agent-as-an-acp-agent).
- **Agent processes in the terminal dock, linked from answers**: a server, tunnel or watcher the agent starts with `run_command` `background: true` appears as a named, read-only tab in the task's terminal dock, where you can watch its output, stop it or close it. Answers link those tabs as chips (`[dev server](#terminal/<id>)`) that open the tab with a click. See [Terminal Tabs](terminal-tabs.md#the-agents-processes-as-tabs).
- **The agent can see your terminal tabs**: `list_terminal_tabs` and `read_terminal` let the agent list the shell tabs you opened in the workspace's terminal dock and read their recent output, with known secret patterns redacted, and link a tab in its answer (`[cowork](#terminal/<id>)`). Reading a tab asks you first, once per tab for the task (also in Full access); a tab opened by running a code block needs no approval. Both are read-only, offered only where command tools are, and never used for group or public chats or for channel messages from anyone but you. Running a code block from an answer now tells the agent which tab it ran in. In zsh, a tab's last command also covers commands you type there by hand. See [Terminal Tabs](terminal-tabs.md#your-own-tabs).
- **Run shell code blocks from answers**: `bash`, `sh`, `zsh` and `shell` blocks in an answer show **Run** and **Copy**. Run types the command into the task's terminal tab and streams the output under the block; when it finishes, the command, exit code and output go to the agent as the next message, shown as one collapsible line.
- **Live plan above the composer**: a running task shows its plan as a live checklist above the composer that updates as steps advance, folds away when the task ends and can be collapsed to the current step.
- **Android phone control**: select a connected Android phone or emulator in Settings, install its pinned phone-harness runtime, and approve screenshots and individual input actions. Durable device locks and receipts support recovery without replaying uncertain input. Stop cancels pending approvals and discovery; unreadable security data blocks input, busy screens retain screenshot access, and stale visual targets require a fresh observation. Human approval waits run outside the adapter execution deadline. See [Android phone control](android-phone-control.md).
- **Background app control (`native_app`)**: CoWork can operate an installed macOS app's windows in the background, without taking focus and without moving your pointer or touching the clipboard. It launches apps without activating them, observes one exact window (including windows on another Space), acts through accessibility actions or input sent only to that app, and pauses if you are using the app. Every action is journaled and never resent automatically, and success is judged from a fresh observation, not from the action being delivered. Tasks that say "don't use scripts" are held to it. See [Background App Control](local-background-app-control.md). [Working with apps in the background](background-app-work.md) explains how it fits with application operations, local Photoshop scripting and remote MCP, and what runs headless.
- **CLI-Anything skill**: a bundled `cli-anything` skill drives a desktop app's real backend headless through `cli-anything-<app>` harnesses (for example LibreOffice, Blender or GIMP batch), which is preferred over operating the app window for file work. Harnesses are installed only after you approve.
- **`motion-film` skill 1.1**: the bundled skill for code-rendered motion films adds a review loop (half-resolution drafts, contact sheets at every beat, a checklist), a `timeline.json` that is the single source of beat times, a procedural sound-effects engine mastered to −14 LUFS, beat and drop detection for a music track, and a simulation mode for agent swarms, particles and 3D fly-throughs. The scripts use only the Python and Node standard libraries plus ffmpeg and make no network calls. See [motion-film](skills/motion-film.md).
- **Bots get a computer**: each bot has a **Works on** setting (Auto, This computer, Browser, Its own desktop or Off) and its own in-app browser profile, so bots don't share sign-ins with each other or with you. The bot's **Computer** panel shows what it is doing, and **Take over** pauses it until you hand back; bots can ask you to take over for passwords, codes or payments. **Its own desktop** runs the bot in a separate Linux desktop in a Docker or Podman container on this computer or, with **Runs on**, on your own server over SSH, with its own browser and files that you can save into the workspace. **Record a task** lets you show a bot a task once on its desktop so it can replay it. See [Where a bot works](bots-and-conversations.md#where-a-bot-works).
- **Bot memory, model and usage**: each bot keeps its own memory in the memory folder (`bots/<name>.md`), can search its own earlier conversations, and lists what it saved with Forget and Undo. The Memory Hub lists bot memory under **Bots**, and deleting a bot offers to delete its memory. A bot's conversations now run on the bot's own model, and its rail shows the last 7 days of cost, model calls and prompt-cache reuse. See [A bot's own memory](bots-and-conversations.md#a-bots-own-memory).
- **Today on the Calm home**: Home shows what needs you as one card per decision, most pressing first, then what was handled. Approvals open their own review dialog in place, questions with plain options are answered on the card, paused sessions say why they stopped, commitments can be marked done, and suggestions can be started (the exact prompt is shown first), edited, dismissed or kept as a commitment. Commitments memory closed because they looked done are listed with Undo.
- **Needs-you queue**: one ranked list of approvals, questions, paused sessions, waiting flow steps, due commitments and suggestions. Today, the bell, the session panel's Needs you badge, the Bots page and Mission Control's Brief all count it, and paired browsers read it too. Items that run on another computer name it (for example "Mac mini") instead of "Another device", and Team's device cards count the work running and waiting on each one.
- **Work and Team views (Calm)**: Work lists every session by project with filters, collapsed repeated runs and the next decision for each. Team shows agents, bots, scheduled tasks, automations and devices as teammates, with what each waits on you for. **Edit agent** in Team and **More settings** in the Bots page's edit dialog open an agent's full settings again. The agent editor now calls its level **Seniority** (was "Autonomy Level") and says what each level does: how often the agent checks in, whether it hands out work and who leads an agent team. Seniority is not a permission; what an agent may do comes from its access.
- **Calendar cards**: with Google Workspace connected, Today shows conflicts (decline the later event when you were invited to it), private focus holds before commitments are due, and meeting prep. Every change re-reads the calendar first. A suggestion about making time can hold a free stretch.
- **Reply drafts on Today** (opt-in): up to three drafted replies a day to mail that needs one, with Send through the outbox (undoable until it goes out), inline Edit, Discard, and Retrying or Not sent states when a send fails. See [Inbox Agent](inbox-agent.md#reply-drafts-on-today).
- **Agent access limits**: **May do alone** in Team gives an agent an access-profile limit that only narrows what its sessions, their child tasks and the schedules they create may do. Sessions stop instead of running unlimited when the limit's profile is unavailable. See [Access Profiles](access-profiles.md#agent-access-limits).
- **PACT business agents**: when a task involves a business that publishes a PACT agent (PACT 1.0 on A2A 1.0), CoWork can talk to it with your identity and, where the business offers it, only the account permissions you approve on the business's own sign-in page. Every operation that changes something needs its own approval, lost replies are reconciled instead of resent, and only your own tasks can use it (not sub-agents, bots, channels or scheduled tasks). Off by default; see [PACT](pact.md).
- **MCP Events**: monitor events from MCP servers that publish them, through signed webhook callbacks or polling, and turn them into task follow-ups or new tasks through Event Triggers. The webhook receiver picks a free loopback port when the default is taken. See [MCP Events](mcp-events.md).
- **43 vendor-hosted MCP connectors**: the registry adds hosted servers such as Notion, Sentry, GitLab, Datadog, Canva, Dropbox, Todoist and Neon. Servers that issue no client IDs by hand are signed in through dynamic client registration (RFC 7591), and sign-in asks for the scopes the server's challenge names.
- **Remote MCP servers with OAuth sign-in**: Settings > MCP Servers > + Add Server > Remote (OAuth) connects servers such as Workday Agent-Ready Tools, signing in as a person (PKCE through a loopback redirect) or with an agent key (JWT bearer) for headless use. Tokens renew on their own, a 401 renews and resends once, 429s wait for `Retry-After`, and new remote OAuth servers ask before any tool that can change data. Servers with more than 25 tools load them on demand through `tool_search`, and tool names that several servers share are namespaced. Workday servers use an `https` loopback redirect (a per-sign-in certificate held in memory), since Workday rejects `http` redirects; **Edit** changes a saved server without removing it, and **Cancel** stops a sign-in that is waiting on the browser. See [Remote MCP OAuth](remote-mcp-oauth.md).
- **Workday agent setup in the app**: **Agent setup** on a Workday server row signs in with a Workday admin API client and registers or updates the external agent CoWork signs in as: search the tenant's tool catalog, add tools to skills and save, with every tool checked against the tenant before anything is posted. See [In-app Workday agent setup](remote-mcp-oauth.md#in-app-workday-agent-setup).
- **Composer predictions**: after a conversation completes, its empty composer can suggest a short next message; Tab inserts it as an editable draft without sending it, and Escape or typing dismisses it. On by default; turn it off in **Settings > Appearance > Composer**. Predictions use the conversation's provider (the Cheap profile when profile routing is on) and consume tokens. See [Composer predictions](composer-predictions.md).
- **Richer interactive answers**: answer components gain themes, icons, better charts and a button that can send a message or open a link after an approval the app draws itself. Model-written logic for loops and simulations runs in a locked-down worker, and numbers can be computed from workspace data files or from table-like tool results, with a source line under the answer. Inline HTML answers run on the sandboxed preview origin with a design kit that matches the native components, at most three stay loaded at once, and broken blocks are repaired once before they are shown. Channels, the CLI, notifications and copy show readable text instead of raw markup.
- **Images and video in the conversation**: generated images, from `generate_image` or connected MCP image tools, show inline where they were created, and links to images get a thumbnail. Image requests take the one-step image path. Images open in a full-screen viewer with zoom and pan and a right-click **Copy Image** menu, videos open in a matching player, and composer attachments show as thumbnail and document tiles.
- **Per-turn file line**: each finished turn lists the files it created (`Created N files` with file chips and **View all**) instead of a stack of artifact cards at the end of the session. An opt-in setting opens a turn's single new document, sheet, deck or page in the side panel when it finishes.
- **Native-style update window**: new releases appear in a small update window with **Skip This Version**, **Remind Me Later** and **Install Update**, a download progress bar, a verification step and **Install and Relaunch**. Installed builds check about 5 seconds after launch and then daily, **Check for Updates…** is in the app menu and the tray, and an opt-in setting downloads updates in the background (nothing installs without **Install and Relaunch**).
- **Remove a folder from CoWork**: the composer's folder menu can remove a folder; its sessions and memory are deleted and the files in the folder stay. The menu now lists every folder and is never clipped.
- **Build sessions**: the Build composer has the access picker (Ask for approval, Approve for me, Full access or a custom profile), and a build can use an explicit local checkout or worktree and an existing branch. See [Worktrees](worktrees.md).
- **Conversation model switch**: picking a model while a conversation is open sets it for that conversation only; the conversation stays open with its history, and the global default is unchanged.
- **SPACE sandbox backend (opt-in pilot)**: an administrator and a workspace can opt in to running `run_command` and `execute_code` on an operator-managed Perplexity SPACE server, offline, exchanging only selected files. Automatic selection never picks SPACE, and a failed SPACE run never falls back to local execution. See [SPACE sandbox](space-sandbox.md).
- **Documents**: `create_document` writes matching Word and PDF files from one call with `formats`, can fit a PDF to a page count with `maxPages`, and supports page breaks and page numbers (`edit_document` accepts page breaks too); a PDF that still overflows `maxPages` fails the call and reports its page count, keeping the file; `parse_document` reports DOCX headers, footers and page breaks, stored cell types and ISO dates. PDF edits use bundled Noto fonts for Unicode text.
- **Live Canvas media and the `pdf-storybook` skill**: the agent can add images, video and audio to a canvas, export the page with its assets to a workspace folder, and turn a PDF into an illustrated, partly animated story page. When a plan builds a canvas page with pictures or clips, exporting it with `canvas_export` is a required step before the final check. Settings > AI & Models > Video Model adds a **Local model** provider, and Azure Sora 2 accepts a starting image.
- **Community**: a CoWork OS Discord server (linked from the README and docs), a Simplified Chinese README (`README.zh-CN.md`, with a call for native-speaker reviewers added by @YuuGR1337), and a [What You Own](what-you-own.md) page that lists where your data is stored, how to back it up and what leaves your machine; the security guide's "No Telemetry" section is replaced by an accurate list of analytics and outbound connections.
- **LM Studio setup guide**: [Models & Access](providers.md#lm-studio-local) now explains how to run CoWork on a local LM Studio server through the OpenAI-Compatible provider, including the base URL and a context-size tip. Contributed by @yuefdev (#640).
- **In-app browser: import cookies and saved logins**: Settings > Browser > Import from another browser reads cookies and passwords from Chrome, Edge, Brave, Chromium, Vivaldi, Arc and Firefox (cookies), or passwords from a CSV file. Saved passwords are sealed with OS encryption and filled only on their exact site after Touch ID or native confirmation. The toolbar and agent share the same private credential service; passwords stay out of model context. See [Browser Workbench](browser-workbench.md#importing-cookies-and-saved-logins).
- **Private browser login, 2FA, and checkout autofill**: private dialogs support saved or one-use logins, 1Password/Bitwarden CLI unlock, verification codes, addresses, and local payment cards. Saved codes require native approval; every card fill requires native confirmation and agent fills also require fresh approval. CVCs are never saved, and filling never authorizes an order. Agent capture and native control pause around private input and filled documents. Available in the local Browser Workbench; see [setup, safeguards, and validation limits](browser-workbench.md#private-login-password-managers-2fa-and-checkout).
- **In-app browser native tabs: cursor and gestures**: CoWork's cursor is drawn inside native pages, and trackpad swipes and mouse back/forward buttons navigate while the pointer is over the page. Adjust previews refresh the still image used while its panel is open.
- **In-app browser: real browser behavior**: the Browser Workbench now has real tabs that keep their pages (scroll, form input, history) when you switch, popups and `target=_blank` links that open properly (OAuth sign-in popups work), pages that stay loaded between the sidebar and full view, tabs restored when you reopen it, typed local dev server addresses that load, notices for blocked, failed and crashed pages, a Chrome-compatible user agent, and site permission prompts (camera, microphone, location and others are no longer granted silently).
- **In-app browser controls**: an address bar that searches and suggests from history and open tabs, a tab strip with favicons, pinning, reordering and a tab menu, browser keyboard shortcuts, find in page, per-site zoom, a native right-click menu, trackpad gestures, a working diagnostics drawer and snapshot overlay, and a new-tab page with open tabs and recent pages.
- **In-app browser platform**: a download shelf (your downloads go to Downloads, the workspace or a save dialog; CoWork's go to the workspace after your approval), "CoWork is using this tab" with take over and resume, sign-in hand-back, per-workspace browsing history, clearing browsing data, and a new **Settings > Browser** (search engine, downloads, restore tabs, history, site permissions, CoWork downloads and uploads, developer mode).
- **CoWork in the browser**: `@Browser` opens the in-app browser for the task, CoWork follows popups and new tabs (`switchedToTab`, `activeTabClosed`) and can open, switch and close workbench tabs (`browser_new_tab`), searches your browsing history only with permission (`browser_history_search`), and annotations can cover a dragged area or carry live **Adjust** edits (text, font, spacing, colors) with before/after screenshots.
- **In-app browser native tabs**: Settings > Browser > Browser engine > Native tabs runs each tab as a main-process `WebContentsView`, so pages stay loaded when the browser closes or the task switches. Menus, dialogs and annotation show a still image of the page while open; the permission prompt docks above the page; a click on the page while CoWork drives asks to take over.
- **In-app browser full view without a chat box**: full view now shows only the browser; the follow-up box and "Latest turn" panel that sat over the page are gone (the sidebar view keeps the conversation beside it). The one-release classic browser fallback (Settings > Browser > Use the classic browser) is removed.
- **In-app browser look**: lighter tabs, borderless icon buttons and a pill address bar with a single focus ring; Annotate is the one labelled toolbar action and the rest (screenshots, page size, element outlines, diagnostics, open in system browser) moved to a More menu. The new tab page is an "Ask CoWork" composer with ideas grouped into Research, Automate and Capture, and the sites to jump back to. Back/forward/reload icons, which a global button rule had collapsed to nothing, show again.
- **In-app browser, remaining gaps closed**: screen sharing with a source picker in the tab; Save Image to Workspace in the image menu; Cmd+Shift+B opens the browser from anywhere in a task; clearing browsing data for a time range also clears cookies and site storage for the sites visited in it; a per-site Notifications control in the profile menu; and an admin `browser` policy section that locks developer mode and blocks site permissions ([Admin Policies](admin-policies.md)). The in-app browser's styles moved from `index.css` to `styles/browser-workbench.css`.
- **In-app browser page dialogs**: a page's `alert` and `confirm` no longer freeze a tab CoWork has used; they are shown over the tab and answered there.
- **In-app browser approvals and "Leave site?"**: approvals CoWork asks for while using the browser (site access, uploads, downloads, page scripts, history search) appear as a card over the tab while the browser is open. Pages with unsaved changes ask "Leave site?" before a reload, navigation or closing their tab or popup, instead of silently refusing to leave.

### Changed

- **Desktop alerts use the system notification center only**: CoWork no longer draws its own notification banner, and the **Notification style** setting (including **Near Dock**) and the Dock unread badge are removed; a saved style is dropped. If the system refuses a notification, no banner appears, the alert still lands in the in-app inbox, and the failure is logged (#692).
- **Z.AI and GLM models**: the Z.AI provider defaults to `glm-5.3` (was `glm-5.1`) and lists GLM-5.3, GLM-5.3-Flash, GLM-5.3-FlashX, GLM-5.2, GLM-5.1, GLM-4.7 and GLM-4.5-Air; GLM-5-Turbo and GLM-5V-Turbo are no longer listed, but a saved model is still sent and shown. The generic **GLM** provider becomes the mainland-China route: it now defaults to BigModel (`https://open.bigmodel.cn/api/paas/v4`) and `glm-5.3` instead of having no base URL and the legacy `glm-4-plus`; a base URL you saved is kept. Image input is decided per model, so GLM-5.3-Flash and GLM-5.3-FlashX accept images while GLM-5.3 stays text-only. Requests to Z.AI and BigModel send a `CoWork-OS/<version>` User-Agent.
- **In-app browser uses native tabs by default**: pages now stay loaded when the browser closes or the task switches. Settings > Browser > Browser engine > Standard (webview) switches back; a choice you already made is kept.
- **Developer mode for page scripts**: `browser_evaluate`, `browser_storage` and `browser_trace_start`/`browser_trace_stop` are offered to CoWork only with Settings > Browser > Developer mode on, and their first use on a site in a task asks for approval. File uploads by CoWork ask each time by default.
- **Approval cards show what will run**: approval cards show the exact content being approved, starting with the script for `run_applescript`. A typed **Other** reply reaches the agent as a follow-up message, pending requests resync when you switch sessions or return to the window, a dismissed approval keeps the session shown as paused (in the timeline, side chats, Mission Control and replays), and **Stop** stays available while an approval is pending, so you can cancel without approving.
- **MCP approvals show the call**: the approval card for a remote MCP tool names the server and shows the call's arguments exactly as they will be sent, instead of "access the requested resource".
- **Faster startup, screen opens and long-session scrolling**: the desktop window appears about a third sooner. Chat-channel SDKs (Teams, Discord, Slack, Telegram, WhatsApp), LLM SDKs, Playwright and the document libraries now load on first use instead of at launch, a mutation-journal cleanup no longer scans every row on each start, and the kit writers and reflection loop start alongside the window. First opens of Settings, Agents, Automations and the first task no longer pause for about 300 ms, and scrolling back through a long session no longer stutters.
- **Window appears another ~350 ms sooner**: the database worker loads while the profile database is being prepared and opens it as soon as it is ready, instead of starting afterwards. The cleanup of old sandbox profiles in the temp folder (which lists the whole folder) and the Dock icon now run after the window is up.
- **Better prompt-cache reuse**: the tools offered to the model stay stable across turns, and changing time, memory and turn context is sent after the conversation history, so follow-up messages reuse the provider's prompt cache instead of starting cold.
- **Failed verifications are repaired once**: when a task's final verification finds a blocking failure, CoWork runs one repair step and one re-check before finishing (not for failures that need your input, access or more budget), and the completion note leads with any requirement still unmet. Differences between files you asked to match and requested files missing from the answer are blocking. Research and comparison requests that ask for links or sources always get a final verification step, factual table cells without a link or citation are blocking, and the repair adds only links already fetched in the task instead of inventing them.
- **Model prices and limits**: the bundled table of model prices and context limits that cost estimates and budgets use is refreshed from models.dev.
- **Channel access is scoped to DMs or groups**: a sender's access grant and pairing code now apply only to the context they were made in, a direct message or a group chat, and channel settings show DM and group access separately. Existing pairings are reset on upgrade; see the release notes.
- **Shell commands in on-request network profiles**: in an access profile whose network mode is on-request, every `run_command`, including background commands, asks for approval of the command and its possible network access, because shell text can't reliably show whether a script uses the network. Trusted commands, auto-review, command bundles and remembered approvals no longer stand in for that decision, and a profile that also never asks for approval can't run these commands. See [Access Profiles](access-profiles.md).
- **Sub-agents**: each sub-agent is drawn as a CoWork bot mascot whose face follows its status, the transcript shows one quiet line when a group of them starts or finishes, and a minimal **Subagents** roster in the right panel replaces the strip above the composer. Sessions with sub-agents start collapsed in the sidebar with a sub-agent count, and sub-agent usage stats are opt-in (**Settings > Appearance > Task panel**).
- **Mission Control**: the header's agents link opens Team in the Calm theme and the Bots page otherwise; the Agents tab and agent detail view are removed. Brief's **need you** count and **Needs You** section read the needs-you queue, and Mission Control's own flags are listed under **Flagged**.
- **Calm theme**: the home has a larger composer with its controls in one row and the folder picker under it, the main view sits on the window frame as an inset card, and the session panel keeps pinned items, projects and the five most recent sessions, with status filters in the search field and **All work** opening Work. Devices moved into Team.
- **Inbox Agent page**: one canvas with the thread list, reader and agent panel side by side, an `Inbox` menu for folders and accounts, and fewer, clearer reader actions.
- **Quieter interface**: the question card, approval dialogs, browser approvals, PACT cards, first-launch security notice and every Settings page use one minimal, monochrome style with labels above their fields. Assistant replies use a larger reading type with file path chips, message actions are icon buttons with **Copy** on every reply, the Verbose, code preview and Replay toggles moved into the task's "…" menu, the canvas preview card is quieter, and animations are faster and respect reduced motion. Files show type icons (a page, grid, slide, globe or the Markdown mark) instead of Office-style letters, narration between agent steps no longer leaves a gap for message actions, and the right panel's Files list shows about six rows and scrolls the rest.
- **Outbox**: undoing a send (from Today, a compose card or the Inbox) returns the draft to editing instead of discarding it, and is refused once the outbox has picked the send up. A draft that is already queued or being sent can't be sent again, a send cancelled after the outbox picked it up no longer goes out, and discarding cancels a queued send first.
- **Bot work hand-offs**: a bot hands work to teammates only when the current message asks for it, and an interrupted bot turn resumes from your latest unfinished message.
- **One-claim README and shorter contributor guide**: the README leads with one claim and the one-line installs, the previous README body moved to the [Feature Tour](feature-tour.md), and CONTRIBUTING.md is shorter with the release steps moved to the development guide.

### Fixed

- **Reasoning kept out of replies and titles**: with Ollama thinking models such as qwen3, and OpenAI-compatible servers such as LM Studio and llama.cpp, the model's reasoning no longer appears as the final reply or becomes the session title. CoWork stops sending `think: false` to models whose template always reasons, so Ollama returns the reasoning separately.
- **Kimi (Moonshot) models**: the Kimi provider and the Moonshot preset default to Kimi K3 and list only models Moonshot still serves (K3, K2.7 Code, K2.7 Code HighSpeed, K2.6). Saved, pinned and fallback choices of discontinued models (K2.5 and the K2 series) move to K3 or K2.6. K3 and K2.7 Code tool calls resend each assistant message's `reasoning_content`, as Moonshot requires, and these models plus K2.6 accept images. The Kimi Code preset lists `k3`, `k3-256k`, `kimi-for-coding` and `kimi-for-coding-highspeed` and defaults to the overseas endpoint; existing keys stay on the endpoint they were saved for.
- **Provider requests and errors**: provider requests trust the operating system's certificate roots, so a CA macOS trusts no longer fails with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`; provider errors and empty replies stay failures instead of becoming polite text on a completed task, with the reason shown above the composer; Azure streams no longer complete silently after a failed or refused response; and Gemini replays keep tool names and thought signatures.
- **Saved provider keys**: saving LLM settings while a key wasn't loaded into the form no longer erases that provider's stored key.
- **Agent work from live workflow runs**: fixes for verification steps and the independent verifier (Office files are read through `parse_document`, verdict lines count, completed verification commands rerun after files change), file outputs (negated or quoted file types and input file names no longer count as required outputs, matching files that differ block completion), collaborative runs (mid-run updates are forwarded and acknowledged, synthesis runs on lane results, retried attempts stay as history), email drafts, autolinking, Excel dates, PDF table layout and LaTeX routing. Usage totals add up across the whole task, and inline citations use the same numbers as the answer's source list.
- **Tasks and steps**: a skill's prerequisites no longer restrict later steps of the task, tool timeouts no longer run while you review an approval, aborted one-shot commands stop their child processes, retrying after a denied shell approval no longer replays the old plan, content-checking steps keep their document readers, and terminal image tasks stop after an MCP image tool fails. A command sent right after a stopped shell no longer fails with "Persistent shell unavailable". In an interactive Full access task, `analyze_image` and `read_pdf_visual` ask before sending a file out for OCR instead of being refused, and OCR scratch files in `.cowork/tmp` no longer change where the task writes its project files.
- **Task view**: sessions open on their latest messages without animated jumps, follow-ups no longer overwrite the earlier turn's duration or status label, earlier plans no longer leak into a new follow-up's progress, empty plan dashboards are hidden in ordinary conversations, stage labels read "Response ready" instead of internal names, and the pause details dialog shows above the timeline fade.
- **Composer and drafts**: submitted drafts are cleared from the right composer, late saves no longer overwrite newer drafts, restored attachments match their own draft and can be sent after a restart, multi-paragraph prompts entered by dictation, a text expander, an IME or scripted input right after Shift+Enter are no longer cut to the first paragraph, the Calm placeholder stays when the composer is focused or holds only whitespace, and the composer's top edge is no longer hidden.
- **Sidebar and folders**: the folder picker offers **Work without a folder** before a task starts, a sidebar search says it is showing matches with a **Clear** link, choosing a folder no longer jumps to its last task, project groups list all their sessions, the first click on a session in another workspace opens that session, a started task's folder can't be changed from the footer, and the Calm filter badge and folder menu are no longer clipped.
- **Documents and previews**: PDF pages render when they mount and PDF sidebar text has enough contrast, spreadsheet formula results show as pending until Save, workbooks with charts are read without being rewritten, PowerPoint extraction keeps paragraphs and table cells, and interactive checklists show computed values instead of raw expressions.
- **MCP servers**: servers that require `initialize` first, such as rmcp-based servers, connect on the first try and are remembered across launches; requests keep their deadlines and settle when a server disconnects; and connector OAuth refresh retries once. Slow servers get their full connection timeout for discovery instead of a fixed five seconds, which had sent them an incompatible legacy handshake.
- **Memory and mail**: **Clear memory** no longer fails with `database is locked`, and mailbox content encrypted under the app's earlier macOS Keychain names is readable again.
- **Channels and schedules**: email and BlueBubbles polling no longer skip or repeat messages, cron jobs run outside the scheduler lock and stop cleanly at shutdown, and bracketed IPv6 loopback addresses (`http://[::1]:PORT`) are accepted for tunnel relays and MCP tunnel targets.
- **Skills**: `SKILL.md` files with YAML block scalars and quoted values import correctly, and a Git repository with several skills can be imported.
- **App and daemon lifecycle**: the background daemon reports startup only once its Control Plane is listening, the launcher prepares Electron after a bootstrap, logging no longer loops on a closed output pipe, and session pruning no longer misses lineage members or deletes resources of a session that became active.
- **Interface**: the onboarding back button no longer sits on the macOS window controls and the security notice fits small windows, the model dropdown fits short windows, the Settings search caret is fully visible, Inbox thread switches no longer show an older response, dialogs keep keyboard focus, voice settings saves no longer overwrite each other, and the document preview reads on a white surface. Tables wrap to fit the pane instead of clipping columns; the image viewer keeps focus while open, and Esc there no longer also dismisses a pending question; the Agents button opens while another side panel is showing; empty number-format sections hide values as Excel does; and PACT settings offer **Retry** after a load error and show lapsed grants as expired.
- **Name in every message**: the assistant no longer opens every message with your name.
- **Finished work shown as waiting**: finished sessions were listed as waiting for you when their last approval had timed out, paused session cards said only "Paused" instead of why the session stopped, and reading the needs-you queue counted suggestions as shown, skewing suggestion ranking.
- **Mission Control Work board**: completed and cancelled tasks were flagged as needing attention ("Needs owner", "Waiting on you", "Overdue") and counted as overdue in the Done column and the summary; they now show their due date plainly, and failed and interrupted runs are still flagged. The **New task** and **Link existing** footers under each column, which only opened an empty detail panel, are gone.
- **Android workflow continuity**: pending operation IDs/status and the latest approved observation now remain available across task steps. Loop wrap-up guidance distinguishes planned input from executed work and keeps unknown-effect reconciliation explicit.
- **Restored Android sessions**: a generated title containing “Search” no longer hides an explicitly requested Android workflow behind the read-only review heuristic. Host desktop tools and explicit tool restrictions retain their existing limits.
- **Android completion after long workflows**: completed input readbacks remain verified historical observations instead of expiring after 60 seconds while later steps run. The final screen still requires fresh evidence; other application routes keep their expiry rules.
- **Android stale-input recovery**: a proven stale no-dispatch attempt can be explicitly superseded by the same action and criteria using a fresh observation and approval. Failed attempts remain auditable without leaving successful replacements marked as partial success; uncertain or dispatched effects cannot be superseded this way.
- **Android search workflow**: approved observations identify the focused native editor so typing can avoid redundant stale coordinate taps. Post-action criteria explain delegated Android packages, and Settings search no longer triggers an unrelated web-research evidence requirement.
- **Android screenshot deliverables**: approved phone screenshots now return linkable task-workspace PNGs and verified file evidence, so the model can include them in its answer and artifact checks can find them. Private captures retain their separate cleanup policy; screenshot existence does not certify an Android business outcome.
- **"Database worker queue is full" at startup**: the attention snapshot no longer sends one database read per saved workspace at once (at most 8 run at a time, and overlapping snapshots share one), and requests past the worker's in-flight limit now wait in order instead of failing. Profiles with many workspaces no longer fail unrelated startup requests such as the temp workspace.
- **Startup no longer waits on the follow-up recovery scan**: finding follow-ups a crash left queued used to read every finished task's messages before the first window. The scan now runs in the database worker's reporting reader while the app starts, and the tasks it finds resume with the other interrupted tasks; on a 1,700-task profile agent startup drops from about 250 ms to 50 ms.
- **Startup no longer waits on opening the database**: the profile database (schema setup in its own worker) now opens while Electron and the keychain get ready instead of after, and that worker no longer loads stores and validation libraries just to read table definitions. On a 1,700-task profile the window appears about 340 ms sooner.
- **Documentation links**: broken relative links in older release notes are fixed. Contributed by @VyxorDev.
- **Issue templates**: the duplicate Markdown issue templates are gone, leaving one bug form (with logs, security-impact and screenshot fields) and one feature form. Contributed by @Doomguy-BFG9000.
- **Code sandbox JSON helpers**: `json_parse` and `json_dumps` in the code sandbox no longer crash on `undefined`, functions or symbols (they become `null`), large integers keep their digits, and circular values or a failing `toJSON` raise a clear "not JSON serializable" error instead of returning text that looked like `null`. Contributed by @umairnaeem0309 (#628).
- **LOOM email on IPv6 loopback**: LOOM base URLs such as `http://[::1]:8787` are accepted; the check now uses the app's shared loopback classifier, so every local spelling (`localhost`, `127.0.0.0/8`, `[::1]`, `*.localhost`) is treated the same. Contributed by @umairnaeem0309 (#629).
- **Voice readout of identifiers and images**: spoken replies keep names like `__init__` and file paths with underscores intact, skip image alt text instead of reading a stray `!`, and no longer leave double spaces where markup was removed. Contributed by @yuefdev (#684).
- **Approval cards appear once, with the right label**: an approval now shows as one decision on Today, the bell, the session panel, Bots and Mission Control (it was counted twice, as a question and as an approval); its explanation is shown once in the task view instead of up to four times; a routine approval is no longer labelled "Session recovery" with resume buttons; and a turn's output no longer opens early when the task pauses for approval (#694).
- **Skill routing, export-risk cards and diagrams**: explicit skill requests survive modifiers and negations without misfiring on manual-only or retired skills; export-risk approvals explain the risk and a denial stays recorded; unavailable device health is shown as unavailable instead of healthy; Live Canvas keeps all four console severities; Mermaid diagrams no longer leave orphaned error graphics, and large ELK layouts run in a worker that a cancelled diagram can't be changed by (#688).
- **Smaller renderer bundle**: optional UI and conversation history load on demand, so no built chunk exceeds the 500 kB limit; all Mermaid diagram types and the full ELK layout engine are kept (#688).

### Security

- **MCP SSE credentials**: legacy SSE servers now receive tokens and API keys as headers, never in the URL; redirects are followed only within the configured origin, and the stream URL is logged without its query. A server that can only read a query token can opt in with `auth.sendTokenInQuery`.
- **Channel access per context**: a sender grant or pairing code no longer authorizes messages from a different DM or group, admission is checked before routing, and ambiguous earlier grants fail closed.
- **Shell and subprocess networking**: network access for shell commands and QA servers is bound to the approval for that single invocation and rechecked against workspace and administrator policy right before execution; `execute_code` doesn't inherit a shell network grant.
- **LaTeX compilation**: `compile_latex` runs the TeX engine inside the process sandbox with no network and private output, so a document can't read files outside its task through TeX file input.
- **Gateway attachments**: inbound channel attachments are written only inside the workspace and no longer follow symbolic links out of it or write when workspace writes are off.
- **Browser and MCP connector changes from paired browsers**: a paired browser can no longer create a custom local (stdio) MCP server or change an existing one's command environment; local servers are set up in the desktop app.
- **Saved HTTP approvals**: a saved read approval keeps its method, body, header and credential limits, so it can't authorize a stronger HTTP request.
- **Bounded uploads, retries and restores**: browser upload quotas persist across restarts, connector OAuth refresh retries once, and redacted backups restore credentials only to a matching endpoint.
- **Network policy coverage**: OTLP task events go through the policy-checked network client, administrator internal-host exceptions are honoured consistently in browser networking, and PACT signer calls follow the caller's network rules.
- **Answer pages**: a preview frame may only reload its own page, and messages sent from an answer's action are marked as coming from an answer or a page.
- **Scheduled-task IPC validation**: every scheduled-task (cron) IPC handler validates its input in the main process with strict schemas: ids and text are length-bounded, schedules must match a known shape, delivery accepts only supported channels, and unknown or main-owned keys are rejected.
- **Disk-format commands**: quoted and nested disk-format commands, such as `cmd /c "format E: /Q"`, need your consent like a bare one.
- **Agent reassignment**: reassigning a session to another agent requires permission to manage that session and is recorded in the session audit with the access-limit change it makes.

### Removed

- **Everyday Agent**: discontinued the Everyday page, Settings tab, Home card, Mission Control focus, `everydayAgent` admin-policy section, `everydayAgent.*` Control Plane and browser-host methods, IPC channels and shared types. Its compiled policy was never read by the task runtime. Upgrading drops the `everyday_agent_*` tables. See the [decision record](everyday-agent-discontinuation.md).
- **R&D Council**: discontinued the Settings > Automations > R&D Council sub-tab, the Council owner and runs in the Automation Studio Library and Activity views, the `council:*` IPC channels, the `councilMode` task fields, the Council synthesis prompt and the Council cron bridge. Upgrading drops the `council_*` tables; a scheduled task a Council created is turned off until its prompt is rewritten. See the [decision record](rd-council-discontinuation.md).
- **Twitch channel**: discontinued the Twitch IRC adapter, its settings page, the `addTwitchChannel` paths and the Twitch channel guide. Upgrading deletes a leftover Twitch channel with its stored OAuth token, pairings and channel message log; tasks it created stay in task history, and scheduled tasks that delivered to it keep running with delivery turned off. Revoke the bot's access on twitch.tv under Settings > Connections. The gateway now supports 18 channels. See the [decision record](twitch-channel-discontinuation.md).
- **Infrastructure tools**: discontinued the native E2B cloud sandbox, Namecheap domain, USDC wallet, x402 payment and Coinbase signer tools, the Settings > Integrations > Infrastructure sub-tab, the sidebar wallet badge, the `infra:*` IPC channels and the `e2b` and `ethers` dependencies. Upgrading deletes the Infrastructure settings row but keeps the encrypted wallet key; move funds out before upgrading. The MCP `x402_fetch` spend guard stays. See the [decision record](infrastructure-tools-discontinuation.md).
- **X integration**: discontinued the X mention bridge, the `x` gateway channel, the `x_action` tool and its browser scripts, the X settings page and the `x:*` IPC channels. Upgrading deletes the stored X cookies and mention-trigger settings and a leftover `x` channel with its stored credentials, pairings and channel message log; tasks it created stay in task history, and scheduled tasks that delivered to it keep running with delivery turned off. Revoke the app's keys and tokens in the X developer portal. The read-only `x_search` tool and the `bird` and `twitter` skills stay. The gateway now supports 17 channels. See the [decision record](x-mentions-discontinuation.md).
- **First-task beta**: discontinued the flag-gated first-run screen, the bundled `release-brief-v1` sample mission and its packaged checker, the real-work feedback prompt, the `firstTask:*` IPC channels, the internal `release_brief_sample` access profile and the `sample` task source. Upgrading drops the `first_task_*` tables. See the [decision record](first-task-beta-discontinuation.md).
- **Discord supervisor mode**: discontinued the worker/supervisor protocol service and exchange store, the supervisor section of the Discord settings page, the `supervisor` channel config, the `supervisorExchange:*` IPC channels, the `supervisor_exchange` activity type, bot-message forwarding in the Discord adapter and the `SUPERVISOR.md` workspace kit file. Upgrading drops the `supervisor_exchange*` tables. See the [decision record](discord-supervisor-mode-discontinuation.md).
- **Supermemory**: discontinued the external memory provider: the service and remote-copy store, the prompt-time profile section, the `external` recall lane and tool scope, the external write target and `external_only` approval mode of the memory write gate, the Mission Control recall source, the Memory Hub Connections card and Sources row, the `supermemory:*` IPC channels and the guide. Upgrading deletes the stored API key and settings and drops the `supermemory_remote_refs` table; mirrored copies stay in your Supermemory account. See the [decision record](supermemory-discontinuation.md).
- **Chief-of-staff engine, standup reports and performance reviews**: discontinued the chief-of-staff engine (world model, action policies, pending interventions, the Heartbeat autonomy pulse phase, the chief-of-staff items of the daily briefing, the Proactive switches and details in Settings > Memory, the `autonomy:*` IPC channels), Mission Control's **Standup** and **Reviews** header buttons with their viewers, the report services and the `standup:*` and `review:*` IPC channels. Upgrading deletes the stored chief-of-staff state and drops the `standup_reports` and `agent_performance_reviews` tables. Awareness signals and beliefs, Heartbeat, Dreaming, Review and Suggestions are unchanged. See the [decision record](learning-loop-discontinuation.md).
- **Comparison mode, Multi-LLM judge mode and Workflow Pipeline**: discontinued Agent Comparison sessions (service, store, `comparison:*` IPC channels, task field and sidebar badge, Worktree settings section), Multi-LLM judge mode (the composer and Devices toggles and model panel, the `multiLlmMode`/`multiLlmConfig` task options, the judge lanes and synthesis in the team orchestrator, the `multi_llm_mode` run flag) and the Workflow Pipeline (the `useWorkflowPipeline` option, the per-phase child-task branch, the `workflow_phase_*`/`pipeline_*` events). Upgrading drops the `comparison_sessions` table and its triggers. Collaborative mode, `/multitask`, agent teams, Mixture of Agents and the Workflow Decomposer's sequential guidance are unchanged. See the [decision record](multi-model-modes-discontinuation.md).
- **Advanced execution overrides**: discontinued the composer's **Advanced…** menu and the Execute, Analyze, Debug and Verified pins; **Plan** is now the third work choice next to Ask and Do, the pinned override type and its validation accept only `plan`, and the mode suggestion bar proposes only Plan or a collaborative run. The runtime still chooses analysis, verification and debugging strategies under Do. Saved sessions with a folded pin display as Do; no data changes. See the [decision record](execution-overrides-discontinuation.md).
- **`organize_folder` custom strategy**: the `custom` strategy, which reported success without moving anything, is removed; `organize_folder` supports `by_type` and `by_date` and rejects anything else with a clear error. Contributed by @umairnaeem0309.

## [0.5.60] - 2026-10-07

See [Release Notes 0.5.60](release-notes-0.5.60.md) for the upgrade notes and a summary. Versions 0.5.55 to 0.5.59 were skipped.

### Added

- **Interactive answer components**: replies can include native, interactive components between the prose: photo collages, menu rows, tiles, label/value lists, metrics, tables, charts, checklists, and steppers, sliders, selects and toggles that drive live calculations. Values you change are saved per task and given to the model in your next message. Photos are looked up by description (a configured SearXNG first, then Openverse and Wikimedia Commons; a paid search provider only as a last resort), through the network policy, and cached on disk. Channels, the CLI, notifications, search, Copy and Speak get a plain-text version. On by default; set `COWORK_ANSWER_SURFACES=0` to turn it off.
- **New sidebar**: an icon rail (Home, Inbox, Agents, Automations, Library, and More, whose items can be pinned) with Cmd/Ctrl+number shortcuts and reordering by drag or Alt+Up/Down, plus a session panel with always-visible search (Cmd/Ctrl+K), **Running** and **Needs you** filters, collapsible day groups and a separate section for automated sessions. Settings opens inside the app shell, and the open session's title and breadcrumb appear in the navbar with back/forward history.
- **Sandboxed web previews**: HTML artifacts are served from an isolated `cowork-preview://` origin with a strict content security policy, and every dependency is checked against the access profile. The new `preview_web_page` tool renders a workspace page offline, runs clicks and typing, and returns a screenshot, visible text and console errors. The Build view adds attachments, a persistent draft, recent builds, an auto-opening live preview and a per-file changes panel.
- **Redesigned task feed**: steps stay visible during and after a run, grouped by turn, with one-line activity rows, file rows with created/edited line counts and the agent's progress commentary next to tool calls. Selecting text in a message opens a reply popover, and a model source picker replaces the advanced model list. API, daemon and CLI tasks get generated session titles; a title you set is never overwritten.
- **Calm visual theme (opt-in)**: a third visual style under **Settings > Appearance > Visual style** with a cool-neutral palette, a Home screen with an Ask / Do switch, and simplified sidebar, Library and Build views. Modern stays the default.
- **Automation Library and Add Tools**: Automations has a Library that lists routines, flows, schedules, triggers, webhook rules and Councils once each, and **Settings > Add Tools** browses connectors, MCP servers, plugins and skills in one place.
- **Per-task cost panel**: the task panel's Cost section shows spend so far, the cap that applies and token counts, and becomes the receipt when the task finishes; before any usage it shows the typical cost on the selected model. Usage Insights counts unpriced calls separately. Model prices and context limits come from a bundled models.dev snapshot; models with no known price are reported as unknown instead of free.
- **New models and providers**: GPT-6 Sol, GPT-6 Luna and GPT-6.1 Sol on OpenAI and Azure OpenAI (Responses API, with reasoning effort including "none"); OpenAI's official **Sign in with ChatGPT**, billed to your ChatGPT plan, with plan detection and a model recommendation (the older Codex sign-in stays as a fallback marked unofficial; image generation is not available with it); the oMLX local provider; and context sizing for the Opus 4.7+ tokenizer and 1M-token windows.
- **Prompt caching on more routes**: ChatGPT subscriptions, OpenRouter (including Qwen and DeepSeek), Bedrock Claude and Pi-backed routes, with cache reads and writes recorded for usage and cost.
- **More ACP runtime agents**: Gemini CLI, OpenCode, Qwen Code, Kimi CLI, Cursor, Copilot, Droid and Pi alongside Codex and Claude Code.
- **WhatsApp Business and Twilio SMS channels**: WhatsApp Business (Cloud API) with signed webhooks, a durable inbound queue with retries, delivery receipts and a template fallback outside the 24-hour window; Twilio SMS/MMS with signed webhooks and delivery receipts, where carrier keywords such as STOP and HELP are recorded and not sent to the agent.
- **Teams meeting transcripts, Home Assistant and Google tools**: Teams transcripts can be saved as local meeting artifacts the agent can read; a Home Assistant connector calls services only for allowlisted domains and entities; optional read-only Google Contacts and Google Meet tools and a maps timezone tool.
- **Codex computer use**: an installed Codex/ChatGPT Computer Use plugin can be connected as a local MCP server for native GUI tasks, with per-task consent. MCP servers can ask for a yes/no decision during a tool call; requests that collect data or open URLs are refused.
- **Project instructions in every workspace**: a repo-root `AGENTS.md` (or `CLAUDE.md` if there is none) is added to the agent's context even without a `.cowork` kit, with its own 20,000-character budget; the workspace rules budget rises from 16,000 to 24,000 characters.
- **MCP 2025-06-18 results**: embedded resources, resource links and `structuredContent` in MCP tool results now reach the model.
- **Opt-in shared browser preview**: browser clients can use the desktop interface through an opt-in web preview scoped to a workspace, while provider credentials and execution stay on the desktop host. It is a preview without full desktop parity.
- **CSV arithmetic checks**: reports built from CSV data have totals checked with exact decimal arithmetic against the source rows. The spreadsheet skill accepts a headers list plus rows, and new `motion-film` and `motion-editor` skills are included.
- **Categorized import from other AI assistants**: **Settings > Memory > Import > From another assistant** gives you a prompt to paste into ChatGPT or another assistant, then reads its answer by category (Instructions, Identity, Career, Projects, Preferences) and saves each entry as the matching kind of memory, private by default. When the other assistant says there is more, the dialog offers **Import the rest**.
- **Keychain cleanup**: `npm run keychain:cleanup` removes CoWork-only Keychain items that no longer decrypt any stored setting (dry run by default).

- **Bot work and responsibilities**: every bot has a Work view (Needs you, Working, Scheduled, Results) that also covers delegated work. Give a bot a responsibility with a selected trigger, sources, mode (Observe, Propose, Act within granted scope), review boundary and budget; it saves paused, previews its next run and runs only when activated. Unchanged sources stay quiet and call no model. Stop a turn, stop a bot's active work, or pause and resume its future runs with durable receipts. Results show recorded outputs rechecked against the current files. Opt-in inbox/desktop notifications with quiet hours and digests, and Slack/Teams decision cards for the owner's private requests. See [Bots and conversations](bots-and-conversations.md).
- **Bots page and characters**: the Agents view opens on a Bots page with what your bots need from you, what is running and what is scheduled, each bot's status and next run, and templates that start a new bot. Every bot is drawn as an illustrated character whose eyes follow its state. A bot chat asks for approvals inline ("Allow for this chat" for read-only web lookups) instead of failing closed.

- **Shared notes for agents working on one goal**: when a task hands work to sub-agents or a team of agents, they now share a notes folder in your memory folder (`swarms/…`). Each agent can record what it measured or ruled out (with sources), ask the others a question and answer one, and every agent on the goal sees the latest notes before each step, so work is not repeated. Verifiers can read the notes but not write them. The notes are kept separate from what CoWork knows about you (they are not shown in **What CoWork knows** and Dreaming ignores them), are screened for secrets like every memory write, and are removed when you delete the task that started the work. Needs the memory folder. See [Memory Repo Phase 5](memory-repo-phase5-design.md).

- **Import notes into the memory folder**: **Import notes from a folder…** in the Memory folder card brings over notes from another agent's memory folder (same Agent Memory Repo format) or any folder of markdown notes. The folder is only read; its notes land in the unreviewed inbox, screened for secrets and deduplicated against what your memory already holds. In **What CoWork knows**, **Keep** an imported note as yours (about you, a lesson, or this workspace), **Pin** it, or **Delete** it; Dreaming leaves imported notes for you to decide. See [Memory Repo Phase 5](memory-repo-phase5-design.md).

- **Memory folder sync and team memory**: in the Memory folder card, add the URL of a private git repository you own and confirm it is private and yours to keep the same memory on each of your machines. CoWork pulls on start and every 10 minutes and pushes after changes (or when you press **Sync now**), using your own git credentials (credential helper or SSH agent); it stores none, and dream review branches stay local. A conflict pauses sync until you resolve it. Under **Team memory**, add up to three memory folders your team shares (for example one you cloned): CoWork reads them next to your own memory, optionally only in one workspace, and never writes them; folders with a remote are updated when they have no local edits. Health shows both. See [Memory Repo Phase 4](memory-repo-phase4-design.md).

- **The memory folder is now where CoWork keeps what it knows about you**: it is turned on for everyone (once; you can turn it off in the Memory folder card), existing facts are copied in, and the old copies are retired with an encrypted backup in `backups/`. **What CoWork knows** in Settings > Memory now shows the folder's notes by file, with Edit, Delete, Pin and Open file; commitments and notes about other people stay where they were. Onboarding, the Memory Hub, imports and "Promote to memory" all write to the folder. See [Memory Repo Phase 3](memory-repo-phase3-design.md).

- **Dreaming for the memory folder**: about once a day (or when you press **Dream now** in the Memory folder card), an AI pass reads your memory folder and recent tasks, merges duplicates, removes stale notes, moves notes to better files and saves what you told CoWork that it had not saved yet. Changes to notes the agent wrote are applied as one commit you can **Undo**; anything that touches your own notes, `MEMORY.md` or the untrusted inbox waits in **Settings > Memory > Review** as a diff you accept or reject. It uses your model provider and costs tokens (up to 50,000 a day by default); turn it off in the Memory folder card. See [Memory Repo Phase 2](memory-repo-phase2-design.md).

- **Memory folder**: CoWork keeps what CoWork learns about you and your workspaces as plain markdown notes in a local git repo (`~/CoWork Memory` by default), in the open [Agent Memory Repo](https://github.com/AgentMemoryRepo/agentmemoryrepo) format. The agent reads the folder and saves to it as it works (each change is a commit you can inspect); you can open and edit the notes in any editor. What the agent saves after reading web pages, email or other untrusted content goes to an unreviewed `inbox.md` that is never put in prompts. **Compact history** removes old versions so deleted memories are really gone. See [Memory Repo design](memory-repo-phase1-design.md).

- **Use-case gallery**: "See how people use CoWork OS" shows ready-to-run prompts in Tasks, Build, and Bots tabs, centered over the composer with a blurred backdrop. Open it from the welcome screen, Build, or the new sidebar notice. It covers every former Ideas workflow.
- **Sidebar notices**: one dismissable notification area in the left sidebar, above Automated sessions, with a first-show animation. See [Sidebar Notices](sidebar-notices.md).
- **Memory Hub Sources and Health tabs**: **Sources** shows where CoWork's memory comes from (you, the agent, Dreaming, imports, other people, Chronicle, Supermemory, the knowledge graph) and opens the matching facts; **Health** runs the memory health checks with PASS/WARN results and a Refresh button.
- **AI memory compression is on by default**: long memories get a one-line summary from your configured model and related ones are grouped into digests. It costs tokens: up to 20,000 a day across all workspaces (adjustable in **Settings > Memory**). Turn it off per workspace with **AI memory compression**. Private memories are never sent.
- **Wider Mission Control recall**: recall also searches your memory items and, when connected and network access is on, Supermemory; older tasks and activity are found too.
- **One memory store and the Memory Hub**: facts about you and your workspaces live in one local store, managed in **Settings > Memory > What CoWork knows** (where each fact came from, add, edit, pin, delete, clear global memories). A **Review** tab lists Dreaming's proposals and recent changes with **Undo**, and each chat reply can show the memories it used (**Memory used**). See [Memory Engine](memory-engine.md).
- **Memory health and evals**: `npm run qa:memory-evals` (also run by `qa:harness`) checks recall quality, write hygiene, injection and privacy leaks; `npm run qa:memory-health` prints read-only aggregate counts for a profile. See [Harness Eval Battery](harness-eval-battery.md#memory-evals).
- **Your account on a channel**: each channel's settings has **Your Account on This Channel**. Messages from other senders no longer shape your profile, response style or stated facts. See [Channels](channels.md#your-account-on-a-channel-memory).
- **Background processes**: `run_command` can start dev servers and watchers in the background, with `process_output` and `stop_process` to read and stop them; processes stop when their task is cancelled, deleted or idle.
- **Anthropic extended thinking**: adaptive or budgeted thinking and effort per model, with thinking blocks replayed unchanged across tool calls to the same model.
- **Local model tool calls**: tool calls that local models write as text are run as real tool calls, with a text-protocol fallback for servers that reject native tools.

### Changed

- **Chat and Smart are now Ask and Do**: the work choices are renamed in every composer; what they do and the stored values (`chat`, `smart`) are unchanged.
- **Database work moved off the main thread**: SQLite runs in worker threads in the desktop app, daemon and CLI, so long queries no longer freeze the window. It is on by default; set `COWORK_DB_WORKER=0` to return to the previous path. 0.5.54 can still open an upgraded profile. See [Troubleshooting](troubleshooting.md).
- **Agent defaults**: Docker sandboxes use `node:24-bookworm` with 4 GB of memory (was `node:20-alpine` with 512 MB); shell commands always run sandboxed when shell networking is off; tasks are capped at $10 by default (subscription-billed routes skip the global cap, and a task's own budget can only lower it); rarely used tools are deferred and found with `tool_search`.
- **Scheduler and updates**: Routines and Scheduled Tasks show where a schedule runs (desktop or daemon), its state, time zone and next wake, and validate cron expressions on save. Update results say whether they are live or cached, and a source checkout is compared with `origin/main` within 15 seconds.
- **Pulse consent after the first task**: CoWork asks once, after your first successful real task, instead of during setup; the anonymous update check no longer depends on the answer. Turning Pulse off keeps a retryable deletion request until the collector acknowledges it.
- **Researcher tasks**: researcher child tasks are limited to local inspection and can no longer use external services or the browser.
- **Full access confirmation**: switching to a Full access profile or the bypass-permissions mode shows a confirmation dialog.
- **Mermaid 12**: diagrams use ELK layout and a new default look, so existing flowchart, state and class diagrams may render differently.
- **Memory settings are short and clear**: **Settings > Memory > Settings** now has five short sections, each saying whether it applies to this workspace or all workspaces: **This workspace** (Use memory, Learn from chats, Strict privacy, Keep history for, Clear), **Memory folder** (folder, Dreaming, Sync, Team memory), **Import**, **Connections** (Supermemory, and a link to Chronicle, now only in **Settings > Tools**) and **Proactive**. Everything else, including AI memory compression and its budget, is under a collapsed **Advanced**. The privacy mode "Disabled" is now the **Use memory** switch. The imported-memories and Chronicle-observations lists moved to the **Sources** tab. Removed: the empty Pending memory writes card, the Memory inspector switch (the inspector is always in Advanced) and duplicate controls.

- **Memory reviews notify you**: when a dream leaves changes for you to accept or reject, CoWork shows a notification ("Memory: 1 change to review"); clicking it opens Settings > Memory > Review. Notes a dream learns for a workspace now always land in that workspace's file (a file it created without the workspace link is repaired on the next save).

- **Bots are user configuration only**: CoWork no longer installs a named bot roster, rewrites bot instructions at startup, or attaches bots to a default team. Existing bots, teams, membership and history are kept as they are.
- **Feedback reasons are saved to your memory folder**: when you reject or edit a reply and say why, the reason is saved as a correction in the workspace's memory folder file (a repeat updates the same note) instead of the generated section of `.cowork/MISTAKES.md`, which is removed once (your own text stays). Only your own feedback counts, not feedback from others in a channel. With the memory folder off, `MISTAKES.md` is updated as before. The automatic per-task milestone list in `.cowork/LORE.md` is retired and removed once; milestones the agent records with `update_lore` are kept as plain lines.

- **Retired**: the CoWork-generated sections in workspace `.cowork/USER.md` and `.cowork/MEMORY.md` (removed once, with a `.history` snapshot; your own text stays), topic packs, daily summaries, the old rule-based memory curator and its "Run Dreaming now" (the memory folder's dreaming replaces them; finished commitments are still closed automatically), and the automatic fact pipelines from awareness beliefs and the core-memory distiller. Your name and response style now live in Personality settings; a style you choose is never overridden by adaptive style.

- **The agent saves what it learns as it works**: `memory_remember` is available in every plan step (it used to be offered only in steps planned for it, so the agent almost never saved anything), and its guidance says when to save: preferences, corrections, decisions, project facts and hard-won lessons you would otherwise repeat. Facts the agent saves on its own are recalled when relevant but not added to every prompt, and it cannot pin them; pin or edit them in **Settings > Memory > What CoWork knows** to keep them in every prompt.
- **Kit files and memory stay in step**: hand edits to `.cowork/USER.md` and `MEMORY.md` sync back into memory shortly after you save. The desktop app and the node daemon no longer both rewrite workspace kit files (`CROSS_SIGNALS.md`, `MISTAKES.md`, `LORE.md`): one process owns them and the desktop app takes over when it starts.
- **Memory housekeeping**: old superseded memory revisions are pruned after 180 days (the newest five per fact and anything still undoable are kept); shutdown waits briefly for memory work in progress; startup quiet mode no longer starts memory cleanup or kit writers.
- **Four memory tools**: `memory_recall`, `memory_remember`, `memory_forget` and `context_recall` replace the 16 earlier memory tools (`search_memories`, `memory_save`, `memory_curate`, `supermemory_*`, `context_grep` and others), which are removed; skills or prompts that name them must switch. `memory_forget` asks before deleting a memory.
- **Every memory source follows the same rules**: ChatGPT and pasted imports, core memory candidates, Chronicle and Supermemory writes pass the same redaction, `<no-memory>`, privacy-mode and duplicate checks; re-importing adds nothing, and screen text never becomes a fact about you.
- **Legacy memory data retired**: after the one-time migration, the old curated, profile and relationship stores are exported to an encrypted backup (`backups/legacy-memory-*.json.enc` in the app data folder, OS keychain) and removed.
- **Smaller, faster memory storage**: raw tool telemetry is no longer archived; a one-time cleanup removes telemetry and duplicate rows, leftover secrets and orphaned embeddings; settled memory-write approvals are pruned after 30 days; excluded markdown index rows are purged. Foreign-key child indexes make task and temporary-workspace deletes fast, so startup no longer stalls on the temp-workspace prune.
- **Prompt caching on OpenAI and ChatGPT routes**: when a route rejects optional cache fields, CoWork steps down one caching tier instead of turning caching off, remembers the rejection per route and model for the session, and logs cached-token usage.
- **Defaults that limited the agent**: shell networking and per-command unsandboxed approval are on by default; policy asks show the inline Deny / Allow once card in interactive tasks instead of being denied (unattended runs still deny, and cards time out after 5 minutes); new workspaces can delete inside the workspace; the token budget is 2M per user turn, the iteration limit 500 with auto-continuation, web search 25 per task; `run_command` accepts timeouts up to 30 minutes and `execute_code` up to 300 s; Docker sandboxes use a fuller image with more memory; sub-agents inherit the parent's model; Gemini receives images; high-risk code and operations tasks get automatic review; stale default models are updated.
- **macOS sandbox**: git, `/dev/null`, toolchain caches and installs, TLS and proxy settings work inside the sandbox, and files and folders can be removed or renamed in the workspace, while credential stores, `.git` and policy files stay protected.

### Fixed

- **Collaborative team runs**: the synthesis step of a collaborative team run is dispatched again (runs had been closing with "Synthesis timed out" after their lanes finished), and read-only research lanes no longer loop on steps that seemed to require writing.
- **Markdown rendering**: numbered and bulleted lists in replies are no longer split at a number or bullet at the end of a line, and list, heading, bold and `#` normalization no longer changes text inside fenced code blocks.
- **Cancelling web fetches**: cancelling an unread response body no longer throws an uncaught "Controller is already closed" error; a connection dropped mid-body is reported as such instead of as a timeout.
- **Lost edits**: two concurrent `edit_file` calls could silently lose one edit; exact replacements are now rebased, conflicts are reported, and before/after copies are kept for failed or interrupted writes.
- **Task outcomes**: edit steps on explicitly named files no longer fail by requiring `write_file`; a completed task no longer marks outcomes satisfied when a declared output is missing; a crash during graph dispatch can no longer dispatch a child twice; a follow-up sent as a turn ends is processed instead of waiting for a restart.
- **Bot delivery**: bot replies and handoffs wait for durable delivery, keep their order, survive restarts and are no longer timed out while queued; creating a bot with a previously used name gives it a numbered handle; opening a bot from a temporary workspace no longer creates empty conversations.
- **Scheduled runs**: persisted runs are reconciled on startup and periodically, so runs are not duplicated and finished tasks deliver their outcome.
- **Temporary workspace pruning**: pruning follows database references, so temp workspaces are removed again instead of failing on every startup.
- **Blank window**: parallel group feeds and returning from a full-screen artifact or browser no longer blank the window; the Integrations page no longer crashes.
- **Settings that can't be decrypted**: they are backed up as ciphertext and replaced on the next save instead of blocking it, and settings encrypted under older macOS Keychain identities are migrated (macOS may show a Keychain prompt once).
- **Duplicate macOS notification icon**, the **sidebar crowding narrow windows**, **CSV saves changing line endings**, and **direct CLI runs ending when the app window is hidden** are fixed.
- **macOS sandbox under `/private/tmp`**: sandbox rules work for workspaces under synthetic mounts.
- **Memory summaries and search**: summaries, search results and the Inspector no longer show the same first line for screen-context, compaction and imported memories; existing memories are re-indexed once in the background, and the storage cap now counts search data and metadata. Searches in any language (Cyrillic, Greek, Turkish, CJK) match notes, mail and YouTube transcripts.
- **Everyday Agent "Delete local data"**: clears only the memory candidates the panel shows, in that workspace, and keeps the distill history.
- **Knowledge graph quality**: technology extraction no longer turns words like "go", "rest" or "react" in prose into entities; names are case-insensitive (`Go`/`go` merged); free-mail and relay domains are no longer organizations; organizations are named after their registrable domain; automated senders are no longer people; manual and agent edits outrank automatic ones; automatic writes respect workspace memory settings and `<no-memory>`. A one-time cleanup removes the existing noise. See [Knowledge Graph](knowledge-graph.md).
- **Memory search and ranking**: memory searches treat `%` and `_` as literal characters instead of wildcards; matches imported from other workspaces rank below this workspace's own; one- and two-word searches score on the same scale as longer ones; updated observations no longer leave stale entries in the memory search index (rebuilt once on upgrade).
- **Memory review modes and shutdown**: with a memory-write review mode set (`COWORK_MEMORY_WRITE_APPROVAL_MODE`), facts learned from core memory candidates wait for review like other background writes; memory compression retries and the daemon's cross-signal and feedback writers stop cleanly at shutdown.
- **Composer draft on quit**: quitting saves the open composer draft before storage closes instead of failing with "The database connection is not open" and losing the latest draft text.
- **Dev app Ctrl-C**: stopping `npm run dev` with Ctrl-C quits the app cleanly instead of killing it mid-shutdown, so the next start no longer reports an unclean shutdown and the shutdown output is kept; press Ctrl-C again to force quit.
- **Heartbeat history pruning**: pruning no longer fails with `FOREIGN KEY constraint failed` on databases whose `tasks.heartbeat_run_id` link predates `ON DELETE SET NULL`; links to pruned runs are cleared first, so old run history is trimmed again.
- **Browser reliability**: visible-browser selector and ref actions verify they landed and fail clearly on stale or covered targets; the headless browser tracks popups and tabs, saves downloads into the workspace, reports dialogs, supports uploads and captures console and network logs.
- **Blocked-command patterns**: match dangerous commands and targets instead of substrings, so `curl … | grep` and `rm -rf ./dist` are no longer blocked.
- **Agent tool feedback**: failed shell commands now give the model their exit code and the tail of stderr/stdout instead of only `exit code 1`; `run_command` honors the executor's 120 s / 5 min budgets (approval time no longer counts), runs non-interactively, keeps the end of long output, and no longer re-runs a command after a persistent-shell timeout. Local commands that merely mention `fetch`, `axios` or a loopback URL are no longer blocked as shell networking.
- **Reading and editing files**: truncated `read_file`/`read_files` results report what was delivered and where to continue; repeat-read caching serves only the identical window; distinct edits and test re-runs are no longer blocked as loops; `edit_file` tolerates CRLF and numbered-view prefixes, points misses at the closest lines, and refuses to re-encode non-UTF-8 files; grep keeps partial matches, honors `.gitignore`, and glob matches Windows paths; `web_fetch` extracts PDF text, decodes declared charsets, and pages long results.
- **Routing and step contracts**: work follow-ups ("do it", "why is the test still failing?") keep tool access; questions about the user's project read the workspace first; refinements no longer wipe conversation history; coding and non-English requests route to execution; scoped prohibitions ("don't edit vendor/") no longer make tasks read-only or plan-only; equivalent tools satisfy step contracts; inspect-then-fix and fix-and-verify steps are not failed for doing the fix; test runs are required only on run intent and after the last edit.
- **Loop control and completion**: progress-aware stop nudges and follow-up locks, recovery after transient tool failures, nudges for steps that only describe an action, turn-limit warnings, a non-preemptive soft deadline, and a passing re-run required to clear a failed test. Completion checks count evidence from observed tools rather than wording, reject fabricated test reports and missing requested files, explain partial results, and no longer fail tasks when an independent verifier times out. A test command that failed and never passed again is named in the completion notes when the task only passed a different test command, and a task that asked for tests then ends as a partial success.
- **Context and prompts**: pinned memory/profile blocks no longer duplicate every turn; planner rules and the JSON contract survive the prompt budget; step context no longer claims earlier file contents are present; compaction keeps the newest work; overflow recovery stops retrying unchanged requests. Execution prompts add a coding workflow, drop contradictory persona/format rules and irrelevant routing text, state the platform and shell, and keep the cached prefix stable.
- **Model providers**: transient errors (Anthropic 529/500, connection resets, Bedrock throttling) are retried or failed over while quota errors fail fast; no assistant-prefill requests; reasoning headroom for small text budgets; tool calls are never reported as `end_turn`; Ollama gets an explicit `num_ctx`; refusals and content filters end cleanly; `max_tokens` truncation and output-cap 400s recover; LLM deadlines scale with the output budget; usage is counted consistently across providers.
- **Browser, delegation and documents**: headless navigation no longer auto-clicks arbitrary "OK/Continue" elements; missing selectors fail in about 15 s with candidate elements; page text is read from the rendered page with pagination; `orchestrate_agents` queues tasks beyond the active child limit; sub-agent extraction mode no longer triggers on words like "domain". Spreadsheets store numbers and formulas as real cells; presentations keep all content and never invent chart data; DOCX/PDF keep tables, lists and non-Latin text.
- **Browser preview desktop isolation**: restrict the preview approval notice and associated composer/sidebar behavior to browser clients, restoring native desktop presentation without changing approval settings. Full shared-runtime desktop compatibility remains unverified.

### Security

- **Signal channel command injection**: signal-cli and ngrok commands no longer run through a shell, so message text and other arguments can't be interpreted as shell commands. On Windows, the `signal-cli.bat` launcher runs with quoted arguments and the message is passed on stdin; arguments `cmd.exe` could interpret are rejected. Reported by Tal de Vries (@tal2k9dev-star). Advisory: GHSA-ggwv-w8g3-mc75.
- **Remote ACP agent credentials**: credentials of remote ACP agents (`authorizationHeader`, `bearerToken`) are kept in encrypted secure settings instead of the agent card, and agent cards returned or broadcast over the Control Plane no longer include them. Registration fails instead of storing a credential in plain text. Existing agents are migrated the first time CoWork loads them (with the Control Plane on, or when a task uses remote agents); if a credential can't be stored, that agent is not called until it can. Without an OS keychain, the desktop app and `coworkd` encrypt them with an app-level key kept in the profile; the Node-only daemon does not run ACP.
- **Remote ACP dispatch admission**: work sent to a remote ACP agent now passes the tool policy, workspace and profile network policy and approval like local work; a denied or unapproved send fails with a visible reason before anything leaves the machine, prompts are redacted for secrets, and requests are DNS-pinned without following redirects.
- **Connector blocklist enforced**: the `connectors.blocked` admin policy was editable but not applied. Blocked MCP connectors are no longer started, tested, enabled, installed or called (including connections opened before the block, and requests waiting for approval), their tools are hidden from the agent, and changing the policy disconnects or reconnects servers immediately.
- **PDF worker memory limit holds under heap flags**: `--max-old-space-size` (in `NODE_OPTIONS`, on the command line or in Electron's `--js-flags`) is process-wide and overrode the PDF workers' memory limit, letting a hostile PDF use gigabytes before failing. The app now also watches each PDF worker's heap and stops it at its limit whatever flags the process runs with.
- **ACP agents on Windows**: npm `.cmd` shims are resolved to `node.exe` and run without a shell, so prompt text is not re-parsed.
- **Researcher authority**: researcher child tasks can no longer inherit bypass, shell or ACP authority from a parent, a caller override, a saved task or a recovered queued message.
- **Keychain identity and credentials**: a known value is checked against the OS keychain key at startup, and secure settings are not saved under a different identity; protected-credential requests without a task ID are accepted only from the local owner.
- **Channel approvals and admin policy**: legacy and webhook channel approvals can no longer unlock exact reviews; policy updates that weaken safety settings need confirmation in a native dialog; the acpx fallback is pinned to a reviewed version.
- **Memory privacy hardening**: private, suppressed and redacted memories never reach prompts or recall tools; group channels and sub-agents get no memory by default; secrets are redacted at every memory write; deleting local memory also forgets its Supermemory copy, and **Disconnect & purge** removes every recorded copy; session checkpoints are signed; background memory writers follow the workspace access profile. See [Memory Engine](memory-engine.md).
- **Browser connection enforcement**: install visible-browser guards before first navigation, resolve task permissions during registration, and pin Chromium connections through a policy-enforcing local proxy, including redirects. WebSockets and external CDP attachment are refused; shared cookie partitions require every active task to permit the destination.
- **Subprocess and tunnel authority**: apply administrator network restrictions to code execution and unsandboxed shell fallback; serialize live tunnel updates, revoke replaced relay clients, and contain malformed client messages while retaining audit and heartbeat traffic.
- **Document and webhook limits**: cap Office/OpenDocument archive input, entry count, actual expanded bytes, and PPTX table dimensions; authenticate cron webhooks before incrementally reading their 1 MiB body limit.
- **Git and updater hardening**: disable repository fsmonitor hooks in browser Git operations and disable updater installation on ordinary application exit.
- See the [October 2 browser and runtime fix record](security-fixes-2026-10-02-browser-runtime.md) for these nine findings and two hardening items, source and test mappings, compatibility changes, and local verification limits.
- **PDF parsing and local sockets**: every main-process PDF parse runs in bounded workers (time, memory, text and concurrency limits); network-enabled sandboxed commands can no longer reach other programs' local sockets such as the Docker daemon.
- **Agent harness hardening**: the prompt-injection filter annotates tool results instead of rewriting them and catches phrases split across lines; grep's `.gitignore` lookup is confined to repositories inside the workspace; fetched PDFs parse in a worker with memory, time and text limits; generic cookie dialogs are auto-dismissed only when they overlay the page and only with reject choices; queued orchestration tasks count against the child-agent limit.
- **Process sandbox policy**: enforce read-only subtrees, recursive Git/policy protections, and separate delete authority across macOS process backends; reject Docker mount configurations that cannot enforce those boundaries. Host directory moves/removals require guarded file tools on macOS.
- **Code execution permission**: require shell capability and shell approval handling for Python, JavaScript, and shell `execute_code` calls.
- **Saved provider credentials**: bind credential reuse to the configured endpoint during model discovery, connection tests, and settings saves; changed destinations require replacement credentials.
- **Relay and plugin download availability**: contain malformed WebSocket upgrade URL errors, and cap plugin manifests at 1 MiB with an active 15-second download deadline.
- **HTTP redirect credentials**: replace caller headers with public defaults on origin changes and reject cross-origin redirects that preserve a request body.
- **Grep execution limits**: move regex and glob matching into a terminable worker with a 500 ms per-job deadline, and cap pattern size and brace expansion.
- **Pulse request limits**: enforce the 16 KiB body cap while streaming, canceling oversized input before complete buffering.
- **Read-only MCP tunnels**: deny all tool calls in read-only mode, including allowlisted and ambiguously named tools; discovery and resource reads remain available.
- **Git skill import boundaries**: reject checkout symlinks before discovery or manifest reads and reject symlink bundle roots during staging.
- See the [October 2 security fix record](security-fixes-2026-10-02.md) for these five findings, compatibility changes, regression coverage, and verification limits.
- **Canvas task boundaries**: isolated Canvas windows and interactive previews now enforce the owning task's live network policy, origin approval, and session ownership. HTTP(S) connections use validated DNS addresses; WebSocket and other remote schemes are blocked.
- **HTTP connection and response limits**: pinned DNS validation to the actual socket, bounded decoded responses to 5 MiB, and kept request deadlines active through body consumption.
- **Channel webhook limits**: LINE, Teams, Google Chat, Feishu, and WeCom reject request bodies over 1 MiB with HTTP 413 before provider processing.
- **Secure MCP tunnel lifecycle**: added an explicit client-method allowlist, blocking host shutdown and malformed tool calls regardless of read-only mode.
- **Imported skill archive limits**: bounded downloads and incremental ZIP inflation before complete allocation, enforcing per-file and cumulative expanded budgets.
- See the [security fix record](security-fixes-2026-09-30.md) for all six findings, compatibility changes, regression coverage, and recorded validation.

### Removed

- **Digital Twins, Companies and Symphony**: removed with their persona templates and `twin-*` skills.
- **Stealth fetcher and sign-in routes**: the stealth scraping fetcher and the Google Antigravity and Gemini CLI sign-in routes are removed; saved stealth settings fall back to Playwright and those sign-ins move to another configured provider.
- **Ideas panel**: removed the Ideas page and its sidebar destination. All of its workflows, including their skill prompts, now live in the use-case gallery. A pinned Ideas shortcut is dropped when the app loads.
- **Personal Health**: discontinued the Health dashboard, source imports, macOS Apple Health/HealthKit bridge, and related build and packaging paths to focus engineering effort on core agent workflows, integrations, and reliability. Upgrading deletes the retired Health data in the active CoWork profile; older settings backups cannot restore it. See the [decision record](personal-health-discontinuation.md).
- **Mobile Companions**: discontinued the iOS/Android companion apps, the Mobile Companions settings tab, the companion token, and the Control Plane node role and `node.*` methods to focus engineering effort on core agent workflows, integrations, and reliability. Upgrading deletes the stored companion token; older companion apps are refused with a discontinued error. See the [decision record](mobile-companions-discontinuation.md).

## [0.5.54] - 2026-09-20

### Changed

- **Release publication**: registry bundles now retain exact package bytes across retries, resolve draft GitHub releases through the release list fallback, and keep scoped GitHub Packages access at the registry default.
- **Public adoption reporting**: refreshed generated README signals, detailed snapshot data, and append-only history from the public GitHub/npm sources.

### Fixed

- **Release integrity**: package checksums are validated before archive parsing, and recovery workflow paths work on GitHub-hosted runners without unsupported job-level runner contexts.
- **Release notes**: see [Release Notes 0.5.54](release-notes-0.5.54.md).

## [0.5.53] - 2026-09-20

### Added

- **Release notes for 0.5.53**: see [Release Notes 0.5.53](release-notes-0.5.53.md).
- **MLX-LM local inference**: added a first-class Apple Silicon `mlx` provider with native-platform and Python-runtime checks, quantized-model quick picks, local `mlx_lm.server` lifecycle controls, OpenAI-compatible `/v1` routing, legacy endpoint normalization, and a complete [MLX-LM Local Inference guide](mlx-lm.md).
- **Atomic Chat and local execution profile**: added an opt-in Atomic Chat `/v1` adapter with exact model discovery, typed connection failures, and CoWork-owned task/permission boundaries, plus the versioned `local-balanced-v1` profile for bounded local output budgets, capability evidence, and single-generation admission. See [Atomic Chat inference](atomic-chat.md) and [local-model execution](local-model-execution.md).
- **Access profiles**: added Codex-style **Ask for approval**, **Approve for me**, **Full access**, and **Custom** profiles combining sandbox, approvals, reviewer behavior, network, filesystem, and domain policy across desktop, CLI, remote, managed, automation, channel, and child-task surfaces.
- **Access profile documentation**: added the canonical [Access Profiles guide](access-profiles.md) covering selection, defaults, custom profile fields, inheritance, fail-closed behavior, migration, compatibility, and verification.
- **Approval-boundary validation**: added the [migration plan](approval-boundary-migration-plan.md), [validation record](approval-boundary-validation.md), real SQLite smoke harness, and regression specification for routine in-scope work, scoped exceptions, grant invalidation, sandbox enforcement, and bounded ACP behavior.
- **Jev Decision Support and Active harness**: added the [Jev Decision Support and Harness guide](jev.md) and [JEV harness validation record](jev-harness-validation.md) covering typed provider routing, bounded model/strategy/team/tool decisions, separate Jev usage accounting, and headless execution behavior.
- **Durable WorkSessions**: added canonical lifecycle contracts, activity leases, projections, operational metrics, replay evaluation, rollout controls, turn guards, and control-plane/daemon integration. See [WorkSession model](work-session-model.md).
- **Bots and collaboration**: added persistent bot profiles and conversations, team messaging, agent rosters, session dashboards, and improved collaborative execution status. See [Bots and Conversations](bots-and-conversations.md).
- **Box Brain and CoWork Pulse**: added Box-backed memory/search integration and an explicitly opt-in, content-free Pulse collector with consent, deletion, update-check separation, D1 schema, and validation coverage. See [Box Brain](box-brain.md) and [CoWork Pulse](cowork-pulse.md).
- **Local preview and task-surface state**: added governed local preview processes, session-aware preview cards, composer draft/attachment fencing, task-event scheduling, and task selection restoration.
- **Skills and connectors**: expanded bundled and registry-managed guidance, including Box and TypeSafe AI entries, architecture-design workflows, and stronger skill/import validation.

### Changed

- **Profile-first command access**: removed the new-task shell enable/disable control. Command tools now derive from the selected profile; legacy shell fields and permission modes remain only at compatibility boundaries.
- **Routine work no longer interrupts for approval**: named profiles authorize in-scope reads, writes, edits, artifacts, and available sandboxed commands without creating approval rows or lifecycle events. External paths, explicit consent, sensitive exports, and hard boundaries remain governed separately; `approval: "never"` denies missing authority without waiting.
- **No-popup tool-policy decisions**: the default runtime keeps the legacy tool-approval popup queue disabled. Allowed operations run silently; unresolved asks become an assistant message and durable inline **Deny** / **Allow once** card, including network, credential, export, MCP/external-side-effect, and eligible outside-workspace requests. Legacy popup approvals are opt-in diagnostics via `COWORK_APPROVAL_PROMPTS=on`, and pending approval state fails closed on restart. Private browser input and native credential confirmations remain separate.
- **Memory write default**: durable memory writes auto-commit in the no-prompt runtime. The review queue is an explicit compatibility mode, and stale queued writes are rejected without replay during migration.
- **Governed cross-surface execution**: documented that browser, computer-use, connector, MCP tunnel, memory, skill, channel, automation, terminal, remote, and managed-agent surfaces inherit the effective profile and cannot widen it.
- **Fail-closed policy documentation**: documented unavailable or backend-incompatible profiles, finite filesystem/domain boundaries, protected paths, and the separation between logical profiles, sandbox backends, approval behavior, and execution modes.
- **Active JEV routing documentation**: documented the eligibility gates, decision purposes, deterministic authority boundaries, CLI/runtime build split, telemetry inspection, and repeated benchmark methodology for standard-versus-JEV comparisons.
- **Task and artifact surfaces**: improved composer drafts/attachments, timeline projection, task selection, disclosure, session progress, artifact previews, and large-session rendering/replay stability.
- **Provider and release tooling**: added MuAPI transcription recovery, OpenRouter onboarding recovery, Vite 8/Vitest migration coverage, documentation-version validation, registry-publication recovery, bundle/smoke helpers, and detached updater-signature verification.

### Security

Full-codebase security review; see the [Security Hardening Record](security-hardening.md)
for the defect, fix, and enforcement point of each item.

- **Workspace policy files are no longer agent-writable**: `.cowork/policy/**` (permission mirror and tool-policy script) and `.git/**` are protected mutation boundaries, denied with reason `protected_path`, which no approval or rule can satisfy. Previously an agent could grant itself `run_command` by writing one JSON file, or plant a git hook that runs outside the tool sandbox. `.git/info/exclude` is carved out.
- **Checked-in permission manifests treated as untrusted input**: `allow` rules in `.cowork/policy/permissions.json` apply only when mirrored by a rule approved on this machine; `deny` and `ask` still apply immediately.
- **Inverted TLS certificate pinning fixed**: `checkServerIdentity` returned booleans where Node expects `Error`/`undefined`, so a mismatched certificate was accepted and the correct one rejected — enabling pinning removed hostname verification instead of adding to it, and the control-plane token was sent to whatever endpoint answered.
- **`config.get` no longer returns the admin token**: the payload is redacted, so a read-scope companion node token can no longer be exchanged for admin scope. Also keeps the token out of `cowork doctor --json` output.
- **Remote MCP registry entries cannot silently supply a spawn command**: bundled connectors now take precedence over same-named remote entries, provenance is stamped rather than inferred, and installing a remote entry requires confirmation showing the exact command, arguments, and environment keys. Fails closed with no confirmation route. Gates the marketplace and the agent's `integration_setup` alike.
- **Inbound webhooks fail closed**: Feishu, WeCom, Telegram webhook mode, and the cron webhook no longer skip signature/secret verification when the credential is unset. See the breaking-change table in the hardening record.
- **`/approve` requester check applies in every context**: it previously applied only to group chats, so a 1:1 message could satisfy someone else's pending tool approval.
- **Hooks server authenticates before side effects**: the `request` event reaches the trigger engine and can create a task, and was emitted before the token check — reachable from any web page via a bare `<img>` tag.
- **Agent fetches cannot reach internal addresses**: cloud instance metadata, private ranges, link-local, and `*.internal` are blocked before any allow rule, including via DNS resolution and on every redirect hop. Loopback stays reachable for local development servers.
- **Single scheme allowlist for `shell.openExternal`**: new-window and `will-navigate` paths previously accepted any scheme, reachable from unsanitized document hyperlinks. App-origin checks now compare parsed origins instead of string prefixes.
- **Detached release signatures**: update artifacts can be verified with an embedded Ed25519 public key before installing, requiring no code-signing certificate. Inert until a key is generated — see [Release Signing](release-signing.md).
- **Salesforce connector pagination cursors confined to the instance origin**: a model-supplied cursor previously received the live OAuth bearer token for any URL.
- **App-level settings encryption reworked** (`app2:`): PBKDF2 arguments were inverted so a constant shared by all installations acted as the password; the predictable path-derived fallback is removed and now fails closed; the checksum no longer digests the plaintext. Legacy records are re-encrypted in place on next load.
- **SSH tunnel argument injection fixed**: `username`/`host` are charset-validated so a leading `-` cannot become an OpenSSH option such as `-oProxyCommand=`, and the connection test validates its config at all.
- **Plugin packs**: `https://` only, no clone redirects or credential helper, and the manifest entry point is confined to the pack root.
- **Renderer HTML preview sandbox**: removed `allow-same-origin` from the file-viewer `.html` preview iframe, which had given arbitrary workspace HTML access to the privileged renderer API.
- **Tray quick input escapes agent-authored text** and the window carries its own CSP.
- **File-viewer IPC resolves the workspace root from the database** instead of trusting a renderer-supplied path that it then checked containment against.
- **`compile_latex` passes `-norc` and `-no-shell-escape`**, so neither a workspace `.latexmkrc` nor `\write18` can execute commands.
- **Command injection in `batch_image_process` fixed**: the ImageMagick 7 fallback built a shell string with `JSON.stringify`-quoted paths, which does not escape `$` or backticks.
- **Pulse collector rejects an unset admin token** instead of accepting `Bearer undefined`.

### Fixed

- **Write-tool classification unified**: several tools declared in `TOOL_GROUPS["group:write"]` classified as read-only, so they were auto-allowed in default mode and permitted in Plan mode despite its non-mutating guarantee. Classification now derives from the canonical taxonomy, with a regression test over every group member.
- **Trusted command patterns no longer span shell operators**: the shipped default `echo *` matched `echo ok && curl … | sh`. Compound command lines are ineligible for pattern trust, and trusted commands are subject to the same auto-approval safety check as other auto-approved commands.
- **Approval reuse no longer spans different programs**: batch reuse is retained, but command lines that chain/pipe or invoke an interpreter are keyed verbatim, so approving `sh -c "npm test"` no longer covers `sh -c "curl …|sh"`.
- **`copy_file` no longer inherits the source's executable bit.**
- **Electron build errors surfaced by `tsconfig.electron.json`**: fixed a `ws` `checkServerIdentity` type mismatch, an `unknown` settings type, and a missing logger that `npm run type-check` did not catch.
- **Deployment-posture evaluation reads unredacted settings**, so redacting the `config.get` response does not affect posture checks.
- **Headless Active JEV tool review**: concerning Jev observations no longer create a second approval request when a headless task already has explicit non-interactive authority; the observation remains in the policy trace while hard policy, permissions, security, and OS consent stay authoritative.
- **Jev telemetry migration isolation**: a repairable legacy LLM source-id index failure no longer prevents creation of the independent `jev_call_events` table and indexes.
- **Runtime lifecycle isolation**: preserved terminal outcomes, normalized tool results, isolated report projections by database, guarded stale session messages, improved graceful shutdown, and repaired legacy migration edge cases.
- **Provider and mailbox resilience**: improved provider onboarding/routing, transcription responses, mailbox retries, automation recovery, and local-model admission failures.

## [0.5.52] - 2026-08-27

### Added

- **OpenRouter image generation**: added dedicated image API routing for all OpenRouter image models, including `meta/muse-image`, live image-model discovery, endpoint capability negotiation, provider pinning, multi-image output, supported advanced options, and safe local/remote reference-image inputs.
- **OpenCode Zen and Go**: added curated model catalogs, transport-aware Responses API and Anthropic Messages routing, custom Responses-compatible endpoints, and OpenCode image-capability metadata.
- **SearXNG and Web Search Plus**: added a guarded private-search provider with explicit provider routing, locale and safe-search controls, endpoint policy forwarding, settings validation, and the Web Search Plus workflow pack.
- **Atlas Cloud transcription**: added the Atlas Cloud transcription provider and success-state handling for completed transcription jobs.
- **Provider and model-picker UX**: refreshed the main model picker for richer metadata, responsive layouts, custom model IDs, and clearer model browsing.

### Changed

- **Release notes for 0.5.52**: see [Release Notes 0.5.52](release-notes-0.5.52.md).
- Upgraded the desktop runtime to Electron `44.0.0` and raised the minimum supported Mac to macOS 13 Ventura.
- Added a shared platform policy for the app bundle, updater metadata, npm launcher, documentation, and artifact smoke tests. `0.5.51` remains the final Monterey-compatible release.
- Made Browser Use Cloud V4 the default cloud browser backend and refreshed product/provider documentation for the open-source multi-provider AI super app positioning.
- Added bounded Browser Use Cloud retries with `Retry-After` handling and structured retryable errors, plus Scrapling request throttling, timeout/proxy forwarding, and response classification.
- Added bundled skill distribution metadata and corrected public npm adoption coverage/reporting.

### Fixed

- Blocked incompatible npm, Git, and packaged updates before mutation and added explicit rollback guidance.
- Added in-app fallback when native notification delivery fails asynchronously.
- Derived native SQLite repair versions from the active package manifest.
- Hardened security evaluation, managed MCP metadata validation, legacy database migrations, task/state persistence, mailbox fallbacks, and custom CLI provider credential recognition.
- Fixed clean CI and release test preparation for the Node native PTY dependency and pinned Numbat fixture.
- Fixed Windows Numbat archive extraction to retain native drive paths during release packaging.

## [0.5.51] - 2026-08-17

### Added

- **Release notes for 0.5.51**: see [Release Notes 0.5.51](release-notes-0.5.51.md).
- **Agent security with Numbat**: added a disabled-by-default, checksum-verified Numbat runtime with monitor/enforce modes, bounded tool-call projections, rule provenance, findings and decisions, scheduled scans, incident case bundles, retention controls, CLI operations, and optional external hooks. Numbat can add restrictions but cannot grant permissions or suppress ordinary approvals.
- **Bounded long-document analysis**: added deterministic read-only review for named `.docx`, `.pdf`, `.md`, and `.txt` sources, including safe workspace discovery, extraction, overlapping analysis windows, complete coverage accounting, evidence reduction, split retry, cancellation, and partial-success reporting when final synthesis times out.
- **Native System Voice TTS**: added capability detection and local text-to-speech adapters for macOS `say`, Windows PowerShell/SAPI, and Linux `espeak`. System speech recognition remains explicitly reported as unavailable so users can select OpenAI or Azure Whisper when transcription is needed.

### Changed

- **WSL native window frame**: WSL/WSLg sessions now retain the operating system window frame and render the in-app toolbar as a non-draggable row. This remains a best-effort compatibility path pending visual validation on representative WSL hosts.
- **Sidebar update action**: moved the update action into the sidebar footer so it remains available without occupying the main task header.
- **Long-session timeline performance**: added bounded timeline pages, cursor-based history loading, replay-tail transport, detail hydration, payload byte budgets, truncation metadata, renderer caches, and large-session profiling fixtures to keep task switching and replay predictable.
- **Runtime and dependency maintenance**: refreshed the Electron, SQLite, provider, messaging, charting, and packaging dependency set; expanded native/runtime compatibility checks; and refactored the main application architecture and CLI/daemon boundaries without changing the local-first product model.
- **Persistent UI density**: power density selection now persists across restarts and is applied during early renderer bootstrap to reduce visual layout changes during startup.

### Fixed

- **Linked source-checkout dependency repair**: the `cowork-os` launcher and native SQLite recovery now preserve lockfile-defined versions and development dependencies when a global command is linked to a Git checkout, preventing runtime self-healing from upgrading Electron or removing Vite, Vitest, TypeScript, and other local development tools. Packaged npm installs continue to repair runtime dependencies without installing the development toolchain.
- **Timeline completion ordering**: preserve the final task completion event, suppress stage chatter emitted after completion, retain relevant tool output, and sanitize namespaced tool tags before rendering.
- **Planning and document-analysis reliability**: hardened document source discovery and extraction, chunk retries, evidence reduction, local Ollama budget selection, and recovery from incomplete planner output.
- **Timeline final-response coalescing**: prevent duplicate final responses and preserve the intended completion/tool-output ordering during replay and live rendering.
- **Browser navigation and renderer recovery**: restricted Browser Workbench navigation to approved web schemes and added renderer-crash handling so invalid destinations and renderer failures surface controlled recovery behavior.

## [0.5.50] - 2026-07-20

### Added

- **Release notes for 0.5.50**: see [Release Notes 0.5.50](release-notes-0.5.50.md).
- **Main-screen Automation Studio**: added Discover, Library, Builder, and Activity views under the main sidebar **Automations** destination, with conservative prompt-to-draft generation, eight built-in templates, a searchable action catalog, typed variables, explicit Yes/No branch authoring, dry-run and Google-scope review, immutable activation versions, manual runs, turn-off controls, per-step approvals, cancellation, and backing-task links. Added the complete [Automation Studio guide](automation-studio.md).
- **Deterministic workflow runtime**: added versioned structured definitions, graph validation, bounded conditions/filters/for-each execution, a durable deduplicated event inbox, Google Workspace polling starters with cursor pagination, action adapters, signed outbound webhooks, secure secret references, connector allowlist/schema checks, run/step/event/sample persistence, retry policy, retention cleanup, and additive legacy Routine compatibility.
- **ChatGPT subscription GPT-5.6 controls**: added `gpt-5.6-sol`, `gpt-5.6-terra`, and `gpt-5.6-luna` to the ChatGPT OAuth model catalog; added model-specific Low/Medium/High/Extra High/Max/Ultra effort choices matching Codex (Ultra on Sol and Terra only); and forwarded reasoning effort plus response verbosity through the ChatGPT Codex Responses transport. See [LLM Providers & Costs](providers.md#openai--chatgpt).
- **Bundled `unbroker` skill**: added a global consent-gated privacy cleanup workflow for authorized data-broker and people-search opt-outs, with a local PII ledger, deterministic `pdd.py` action queue, human-task digest, recurring recheck support, and related docs. Added [Unbroker Skill](skills/unbroker.md).
- **Session archive and retention controls**: added non-destructive session archive behavior, previewable filtered prune operations, automatic daemon retention settings, sidebar archived-session filtering, and CLI/runtime coverage.
- **Mixture of Agents provider**: added advisor/aggregator orchestration, slot-specific provider routing and failover, usage aggregation, reference caching, recursion protection, Settings integration, and corporate TLS/Zscaler guidance. Added [Mixture of Agents](mixture-of-agents.md).
- **Browser Workbench annotations**: added persistent browser-target annotations, live element pins, an annotation composer, send-to-agent context, lifecycle events, and repository/renderer coverage.
- **Inline mail compose frames**: assistant email drafts can render inline for review before sending, with richer recipient/body inputs, draft retrieval over IPC, send-status polling, and in-place event updates.
- **Video attachment analysis**: uploaded `.mp4`, `.mov`, and `.webm` files are copied into the workspace, sampled into representative frames, passed to image-capable models, and shown as contact-sheet/full-frame image artifacts in the task timeline. Added [Video Attachments](video-attachments.md) documentation.
- **Google Calendar MCP tools**: added Calendar coverage to the Google Workspace MCP connector, including calendar listing, event list/read/batch read, availability/freeBusy lookup, and confirmed event create/update/delete. Composer mentions now merge these `google-workspace.calendar_*` tools with native `calendar_action` under one Google Calendar chip.
- **Memory Write Governance docs**: documented approval modes for durable archive, curated, background, and external memory writes; clarified the pending approval queue lifecycle; documented sensitive external-memory blocking before queue persistence; and corrected storage docs to distinguish encrypted settings/fields from the normal SQLite database file.
- **Architecture design orchestration**: added bundled Rhino, Blender, and ComfyUI MCP connectors plus the `architecture-design` skill for concept architecture workflows. The connectors are local-only, enforce project-root file boundaries, expose registry/capability metadata, and document setup, safety, and artifact expectations across the connector and skill docs.
- **Cross-platform desktop location**: `get_current_location` now works on macOS (Core Location), Windows (Windows.Devices.Geolocation via PowerShell), and Linux (GeoClue2 via gdbus). Each platform uses a bundled helper script that outputs a standard JSON envelope; the `DesktopLocationService` tries the first available provider. The macOS helper now includes the `com.apple.security.personal-information.location` entitlement required for Core Location authorization. Location access requires explicit one-time user permission on each platform and cannot be auto-approved or persisted.
- **xAI Grok OAuth / SuperGrok provider docs**: documented the new `xai-oauth` provider option, SuperGrok browser sign-in flow, `grok-4.3` default model, token-refresh behavior, xAI API-key alternative, and related provider-count updates across README, getting started, provider, migration, status, feature, and positioning docs.
- **Durable Runtime Context docs**: documented opt-in active-task durable recall, `context_grep` / `context_describe`, summary DAG parent links, clear-memory behavior, enable/disable expectations, diagnostics, edge cases, validation commands, and manual test prompts.

### Changed

- **Automation product placement**: structured flow authoring now lives in the main Automations tab instead of Settings. **Settings > Automations** remains the advanced surface for prompt-based Routines, Task Queue, Workflow Intelligence, Scheduled Tasks, Webhooks, Event Triggers, and Daily Briefing.
- **Workflow safety and lifecycle**: external writes and data exports require approval under safe/default policies, external automatic retries are capped at one, active versions are isolated from saved drafts, and re-enabling validates the active version's current account scopes and secret references.
- **Browser and computer-use approvals**: background/headless execution is preferred unless visible Browser Workbench or native computer control is requested or approved; visible fallback choices can be governed by permission rules.
- **Provider ordering**: moved OpenRouter, OpenAI, Mixture of Agents, Claude, Gemini, and DeepSeek to the front of the built-in provider list while preserving the relative order of remaining providers.
- **Replay controls**: hid replay controls behind an explicit toggle to keep the default task surface focused.
- **First-run onboarding docs and UX**: documented the staged first-run setup flow, ChatGPT subscription sign-in path, local Ollama detection, free-option provider badges for OpenRouter/Gemini/Groq, and the fixed-frame onboarding recap with a scrollable review body.

### Fixed

- **Automation Studio startup and database upgrades**: registered the complete `routine:workflow*` IPC surface, ordered compatibility-column migrations before dependent indexes, and made the dev launcher detect an already-running source Electron instance before macOS bundle rebranding. Missing-handler, legacy `workflow_run_id`, silent single-instance exit, and same-bundle `SIGABRT` failures now surface actionable diagnostics without destructive database recovery.
- **Automation Studio layout and scrolling**: made the main Automations page the vertical scroll owner, removed task-view width constraints, bounded internal panes, wrapped long card content, and added responsive collapse plus placement/layout regression coverage.
- **Workflow recovery and cancellation**: requeue processing events after restart, recover runs before draining new events, move interrupted steps to explicit outcome verification, propagate cancellation into agent/Google/webhook work, continue Gmail/Drive pagination without skipping capped backlogs, and redact/prune durable payload data.
- **ChatGPT OAuth token exchange**: added an Electron network fallback for the OpenAI token endpoint, preserved Node fallback behavior, and surfaced useful refresh errors instead of collapsing them into generic failures.
- **Build-health evidence checks**: kept `package.json` inspection read-only, required concrete command/API evidence, and tightened completion-report parsing.
- **Mail draft sending state**: poll draft status during send so compose frames accurately reflect delivery progress.
- **Memory FTS performance on Electron main thread**: eliminated synchronous SQLite FTS blocking (1.5s spikes → no slow FTS on task path) via a dedicated prompt-recall fast path that skips imported-global search, hybrid semantic scoring, and double `getFullDetails` round-trips; batched tier-tracking UPDATEs; LRU cache for prompt-recall results; background marker-based lookups switched from FTS to direct LIKE queries; composite `(workspace_id, created_at DESC)` index; and richer slow-FTS instrumentation with token count, row count, limit, and workspace context. See [Memory FTS Performance](memory-fts-performance.md).
- **Google Workspace settings-save burst during mailbox sync**: added in-memory token cache in the OAuth refresh path so sequential `gmailRequest` calls within a sync loop reuse the refreshed token instead of re-refreshing and re-saving settings on every API call (22 redundant DB writes → 1).
- **OutputFilter YAML capabilities false positive**: tightened `capabilities:\n  -` and `constraints:\n  -` prompt-leakage patterns to require surrounding system-prompt-like context (`system_role:`, `agent_config:`, etc.) before triggering, and lowered their standalone weight from 3 to 1 to prevent false positives on legitimate feature-comparison output.
- **Multitask resource stability**: comprehensive performance fixes addressing renderer memory growth (7.4 GB → <2 GB target), MCP server process leaks (27 leaked → ref-counted lifecycle), synthesis prompt bloat (244k → 100k char budget), React infinite render loops, SQLite lock contention (WAL mode + busy timeout), and executor cache pressure. See [Performance & Stability](performance-stability.md).
- **Collaborative team run phase tracking**: added `execute` phase to `AgentTeamRunPhase` so the UI shows "Agents are executing..." during active child task work instead of "Thinking...".
- **Blocked task progress status**: preserved the blocked state in task-progress summaries instead of classifying every blocked task as waiting for approval.
- **Read-only review safety**: review tasks automatically snapshot git state at start and restrict system interaction tools (screenshots, clicks, mouse) to prevent accidental workspace modifications.
- **Workspace verification deduplication**: identical verification commands in the same workspace are deduplicated at the daemon level, preventing concurrent `tsc --noEmit` or build processes.

## [0.5.49] - 2026-06-08

### Added

- **Release notes for 0.5.49**: see [Release Notes 0.5.49](release-notes-0.5.49.md).
- **CLI local runner**: added the `cowork` npm binary, CLI source/build coverage, local Control Plane discovery, terminal UI helpers, direct-run support, and package inclusion for `tsconfig.cli.json`.
- **Browser Use Cloud stealth backend**: Browser V2 can explicitly route `browser_navigate` through Browser Use Cloud with `browser_provider: "browser-use-cloud"`, using `BROWSER_USE_API_KEY` or encrypted `browser-use` settings, Browser Use API v3 session creation, CDP attach, optional proxy/profile/timeout/recording/screen controls, stale-session retry, and remote-session stop handling.
- **Codex Security workflows**: added repository, diff, and deep security scan workflows, workspace-local scan artifact orchestration, report validation/render helpers, and the bundled Codex Security plugin pack with skills, references, scripts, and assets.
- **Automation outcomes**: scheduled/automated runs can now record actionable, informational, low-value, and failed outcomes, with Mission Control surfacing outcome summaries and recent run details.
- **Usage Insights token heatmap**: added a 12-month token activity overview with daily, weekly, and cumulative heatmap modes.
- **Prompt composer link chips**: pasted standalone web URLs are converted to compact Markdown links and rendered as favicon chips in the composer.
- **Public adoption stats**: added public GitHub/npm adoption stat collection, README rendering, history snapshots, and generated adoption reports.
- **Namespaced skill slash commands**: slash command resolution now supports namespaced skill routes.

### Changed

- **Browser V2 docs and safety model**: documented Browser Use Cloud configuration, explicit opt-in behavior, private/local target blocking, redacted Browser Use errors/URLs, and retryable pending-stop results across Browser Workbench, Browser V2 architecture, getting started, troubleshooting, development, feature, and architecture docs.
- **Startup and Control Plane behavior**: reduced sluggish desktop startup paths, tuned deferred startup work, and added an opt-in desktop Control Plane auto-enable path.
- **Renderer shell polish**: improved task-list load-more state, reduced static Control Plane polling, isolated Settings sidebar search into a memoized component, and de-duplicated adjacent timeline failures in summary mode.
- **Timeline event display**: improved browser action classification, timeline labels, event projection, and parallel group rendering for clearer task progress.
- **Tool prompting**: contextual prompt guidance now wins over generic tool guidance when both apply.
- **Documentation refresh**: refreshed README and docs for CLI usage, security scans, Browser Use Cloud, setup, troubleshooting, security, plugin packs, project status, and public adoption signals.

### Fixed

- **Security and auth hardening**: hardened webhook and MCP host auth, authenticated CoWork host tunnel forwarding, blocked cross-host Scrapling redirects, restricted `open_url` to web schemes, and tightened web fetch/scraping guardrails.
- **Executor completion guardrails**: strengthened completion contract handling, file mutation verification, command requirements, and frontend browser-preview guidance.
- **Automation permissions**: automated tasks now default to `dont_ask` permission behavior.
- **Database migrations**: repaired pinned activity schema migration behavior and added legacy/schema migration coverage.
- **Provider routing**: fixed retired Anthropic model handling and OpenCode Go Qwen 3.7 Max routing.
- **Payments policy**: fixed x402 payment approval enforcement.
- **Everyday Agent settings**: fixed the Everyday Agent read-only toggle.
- **Development codesigning**: hardened the Electron development codesign helper.

## [0.5.48] - 2026-05-28

### Added

- **Release notes for 0.5.48**: see [Release Notes 0.5.48](release-notes-0.5.48.md).
- **Side Chat**: `/side [question]` opens a right-side read-only side conversation for the selected running task, with hidden parent context, live parent-status snapshots for progress questions, and tools denied.
- **Secure MCP Tunnels**: added self-hosted outbound-only private MCP access with a relay, local tunnel client, separate client/caller tokens, policy enforcement, audit logs, Settings UI, and relay smoke coverage.
- **YouTube video intelligence**: added YouTube transcript ingestion, segment storage/search, video Q&A, Browser Workbench YouTube ask UI, and native YouTube tools.
- **Timeline/sidebar paging**: added sidebar summary loading, cursor-based sidebar pagination, task timeline page/detail IPC APIs, timeline payload sanitization, and performance QA scripts.

### Changed

- **Mission Control semantics**: clarified Mission Control docs and UI language around Heartbeat agents, the global runtime queue, and workspace-scoped Mission Board work so enabled background roles are not mistaken for currently running tasks.
- **Scheduler reliability**: cron jobs now persist run leases before task creation, tag scheduled tasks with `scheduledJobId`, detect active scheduled work after restart, and avoid duplicate runs.
- **Routine reconciliation**: routine runs now dedupe duplicate backing-task dispatches, preserve distinct thread follow-ups, and repair stale timeout rows when backing tasks later finish.
- **Completion contract handling**: text-only briefs with file paths no longer require file artifacts, and recovery steps no longer overwrite stronger final deliverables with narrow operational status.

### Fixed

- **Tool policy read-only enforcement**: an explicit empty task allowlist now denies all tools, while an omitted allowlist remains unrestricted.
- **Glob and file-path safeguards**: glob scans skip generated/dependency folders case-insensitively, reject generated search roots, cap scan duration, and file tools expand `~` paths before resolution.
- **macOS sandbox path aliases**: sandbox profiles now include `/var` and `/private/var` aliases for workspace, temp, and allowed paths.
- **Browser/webview URL policy**: Browser Workbench now applies explicit webview URL policy and short-lived allowlisting for local HTML previews.

## [0.5.45] - 2026-05-14

### Added

- **Release notes for 0.5.45**: see [Release Notes 0.5.45](release-notes-0.5.45.md).
- **Claude-for-Legal workflow docs**: documented bundled legal plugin-pack slash commands, editable picker selection, main-view demand/generic legal intake cards, management-command exclusions, safety behavior, and focused validation in the new Claude-for-Legal workflow guide.
- **Finance and legal plugin packs**: added legal practice packs, finance-core packs, fund administration, KYC operations, and expanded equity research, financial analysis, investment banking, private equity, and wealth management packs.
- **Agent Builder and finance templates**: added plan-based managed-agent creation, finance-oriented managed-agent templates, starter prompts, missing-connection reporting, and managed-session panel routing.
- **Channel specialization**: added per-channel/chat/thread specializations with workspace and agent-role overrides, system guidance, tool restrictions, shared-memory opt-in, settings UI, and gateway routing.
- **Mailbox compose and queue upgrades**: added draft attachments, send queue/retry support, Microsoft Graph send paths, mailbox navigation metadata, transient sync backoff, and mailbox client settings.
- **Runtime policy controls**: added admin runtime policy fields for sandbox types, permission modes, shell network egress, network domain evaluation, integration-auth notifications, and task-event telemetry export.
- **Browser Workbench responsive QA docs**: documented visible `browser_emulate` viewport control, desktop/tablet/mobile workbench presets, screenshot expectations, IPC/architecture changes, troubleshooting guidance, and verification steps for responsive browser testing.
- **Multitask command docs**: documented `/multitask [N] <task>` as a bounded collaborative lane fan-out command, including syntax, lane planning, queue behavior, worktree safety, implementation landmarks, and focused validation.
- **Google Workspace Tasks and Slides**: added first-class Google Workspace MCP coverage for Google Tasks task-list/task CRUD, completion, move, delete, clear-completed flows, plus Google Slides create/get, slide creation/deletion, text boxes, replace-all-text, and raw `batchUpdate` for advanced edits.
- **OpenRouter Pareto Code docs**: documented `openrouter/pareto-code`, `openrouter/pareto-code:nitro`, the optional `0..1` Pareto minimum coding score, Nitro behavior, routed-model usage reporting, and the documented `200,000` context fallback in provider/setup docs.
- **Control Plane Pareto configuration**: `llm.configure` now accepts OpenRouter `settings.paretoMinCodingScore` for headless/VPS installs and rejects percent-style values outside `0..1`.
- **Dreaming documentation**: documented Dreaming as the Workflow Intelligence memory-curation phase, including trigger sources, evidence sources, `dreaming_runs` / `dreaming_candidates`, review-first behavior, and its relationship to Memory, Heartbeat, Reflection, and Suggestions.
- **Managed deployment hardening docs**: documented fail-closed Control Plane posture checks, reverse-proxy allowed origins, trusted proxy guidance, and hardened Docker/systemd defaults for headless/VPS deployments.

### Changed

- **Message-box shortcut docs**: clarified that skill-backed slash picker selections insert the command token for user context before launch, and added Claude-for-Legal intake-card implementation landmarks and tests.
- **Google Workspace OAuth and mentions**: expanded the shared Google Workspace OAuth defaults for Tasks, Presentations, Docs, Sheets, and Chat; status checks now report missing scopes so older connections can reconnect. Composer/docs now describe Google Workspace as service-specific options for Gmail, Drive, Calendar, Docs, Sheets, Slides, Tasks, and Chat, with Google Calendar able to merge native and MCP-backed tools.
- **Managed Agents concept docs**: refreshed Managed Agents, Agents Hub, Mission Control, architecture, getting started, docs home, README, and status documentation so the current model is explicit: clicked-agent detail is a single-pane configuration surface, and test/preview/starter prompt actions open normal main-window tasks rather than running in a private sidebar chat.
- **macOS unsigned DMG distribution**: release builds continue to publish unsigned macOS DMG/ZIP artifacts without requiring a personal Developer ID certificate. macOS smoke tests explicitly allow the unsigned fallback, and user-facing docs now explain the **System Settings > Privacy & Security > Open Anyway** flow required by Gatekeeper on first launch.
- **Renderer task-surface performance**: documented the lazy `MainContent` / `RightPanel` boundaries, task-view skeleton, surface-specific CSS ownership, lazy markdown/code rendering, renderer perf startup marks, and `npm run qa:renderer-perf` validation path.

### Fixed

- **Google Workspace destructive safeguards**: documented and enforced explicit confirmation for destructive or broad Tasks/Slides MCP tools, including task-list deletion, task deletion, clear completed, slide deletion, replace-all-text, and raw Slides `batchUpdate`.
- **Task surface restart styling**: kept critical welcome/composer control chrome in startup CSS and heavier task-surface styles in `main-content.css` so the center task view does not restart with unstyled native controls while lazy chunks are still unloaded.
- **Shell sandbox policy behavior**: persistent shell commands keep their session lifecycle when sandboxing is not required, `requireSandboxForShell` controls no-sandbox fallback, and macOS sandbox profiles honor each command's network decision.
- **Mailbox resilience**: transient Gmail sync failures back off cleanly, provider action failures include connection context, draft attachment paths are workspace-scoped, and queued send retry behavior is surfaced.
- **WhatsApp TLS failures**: non-retryable certificate trust failures now pause reconnect attempts and surface an actionable status instead of repeatedly reconnecting.

## [0.5.44] - 2026-05-05

### Added

- **Release notes for 0.5.44**: see [Release Notes 0.5.44](release-notes-0.5.44.md).
- **Browser V2 documentation**: added the canonical Browser V2 architecture guide covering the visible Browser Workbench default, `BrowserSessionManager`, Electron-workbench / Playwright-local / external-CDP backends, accessibility snapshot refs, diagnostics, downloads/uploads, real-browser consent, safety invariants, and verification flow. Refreshed README, Features, Architecture, Development, Getting Started, Troubleshooting, Use Cases, Web Page Artifacts, Showcase, Status, and docs home to reflect Browser V2 as the new browser concept. See [Browser V2 Architecture](browser-v2-architecture.md) and [Browser Workbench](browser-workbench.md).
- **Gateway usage docs**: documented remote command routing, active-task behavior, `/new` and `/new temp` sessions, `/stop` cancellation, skill slash invocation, shared channel delivery, editable WhatsApp progress, scheduled channel output delivery, per-channel feature guides, dedicated per-channel user guide pages, and end-user best practices for using CoWork from messaging channels. See [Channel User Guides](channel-user-guides.md), [Dedicated Channel Guides](channel-guides/), [Gateway User Guide](gateway-user-guide.md), and [Gateway Message Lifecycle](gateway-message-lifecycle.md).
- **Browser Use approval and routing controls**: added tool-prefix permission scopes, browser-domain approval context, Browser Use domain approval prompts, the Browser Use composer mention option, sidebar approval wiring, markdown-link routing into the browser sidebar, and tests covering permission-rule behavior.
- **Expanded gateway runtime**: added shared gateway types, channel delivery services, remote command normalization and registry support, WhatsApp command utilities, temporary workspace routing, voice event routing, tray channel activity, plugin/persona IPC update hooks, and daemon startup wiring for gateway services.
- **Provider coverage**: added DeepSeek and NanoGPT as named provider options, including NanoGPT onboarding/settings support and Anthropic-compatible request handling that avoids CoWork-managed caching where the upstream provider does not support it.
- **Persistent goal slash command**: added a slash-command path for keeping an explicit persistent goal in the active task context.
- **Imagegen frontend web skill**: bundled and registered `imagegen-frontend-web` guidance for higher-quality frontend image direction and generated visual references.

### Changed

- **Browser Workbench experience**: refined Browser Workbench navigation, styling, sidebar approvals, mention text/icons, browser tool prompting, runtime browser tool definitions, storage-secret redaction, and tool-scheduler behavior so live browser work is more visible and controlled.
- **Agent and gateway routing**: tightened gateway/skill command routing, parallel batch execution coverage, temporary workspace handling, ambient monitoring updates, and shared channel-message behavior across Slack, Discord, email, Telegram, WhatsApp, and the channel registry.
- **Release packaging and smoke coverage**: refined the Electron builder runner, mac packaging environment loading, desktop artifact smoke checks, unsigned mac entitlements, release artifact-name verification, and the mac unsigned release smoke path used by CI.
- **Documentation refresh**: updated README, docs home, feature overview, capabilities, architecture, getting started, troubleshooting, web artifact, Linux VPS, self-hosting, status, showcase, development, and message-box guidance to reflect Browser V2, channel guides, gateway behavior, and current release packaging.
- **Branding assets**: refreshed app/logo assets and related docs for the current CoWork OS branding set.

### Fixed

- **Agents Hub Heartbeat agents**: Mission Control Heartbeat-enabled agents now appear in Agents Hub counts and panel state instead of being hidden from the hub summary.
- **Task metadata persistence**: restored persisted `TaskRepository.findAll` fields for assigned agent role, board metadata, and awaiting-user-input reason codes.
- **Provider retry handling**: overloaded provider failures are classified as transient/retryable, enabling existing fallback and retry handling instead of failing immediately.
- **HTTP tool failure details**: `http_request` failures preserve clearer failure reason and status metadata instead of collapsing into a generic unknown-error path.
- **OpenCode Go/Kimi compatibility**: improved OpenAI-compatible tool-call handling for Kimi/OpenCode Go style responses and tightened workspace status labels in the renderer.
- **Anthropic-compatible custom model selection**: fixed overlapping custom-model matching so the intended Anthropic-compatible gateway model is selected.
- **NanoGPT request reliability**: fixed NanoGPT Anthropic-compatible request handling and auth/cache behavior for routes that should bypass CoWork-managed prompt caching.
- **Task archive cleanup**: fixed archive deletion and SQLite cleanup paths so archived tasks and dependent rows are removed without foreign-key leftovers.
- **Workspace switching**: fixed active-chat workspace switching so task context follows the selected workspace correctly.
- **PPTX preview path validation**: tightened workspace path validation for presentation previews.
- **Security hardening**: hardened MCP registry package verification, command/path containment, control-plane auth, and workspace file access.
- **Email channel timeouts**: reset IMAP timeout state after failures so one timeout does not cascade into later mailbox operations.
- **Dev-log diagnostics**: reduced false-positive error classification in development log utilities.

## [0.5.43] - 2026-05-02

### Added

- **Linux server release package**: GitHub Releases can now publish `cowork-os-server-linux-x64-v<version>.tar.gz` plus a `.sha256` checksum for production VPS/systemd deployments. The package includes built daemon assets, full resources, connector runtimes, runtime dependencies, systemd templates, and a Linux smoke test that boots `coworkd-node` and checks `/health`. See [Linux VPS](vps-linux.md).
- **Task-sourced scheduled automations**: task view now has `... > Add automation...`, which opens a Codex-style modal prefilled from the current task and creates a real cron scheduled task through the existing scheduler API. The saved job keeps the source task title, task ID, and `cowork://tasks/<taskId>` deeplink for traceability. See [Task Automations](task-automations.md).
- **Composer `@` mentions for integrations**: added a grouped autocomplete above the message box with Agents, configured Integrations, and Files. Integration mentions render as icon+name chips in prompts and user message bubbles, restore from task/session history, and submit `integrationMentions` as soft runtime guidance. See [Composer Mentions](composer-mentions.md).
- **`@Inbox` main-composer routing**: `@Inbox` / `@inbox ...` now opens Inbox Agent and runs the remaining query through the Ask Inbox module instead of starting a normal task run.
- **Message box slash shortcuts**: added one `/` picker for deterministic app commands and skill-backed workflow shortcuts. App commands include `/schedule`, `/clear`, `/plan`, `/cost`, `/compact`, `/doctor`, and `/undo`; plugin-pack aliases resolve to target skills through the skills runtime. See [Message Box Shortcuts](message-box-shortcuts.md).
- **CoWork Shortcuts pack**: added a bundled shortcuts pack with workflow aliases such as `/strategy`, `/review`, `/memory`, `/batch-rename`, `/smart-deduplication`, `/folder-structure`, `/gmail-summary-drive`, `/calendar-prep-brief`, `/multi-source-report`, `/weekly-newsletter`, `/daily-inbox-zero`, `/monday-planning-brief`, and `/end-of-day-log`.
- **Ask Inbox sidebar chat**: Inbox Agent now has right-sidebar tabs for Agent Rail and Ask Inbox. Ask Inbox shows the user question, live mailbox-agent steps, final answer, and matched email evidence, with a pinned composer for follow-up questions. See [Ask Inbox Architecture](ask-inbox-architecture.md).
- **Hybrid mailbox retrieval for Ask Inbox**: Ask Inbox now plans broad mailbox searches across local FTS, semantic mailbox embeddings, provider-native search, and attachment text, then shortlists and reads evidence before answering.
- **Bundled `react-best-practices` skill**: added React and Next.js implementation guidance for feature work, enhancements, refactors, reviews, data fetching, bundle-size checks, and rendering-performance fixes. See [React Best Practices Skill](skills/react-best-practices.md).
- **Desktop artifact smoke tests**: release packaging now runs shared macOS DMG and Windows installer smoke checks, while the release workflow continues to build and smoke-test the Linux server tarball before publishing artifacts.

### Changed

- **Right sidebar polish**: refined the task right sidebar with keyboard-accessible section headers, cleaner compact spacing, stable row grids, clearer in-progress/checklist states, tighter truncation, a four-row scroll cap for Tools used, and lighter feedback/file/context surfaces.
- **Files panel type icons**: the right-sidebar Files section now shows format-aware Lucide icons beside created/modified/deleted file rows, distinguishing markdown/text, code, JSON, spreadsheets, images, presentations, media, archives, folders, and generic files while preserving the existing action color states.
- **Automation docs and concept model**: README, Features, Core Automation, docs home, and Development now describe task automations as a shortcut into `Scheduled Tasks`, not a new Workflow Intelligence owner or separate routine system.
- **Integration mention resolver**: Google Workspace now appears as Gmail, Google Drive, and Google Calendar in the composer; gateway channels and MCP connectors appear only when locally connected/configured; multi-service MCP connectors can split by service tool groups.
- **Message-box shortcut docs and behavior**: plugin alias precedence now matches picker display, optional-input skill shortcuts insert the slash token for user context, `/clear` preserves workspace context, and `/schedule` keeps deterministic handler precedence from the composer.
- **Bundled-skill docs**: README, Features, Skill Store, development guidance, docs home, and status docs now reflect the `react-best-practices` addition and the built-in skill count increase to 147.
- **Inbox Agent docs**: Inbox Agent, Features, Composer Mentions, troubleshooting, use cases, showcase, and implementation docs now describe Ask Inbox as a sidebar mailbox-agent chat with transient progress events and hybrid evidence retrieval.

### Fixed

- **Rich composer mention editing**: fixed duplicate `@` rendering and the React `removeChild` crash when deleting a raw mention or integration chip.
- **Google Workspace reconnect recovery**: stale Google Workspace refresh tokens are cleared after refresh bad-request failures, and changing Google OAuth client credentials or scopes clears old tokens before reconnect.
- **Azure OpenAI tool-result replay**: normalized long Responses fallback tool-call ids so Azure OpenAI does not reject integration-heavy turns with a `call_id` length error.

## [0.5.42] - 2026-04-30

### Fixed

- **Windows installer architecture**: rebuilt the Windows installer as an x64 app package so standard Windows PCs install `CoWork OS.exe` correctly. The 0.5.41 GitHub release asset was built with an ARM64 Windows payload and GitHub immutable releases prevented replacing that asset in place.

## [0.5.41] - 2026-04-29

### Added

- **Smart PDF attachment reading**: uploaded PDFs now carry compact attachment metadata, a safe excerpt, page/extraction/OCR status, and workspace-relative path guidance. Deeper PDF summaries, Q&A, extraction, comparison, and transformation use `parse_document` on demand instead of inlining the whole PDF; explicit chat PDF turns can auto-promote to read-only analysis for that document read.
- **Release notes for 0.5.41**: see [Release Notes 0.5.41](release-notes-0.5.41.md).
- **Everything Workbench positioning docs**: added the canonical [Everything Workbench](everything-workbench.md) page and refreshed product copy around CoWork OS as a GUI-first local AI super app and everything app for coding, email, web design, research, generated docs, sheets, decks, web pages, PDFs, previews, agents, tasks, channels, devices, and automations.
- **Document artifact workbench**: Word-style document artifact cards now recognize DOCX, DOCM, DOTX, DOTM, DOC, RTF, ODT, OTT, and Pages outputs. DOCX opens directly into an editable sidebar/fullscreen document surface with Google Docs-style controls, save/copy actions, external app actions, functional follow-up composer controls, and automatic preview refresh after follow-up edits. See [Document Artifacts](document-artifacts.md).
- **Spreadsheet artifact format support**: spreadsheet artifact cards now recognize Excel workbooks, CSV/TSV, Numbers, Google Sheets shortcut files, ODS, and XLSB. Editable in-app mode supports workbook and delimited formats; native/app-owned formats keep the same artifact card and external-app/folder actions. See [Spreadsheet Artifacts](spreadsheet-artifacts.md).
- **Presentation artifact workbench**: PPTX outputs now render as compact artifact cards and open by default in a resizable sidebar/fullscreen presentation viewer with thumbnails, navigation, zoom, speaker notes, fast text-first loading, cached rendered slide images, external actions, and functional follow-up composer controls. Legacy PowerPoint formats are recognized with external-app/folder actions. See [Presentation Artifacts and PPTX Preview](pptx-generation-and-preview.md).
- **Web page artifact workbench**: generated `.html` / `.htm` files and built React output entrypoints now render as compact artifact cards and open by default in a resizable sidebar/fullscreen sandboxed iframe preview with browser/folder/copy actions and functional follow-up composer controls. React-style projects without build output show a build-output-needed state instead of auto-starting a dev server. See [Web Page Artifacts](web-page-artifacts.md).
- **Browser Workbench**: interactive browser-use tasks now open a visible right-sidebar/fullscreen browser by default, with a persistent workspace browser profile, functional navigation controls, screenshots, screenshot annotation, follow-up handoff, and visible cursor movement during agent actions. See [Browser Workbench](browser-workbench.md).
- **Structured Memory Observations docs**: documented the new local-first observation metadata sidecar, progressive recall tools, Memory Hub Inspector actions, deterministic rebuild/backfill model, workspace-scoped mutation boundary, soft-delete suppression, inline privacy controls, Supermemory mirroring exclusions, and mock-level test expectations. See [Structured Memory Observations](memory-observations.md).
- **Structured dev logging**: Developer logging now writes redacted human-readable logs and structured JSONL logs for each captured `npm run dev` run, mirrors the latest run to `logs/dev-latest.log` / `logs/dev-latest.jsonl`, and records retained-run metadata in `logs/dev-runs.json`.
- **Format-aware in-app file preview popup**: the file preview modal that opens when a file link is clicked in chat is now format-aware. Each format has its own modal width/height profile (compact for text/code, wider for HTML/PDF/image/video, narrow for audio, presentation-sized for `.pptx`). The header shows a format-specific subtitle (e.g. `PNG · 1920×1080 · 240 KB`, `PDF · 12 pages · 1.4 MB`, `CSV · 412 rows · 24 KB`, `Audio · 3:42 · 5.1 MB`) and a unified action bar with Copy path, Show in Finder, Open externally, and Close on every format. New first-class branches: collapsible JSON tree view for `.json/.jsonl/.geojson` (with raw/tree toggle and parse-error fallback), CSV/TSV table rendering with an RFC-4180 quoted-field parser, an audio player for `.mp3/.wav/.ogg/.m4a/.flac/.aac` with duration metadata, and `highlight.js`-driven syntax highlighting for code and LaTeX. Image previews add a fit/actual-size toggle, dimension readout, and an alpha checkerboard for PNG/SVG/WebP/GIF/ICO. The hardcoded modal background and PDF summary colors were replaced with theme tokens, so light theme renders correctly across all formats.

### Changed

- **PDF attachment safety model**: PDF excerpts are documented and emitted as untrusted document data, scanned/image-heavy PDFs no longer present as native text when no native pages were found, and `read_pdf_visual` remains scoped to visual/layout/page-appearance analysis.
- **Product positioning**: README, docs home, Features, Getting Started, Showcase, Use Cases, GTM, best-fit workflows, artifact docs, architecture, development, troubleshooting, and status docs now frame document, spreadsheet, presentation, web page, PDF, and preview surfaces as one unified artifact workbench inside the broader GUI-first AI super app and everything app positioning. The workbench makes CoWork the default place for everyday generated knowledge work while preserving external-open paths for advanced native workflows.
- **Document output concept**: README, Features, Architecture, Development, Getting Started, Troubleshooting, Project Status, and the docs index now describe Word-style outputs as first-class document artifacts with sidebar/fullscreen editing for DOCX and preview/external handling for other document formats.
- **Spreadsheet output concept**: README, Features, Architecture, Development, Getting Started, Troubleshooting, Project Status, and the docs index now describe Excel outputs as first-class spreadsheet artifacts with sidebar/fullscreen workbench behavior rather than only generic XLSX file previews.
- **Presentation output concept**: README, Features, Architecture, Development, Getting Started, Troubleshooting, Project Status, Use Cases, and the docs index now describe PowerPoint outputs as first-class presentation artifacts with fast text-first preview, cached rendered slides, sidebar/fullscreen review, and deferred refresh after follow-up completion.
- **Web output concept**: README, Features, Architecture, Development, Getting Started, Troubleshooting, Project Status, Use Cases, Live Canvas, and the docs index now describe generated web pages as first-class artifacts with sandboxed sidebar/fullscreen preview, built React output handling, no automatic dev-server startup, and deferred refresh after follow-up completion.
- **Browser-use concept**: README, Features, Architecture, Development, Getting Started, Troubleshooting, Use Cases, Web Page Artifacts, and the docs index now distinguish generated web artifacts from live Browser Workbench sessions, with visible sidebar browser automation as the default for normal-user website testing.
- **Memory docs refresh**: README, Getting Started, Features, Workspace Memory Flow, Supermemory, and the docs index now describe structured archive observations as the inspectable control plane over local memory rather than a replacement for CoWork's authoritative `memories` table.
- **Renderer startup bundle split**: secondary renderer views now lazy-load from the app shell, Mermaid loads only when rendering Mermaid code blocks, and syntax highlighting uses `highlight.js/lib/core` with a bounded language set instead of the package root. The production renderer entry chunk dropped from about `4,842 kB` minified (`1,267 kB` gzip) to about `1,259 kB` minified (`364 kB` gzip); see [Development Guide](development.md#renderer-bundle-size).
- **Dev log retention and ingestion**: Dev log capture now redacts common secrets before writing files, keeps the last 14 days plus at least the newest 20 runs, caps retained run logs at 100 MB by default, supports `COWORK_DEV_LOG_RETENTION_DAYS`, `COWORK_DEV_LOG_MIN_RUNS`, and `COWORK_DEV_LOG_MAX_MB`, and self-improvement diagnostics prefer `dev-latest.jsonl` before falling back to `dev-latest.log`.
- **File preview type detection**: `getFileType` (in `src/electron/ipc/handlers.ts`) and the `FileViewerResult.fileType` union now recognize `audio`, `json`, and `csv` as first-class types instead of routing them through `code`/`text`. JSON moved out of the generic code list, CSV/TSV moved out of the plain-text list, and a new `MAX_AUDIO_SIZE` (200 MB) caps audio previews. Audio reuses the existing video `playbackUrl` data-URL/streaming flow, so no new IPC channel was added.

## [0.5.40] - 2026-04-26

### Added

- **Release notes for 0.5.40**: see [Release Notes 0.5.40](release-notes-0.5.40.md).
- **Workflow Intelligence docs**: added the canonical Workflow Intelligence architecture guide and kept the former Subconscious page as a compatibility redirect.
- **Chronicle (Desktop Research Preview) docs**: added and refreshed Chronicle documentation across the README and docs set, including Memory Hub-first setup, consent/pause controls, dedicated built-in tool category, per-task toggles, observation management, linked `screen_context` memory generation, and updated troubleshooting/security guidance.
- **Routines reset docs and product copy**: documented the new routines-first automation model, including expanded routine definitions, execution targets, outputs, trigger coverage, routine runs, and the role of Scheduled Tasks/Webhooks/Event Triggers as lower-level engines or compiled backends.
- **AgentMail and expanded Inbox Agent workflows**: added AgentMail configuration/realtime support and documented Inbox Agent Classic/Today modes, Mailbox Ask, attachment search, manual reply/reply-all/forward, editable AI drafts, sender cleanup, commitments, and Gmail forwarding automations.
- **Managed Agents Hub improvements**: managed agents now include templates, role/profile conversion, runtime tool catalogs, routines, governance, insights, audit history, Slack health, workpapers, and image-generation profiles.
- **Multi-provider image generation**: image settings now cover OpenAI, OpenAI Codex/OAuth, Azure, OpenRouter, and Gemini providers with default/backup routing, model selection, timeouts, and provider-attempt progress.
- **LaTeX/PDF artifact workflow docs**: documented the new `compile_latex` source-first workflow across README, feature, use-case, architecture, runtime, troubleshooting, development, showcase, status, ideas, changelog, and docs index surfaces.
- **Bundled `kami` skill**: added a new editorial-document workflow for resumes, one-pagers, white papers, letters, portfolios, diagrams, and slide decks, with workspace-local scaffolding, PDF/PPTX render helpers, and related docs.
- **Bundled `taste-skill` frontend workflow**: CoWork OS now ships `taste-skill` as a global bundled skill for high-agency frontend design with stricter anti-slop layout, typography, motion, dependency, and responsive-implementation rules.
- **Rich PPTX artifact previews**: PowerPoint outputs now open in an in-app presentation viewer with slide thumbnails, navigation, zoom, extracted slide text, and speaker notes. Visual slide images are cached when local `soffice` + `pdftoppm` are available and fall back to text-only previews otherwise.

### Changed

- **Workflow Intelligence concept refresh**: updated README, feature, getting-started, Mission Control, Heartbeat, core automation, digital twin, company-ops, troubleshooting, and status docs to describe Memory as source of truth, Heartbeat as scheduler, Reflection as internal evaluation, and Suggestions as the reviewable user-facing output.
- **Bundled-skill docs**: README, features, skill-store, and related status/comparison docs now reflect the bundled `taste-skill` addition and the built-in skill count increase to 140.
- **Computer use runtime and docs**: macOS computer use now documents helper-targeted permissions, normalized tool names, screenshot-relative coordinates, fresh `captureId` validation, single-session sequential execution, Esc abort, and clearer Chronicle-vs-GUI-control boundaries.
- **Artifact and settings surfaces**: task outputs, Files, timeline details, AI model settings, Automations, Memory Hub, Tools, and integration settings were updated for presentation previews, LaTeX/PDF pairs, image providers, routines, Chronicle, and AgentMail.
- **Developer and packaging guidance**: documented focused build commands, Oxfmt/Oxlint/type-check commands, staged skills-check strictness, Kami validation, PPTX preview dependencies, LaTeX troubleshooting, dev-start Electron repair, skill assets, computer-use resources, and refreshed app icons.

### Fixed

- **Mailbox autosync**: autosync is scoped to the singleton IPC service instead of starting from every `MailboxService` instance.
- **Mailbox search and attachments**: upgraded mailboxes now backfill FTS before trusting search results, and attachment-content filters search decrypted extracted text.
- **Suggestion feedback**: welcome suggestions are recorded as acted-on only after prompt submission.
- **Image generation dedupe**: duplicate protection blocks identical repeated image requests without blocking distinct prompts in the same task.
- **Image OAuth and managed routines**: fixed derived Codex API key usage for OAuth image generation and synchronized managed routine lifecycle through the routines service.
- **Runtime reliability**: tightened workflow-intelligence evidence gating, restart/catch-up behavior, hook token scoping, private workspace path exclusions, Azure streaming/tool-call parsing, sidebar/session loading, task replay state, and task pause messaging.

## [0.5.35] - 2026-04-12

### Added

- **Release notes for 0.5.35**: see [Release Notes 0.5.35](release-notes-0.5.35.md).
- **Managed Agents and Managed Sessions**: CoWork now includes versioned managed-agent definitions, durable managed-session runtime plumbing, and Mission Control/control-plane surfaces for operating longer-lived reusable agents.
- **Optional Supermemory integration**: Supermemory can now act as an external memory lane with setup flows, tool exposure, runtime metadata, Memory Hub controls, and prompt-time profile context injection.
- **Task Trace Debugger**: a new debugger surface exposes trace requests, projections, formatting helpers, and renderer tabs for inspecting task execution traces directly in the app.
- **Bundled `novelist` skill and CoWork School guide**: the shipped skill set now includes a novelist workflow, and the docs now include a beginner-oriented `cowork-school` guide.

### Changed

- **Explicit-only turn budgets**: main interactive tasks no longer receive implicit strategy-derived `maxTurns` windows. `maxTurns` and `windowTurnCap` are now explicit-only caps, while uncapped tasks rely on lifetime limits, emergency fuses, and existing recovery safeguards.
- **Runtime telemetry and docs**: turn-budget events, runtime docs, and session/runtime ownership docs now distinguish explicit capped runs from default-unbounded main-task execution more clearly.
- **Renderer task-event playback**: renderer event handling now batches, throttles, and derives UI state more aggressively so larger task histories replay more smoothly.
- **Mission Control, Memory Hub, and provider settings**: the UI now surfaces Supermemory controls, trace-debugger controls, provider-specific failover chains, updated lane actions, and more consistent board-card/task summaries.
- **Daily briefings and context quality**: briefing generation now favors higher-signal context and filters low-signal background automation noise more aggressively.
- **Release and packaging guidance**: docs and packaging scripts now better enforce artifact-name consistency and local release validation.

### Fixed

- **Release smoke installs**: restored the Electron runtime as an installed dependency so `npm run release:smoke` no longer falls back into dependency bootstrap on clean consumer installs.
- **Chat MCP discovery**: fixed MCP tool discovery inside chat sessions.
- **Workspace path recovery**: stale absolute file paths can now be remapped into the active workspace more reliably during file reads.
- **Executor/runtime edge cases**: completion evidence checks, pending skill-parameter handling, iCloud execution routing, and extra JSON Schema keys in tool definitions are handled more safely.
- **Remote/task data cleanup**: remote shadow-task pruning now deletes only rows covered by the fetched remote window.

## [0.5.34] - 2026-04-08

### Added

- **Release notes for 0.5.34**: see [Release Notes 0.5.34](release-notes-0.5.34.md).
- **Core automation profiles**: automation profiles now own the always-on runtime surface, replacing the older heartbeat-centric ownership path.
- **Core automation pipelines**: the runtime now persists traces, failures, failure clusters, eval cases, harness experiments, learnings, memory candidates, regression gates, and memory-distill runs as first-class data.
- **Memory distillation**: core memory distillation now has a dedicated service layer, scoped memory resolution, and supporting repositories.
- **Research vaults (`LLM Wiki`)**: workspace-local research vaults inspired by Andrej Karpathy's LLM Wiki concept now support deterministic source capture, vault search, graph reporting, and filed-back outputs.
- **Programmatic video skill (`manim-video`)**: a bundled skill now plans and scaffolds Manim CE explainers, equation walkthroughs, algorithm visualizations, and animated architecture/data stories.
- **Curated memory and recall**: new curated-memory, quote-recall, and session-recall services expand durable context handling.
- **PDF text and workspace healing**: PDF text extraction and workspace-path healing are now handled by dedicated utility layers.
- **File provenance tracking**: imported and exported files can now carry trust/provenance metadata through a dedicated registry.

### Changed

- **Mission Control and onboarding**: the UI now surfaces automation profiles, distillation controls, core failures, learnings, companion inbox state, and shared onboarding data more clearly.
- **Renderer and completion UX**: task completion, disclosure handling, memory hub settings, permission settings, Slack settings, and onboarding screens were updated to fit the new runtime model.
- **Gateway and messaging routing**: WhatsApp command handling, channel routing, and email/report delivery were updated to match the richer runtime and task-state model.
- **Tooling and skill execution**: explicit skill invocation matching, runtime tool metadata, tool exposure, and tool-policy inference were refined across the executor and loader layers.
- **Provider behavior**: OpenRouter and provider-factory behavior were tightened with better catalog loading, logging, and model-selection handling.
- **Security and approval flows**: approval controls, workspace rule handling, control-plane sanitization, and export-permission context handling were strengthened.
- **Documentation and tests**: release notes, changelog surfaces, architecture docs, feature docs, security docs, and onboarding guidance were refreshed alongside broader test coverage.

### Fixed

- **Legacy task migration**: fixed legacy task-event migration paths so older task data upgrades cleanly into the newer runtime model.
- **Heartbeat compatibility**: preserved compatibility while routing dispatch state through automation profiles and handling deferred heartbeat state more carefully.
- **Completion evidence**: fixed report-task contract inference and completion evidence handling so task finalization is more reliable.
- **OpenRouter noise**: reduced noisy provider catalog loading and made structured logging more predictable.
- **Tool-call sanitization**: tightened tool-call and task-message sanitization so malformed payloads are less likely to leak into runtime state.
- **Workspace boundaries**: edits to workspace ignore files now respect workspace boundaries more strictly.
- **Approval and runtime edge cases**: updated approval handling, tool exposure, and runtime policy decisions so guarded actions fail more predictably.
- **Release artifacts**: release artifact naming and packaging logic were aligned with updater metadata so published assets stay consistent.

## [0.5.23] - 2026-04-05

### Added

- **Release notes for 0.5.23**: see [Release Notes 0.5.23](release-notes-0.5.23.md).
- **Subconscious reflective loop**: CoWork now includes a new reflective automation subsystem with persisted targets, backlog items, hypotheses, critiques, dispatch records, artifact storage, migration support, and a dedicated settings surface under Automations.
- **Provider-aware prompt caching**: stable prompt sections can now be cached across Anthropic, OpenRouter Claude, Azure OpenAI, and OpenAI-family routes, with shared cache metadata persisted in `SessionRuntime`.
- **Adaptive output token policy**: request-kind-aware output budgeting now classifies truncation modes, adjusts output-token limits by provider family, and guides retry or continuation behavior when a response hits output ceilings.
- **Prompt-aware tool descriptions**: built-in tools now carry prompt metadata so the runtime can render concise execution-facing descriptions and compact planning text from one shared definition.
- **Imported capability security**: managed skills and plugin packs now stage through a shared security gate with persisted reports, quarantine handling, retry/remove actions, and explicit file-import approval tracking.
- **Usage Insights projector**: usage metrics now support incremental backfill/projection, richer provider breakdowns, retry metrics, normalized provider names, and new renderer helpers for periods and formatting.

### Changed

- **Execution runtime**: prompt assembly now uses cache-aware session- and turn-scoped sections, shared prompt-section hashing, adaptive output-budget state, prompt-aware tool text, and normalized delegation-role inference.
- **Provider routing and failover**: fallback settings now preserve cached model metadata, respect a configurable retry-to-primary cooldown, keep active failover routes stable, and expose the new behavior in settings and provider docs.
- **Anthropic, OpenAI, Azure, and OpenRouter integrations**: provider implementations now handle scoped system blocks, prompt-cache metadata, richer usage accounting, safer credential handling, and normalized display names more consistently.
- **Import and extension loading**: imported skills and plugin packs now carry persisted security reports through loader, installer, registry, IPC, and renderer surfaces instead of surfacing ad hoc warnings.
- **Automations terminology and docs**: product copy, settings labels, comparisons, and troubleshooting guides now consistently use `Subconscious` or `subconscious loop` in place of the older self-improvement language where appropriate.
- **Usage Insights UI**: the LLM section and charts now use normalized provider names, richer charting, one-day and shared period presets, and extracted formatting helpers.
- **Approval and task-detail UX**: approval dialogs now render safer command previews, and task detail surfaces were refreshed.
- **Gateway, daemon, and worktree plumbing**: workspace bootstrap, channel gateway startup, secure worktree persistence, and health snapshots now carry richer routing and provider state.

### Fixed

- **OpenRouter attribution**: request headers now use a single normalized attribution category set across OpenRouter calls.
- **Fallback routing stability**: retryable provider failures now move through fallback routes more reliably without immediately snapping back to the primary route.
- **LLM settings persistence**: saving provider settings now preserves fallback chains, retry cooldowns, and cached model metadata more reliably.
- **Tool-result reminder payloads**: JSON envelopes remain valid when model reminders are attached to tool results.
- **Approval command previews**: long or multiline commands now render as truncated previews instead of overflowing approval dialogs.
- **Managed import integrity**: imported skills and packs are rechecked and can be quarantined consistently when their stored bundle no longer matches the expected digest or security outcome.
- **Task cleanup bookkeeping**: deleting task rows now clears subconscious task references so reflective automation state does not retain stale task pointers.
- **Empty follow-up end turns**: follow-up loops now retry empty `end_turn` responses instead of silently finalizing with no text, and repeated empty follow-up responses are surfaced as provider errors.

## [0.5.19] - 2026-03-30

### Added

- **App profiles**: isolated `userData` per profile with export/import bundles for migration and multi-environment use (`Settings → Profiles`).
- **Feishu/Lark and WeCom channels**: enterprise messaging adapters, settings UI, and gateway registration with webhook and encrypted event handling.
- **Gateway channel instances**: per-`channelId` adapter routing so multiple Slack workspaces, distinct channel configs, and correct reply routing coexist in one profile.
- **Slack multi-workspace**: add more than one Slack channel entry; each workspace is a separate gateway instance.
- **Telegram group controls**: routing modes and optional allowed group chat IDs.
- **Discord guild allowlist**: ignore traffic from guilds not in the configured list.
- **Signal and email policy alignment**: DM/group policies and exact sender or domain allowlists for email ingress.
- **Exa web search**: new search provider in Settings with ordered fallback integration alongside Tavily, Brave, SerpAPI, Google, and DuckDuckGo.
- **Ordered LLM fallback chain**: configure up to five ordered fallback providers/models for runtime failover.
- **External skill directories**: optional read-only absolute skill folders with precedence `bundled < external < managed < workspace`; Settings UI and secure settings persistence.
- **ACP task persistence**: `acp_tasks` SQLite table and handler persistence for restart-safe ACP task state.
- **ACP remote invoker**: remote HTTP calls with endpoint validation, timeouts, HTTPS preference, loopback-only `http`, private IP rejection, and remote **task cancel**.
- **ACP scoped access**: control-plane scope gates and stricter task/inbox visibility for non-operator clients.
- **RuntimeVisibilityService**: consolidates runtime learning/recall visibility wiring (replaces legacy internal parity helper).
- **Computer use (macOS)**: session manager, permissions/risk helpers, settings and approval UI; see [Computer use (macOS)](computer-use.md).
- **Usage Insights LLM section**: model/provider-oriented usage reporting with shared helpers where applicable.
- **MCP host**: `CoWorkHostProvider` and host server improvements; tests for MCP host behavior.
- **Heartbeat policy repository**: persisted heartbeat policy hooks integrated with pulse/heartbeat services.
- **Connector-backed Event Triggers**: MCP connector notifications and resource updates as trigger inputs with subscription sync (see docs).
- **Per-phase workflow model routing**: workflow pipeline phases with LLM overrides or capability-based auto-selection.
- **Federated ACP orchestration**: persisted remote agents and A2A-style invocation with orchestration targeting `acp_agent_id`.
- **Usage Insights quality metrics**: persona breakdowns, retry metrics, and feedback quality signals.
- **Release notes for 0.5.19**: see [Release Notes 0.5.19](release-notes-0.5.19.md).

### Changed

- **Gateway router and IPC**: refactored for channel-instance maps, pending task metadata, and adapter lifecycle consistency.
- **Video tools**: validate reference media paths before provider calls.
- **Secure settings categories**: `skills` and `acp` categories for new persistence.
- **Documentation**: README, docs home, getting started, features, channels, providers, architecture, ACP, enterprise connectors, security, skill store, showcase, GTM, and related pages updated for 17 channels, profiles, Exa, fallback chains, and ACP hardening.
- **Automated tests**: suite now **4,583+ passing tests** across **331+ test files** (`npm run test`; 68 tests skipped in default run).

### Fixed

- **ACP Vitest stability**: handler tests use an in-memory DB fake to avoid `better-sqlite3` native ABI mismatches in Node test runners.
- **Gateway edge cases**: router/channel fixes (e.g. `channelId` on pending maps, stricter typing and allowlist behavior) and related adapter tests.

### Removed

- **Legacy parity helper**: removed in favor of `RuntimeVisibilityService` and updated tests.

## [0.5.18] - 2026-03-30

### Fixed

- **macOS CI release pipeline**: explicitly install Electron binary after `npm ci` to prevent silent postinstall failures that blocked the macOS release job.
- **Shell session manager test portability**: resolve temp directory symlinks at creation time to avoid `/var` vs `/private/var` mismatches on macOS.
- **Completion hardening**: verified evidence and entropy sweeps wired into execution, step intent alignment scoring, and LLM fallback for oversized workflow steps.

## [0.5.17] - 2026-03-30

### Added

- **Release notes for 0.5.17**: added a detailed summary page covering runtime visibility, Discord supervisor mode, Microsoft email OAuth, mailbox hardening, external skill imports, the related Devices/Inbox UX updates, and the release reliability fixes. See [Release Notes 0.5.17](release-notes-0.5.17.md).
- **Operator runtime visibility**: task completion now surfaces learning progression, unified recall spans tasks/messages/files/workspace notes/memory/knowledge graph, persistent shell sessions preserve task state, and live provider routing/fallback status is visible in task detail and settings.
- **Discord supervisor mode**: Discord channels can now run a strict worker/supervisor protocol with persisted exchanges, escalation workflows, Mission Control feed integration, resolve actions, and workspace `SUPERVISOR.md` guidance.
- **Skill Store and external skills**: the desktop app can now browse curated skills, search ClawHub, and import external skills from Git repositories, ClawHub pages, raw manifests, or raw `SKILL.md` URLs into the managed skills directory.
- **Microsoft email OAuth**: Outlook.com, Hotmail, Live, and MSN personal accounts now support Microsoft OAuth with PKCE, token refresh, connector auth wiring, and Outlook-focused email setup presets.

### Changed

- **Mailbox and email workflows**: mailbox sync, thread actions, and settings now support per-account filtering, no-reply sender handling, Loom recent-message fetches, and OAuth-backed IMAP/SMTP connections with stronger provider validation.
- **Mission Control and operator UI**: Mission Control now supports an all-workspaces view with workspace badges across board/feed/agent/detail surfaces, task detail shows learning and recall context, and temporary workspaces no longer expose unsupported reporting actions.
- **Devices and dispatch surfaces**: Dispatch onboarding now lives inside the Devices panel, the standalone Dispatch panel/sidebar entry were removed, Home Dashboard workspace naming now resolves from visible workspaces, and Inbox Agent filter/pulse controls were compacted.
- **Security hardening**: channel configs are encrypted at rest when available, mailbox bodies/summaries/excerpts are encrypted locally, database/user-data permissions are restricted during setup, mailbox IPC is limited to the main app window, and OAuth secrets are sanitized from renderer-visible channel configs.
- **Documentation and positioning**: README, features, channels, mission control, architecture, project status, and new comparison/reference pages were refreshed to reflect runtime visibility, supervisor mode, and external skill support.
- **Renderer performance**: in the `CoWork-OS/CoWork-OS` repo, sidebar rows now flatten before virtualization, timeline cards use `@chenglou/pretext` estimates with `ResizeObserver` reconciliation, and the main transcript cap stays conservative until the transcript surface is virtualized.

### Fixed

- **Release hardening gate**: deterministic eval runs against fresh CI/release databases can now be explicitly configured to allow an empty regression corpus instead of failing every tag-triggered release before packaging starts.
- **Release validation on macOS**: shell command unit tests no longer pull the full Electron daemon/runtime graph into Vitest, approval mocks are reset between cases, tool-group risk metadata now matches the security invariants, and the shell-session integration test has a CI-safe timeout budget.
- **Unsupported Outlook manual setup**: manual password-based IMAP/SMTP setup is now rejected for Outlook.com-family consumer accounts, steering users to Microsoft OAuth instead of failing later in the transport stack.
- **Outlook MIME handling**: Outlook-style multipart emails are parsed more reliably without leaking MIME boundary artifacts into visible message bodies.
- **Supervisor and mailbox edge cases**: supervisor configs now validate required routing fields up front, escalated exchanges can be resolved from the activity feed, and mailbox cleanup/no-reply handling is less likely to generate bad follow-up actions.

## [0.5.14] - 2026-03-29

### Added

- **Release notes for 0.5.14**: detailed summary page covering inbox identity, Mission Control handoff, mailbox automation, Google Workspace helpers, and the related UI and branding refresh. See [Release Notes 0.5.14](release-notes-0.5.14.md).
- **Inbox identity and handoff**: Inbox Agent now links contact identities across email and messaging, can reply through the active channel, and can hand threads off to Mission Control.
- **Mailbox automation**: rules, reminder cadences, and patrol schedules are now modeled as first-class inbox automation flows.

### Changed

- **Workspace surfaces**: inbox, settings, and Mission Control views now reflect the new cross-channel inbox workflow.
- **Documentation counts**: docs home and feature references were synchronized to the current product counts.

## [0.5.11] - 2026-03-20

### Added

- **Release notes for 0.5.11**: added a detailed summary page covering mission control, QA, native health, connectors, and runtime routing changes included in this release. See [Release Notes 0.5.11](release-notes-0.5.11.md).
- **aurl skill**: Optional skill for [aurl](https://github.com/ShawnPana/aurl) — register OpenAPI/GraphQL APIs by name, explore endpoints, make validated requests. Opt-in: skill appears only when `aurl` is installed. See [aurl skill docs](skills/aurl.md).
- **14 new MCP connectors** (44 total): Tavily (web search), tldraw (diagrams), Amplitude (analytics), Clerk (auth), Mem (notes), Grafana (monitoring), Mailtrap (email), Socket (dependency security), Metabase (analytics), Shadcn UI (components), GrowthBook (feature flags), Drafts (macOS notes), Fantastical (macOS calendar), Tomba (email finder/verifier). All npm-installable from Settings > Connectors.

### Changed

- **Mission Control and health surfaces**: new Mission Control tabs, a dedicated Health panel, Dispatch panel, and connector profile view now extend the primary operator surface.
- **Runtime and agent routing**: chat-mode and context-mode detection, proactive suggestions, managed output paths, tool-policy changes, and executor/provider refreshes tightened task routing.
- **Operator intelligence**: autonomy/awareness services, heartbeat orchestration, briefing updates, strategic planner changes, mode-suggestion detection, automated-task detection, connector profiles, and health primitives were refreshed.
- **Renderer refresh**: sidebar, settings, home dashboard, notification, and personality surfaces were broadly updated for the new release layout.
- **Shared release assets**: bundled skills, document generators, and type/provider formatting updates were added to support the expanded runtime.

## [0.5.1] - 2026-03-18

### Added

- **Chrome DevTools attach mode**: `browser_attach` tool for connecting to existing Chrome via CDP. See [Browser Automation](features.md#chrome-devtools-attach-mode).
- **Batched browser actions**: `browser_act_batch` for sequential click, fill, type, press, wait, scroll with optional delays.
- **Browser profile presets**: `user`, `chrome-relay`, `workspace` presets. Use `browser_attach` for existing signed-in sessions.
- **Docker timezone**: `COWORK_TZ` env var for IANA timezone in Docker and systemd. Invalid values fall back to UTC.
- **Gateway exec approval fallback**: Per-agent policy and allowlist honored for channel-originated `run_command`; trusted commands auto-approved when approval UI unavailable.
- **Managed devices docs refresh**: documented the Devices tab, saved remote devices, remote task launching, per-device summaries, and remote file selection workflows.
- **Automation control center docs refresh**: documented the consolidated `Automations` settings group and the relationship between Task Queue, Scheduled Tasks, Webhooks, Event Triggers, Daily Briefing, and the reflective automation surface available at the time.
- **Zero-human-company docs refresh**: documented the `Settings > Companies` workflow, persisted company-linked digital twins, and company-aware handoff between Companies, Digital Twins, and Mission Control.
- **HuggingFace Local AI provider**: added `hf-agents` + `llama.cpp` local-model support with installation checks, model selection, and local server lifecycle management from Settings.
- **Research channels**: Telegram and WhatsApp chats can now be designated as link-research channels that automatically turn posted URLs into a structured findings report.
- **Tool catalog versioning**: tool discovery now emits a stable SHA-1 catalog hash that covers native tools and MCP state, with immediate snapshot rebuilds after MCP status or `tools_changed` updates.

### Changed

- **Dashboard chat UI**: Batched tool events (400ms flush) to avoid UI freeze; flush on subscription cleanup.
- **README and feature documentation**: updated product-facing docs to reflect managed devices, automation navigation, bounded reflective automation for git-backed workflows, remote session inspection, and the current companies workflow.
- **Self-improvement documentation**: added detailed architecture and troubleshooting coverage for staged autonomous campaigns, startup ordering, worktree requirements, candidate parking/cooldowns, notification flow, and `logs/dev-latest.log` verification steps.
- **IPC contract documentation**: clarified that `kit:openFile`, `kit:resetAdaptiveStyle`, and `kit:submitMessageFeedback` live in the shared `IPC_CHANNELS` registry used by preload, renderer, and Electron handlers.
- **Connector surface consolidation**: the shipped MCP allowlist is now Salesforce, Jira, HubSpot, Zendesk, ServiceNow, Linear, Asana, Okta, Resend, Discord, and Google Workspace. Google services are consolidated under `google-workspace`; DocuSign, Outreach, and Slack were removed from the shipped Tier-1 connector surface.
- **Native-first GitHub and Notion routing**: GitHub and Notion workflows now prefer CoWork's direct API paths and fall back to MCP only when needed.
- **Collaborative task UI**: sidebar/task views now use inline agent headers, Lucide role icons, markdown normalization for collaborative output, and explicit sub-task back-navigation.
- **Notifications**: task notifications now use cleaner titles, humanized statuses, and direct view actions.

### Fixed

- **Browser profile=user errors**: Clearer messages when Chrome not installed or profile locked.
- **Invalid COWORK_TZ**: Validation with UTC fallback.
- **Event batch loss**: Flush pending events on subscription cleanup.
- **Autonomous improvement startup race**: `ImprovementLoopService` now starts after `MemoryService` initialization, skips non-worktree-capable workspaces when isolated git execution is required, and suppresses misleading legacy `ERR_UNHANDLED_ERROR` log noise from unhandled `"error"` alias emission during startup failures.
- **Improvement loop candidate persistence**: fixed the `improvement_candidates` repository insert mismatch that could fail startup with `SqliteError: 27 values for 28 columns` and prevent `ImprovementLoopService` initialization.
- **Workspace Kit / behavior-adaptation IPC constants**: restored the shared `IPC_CHANNELS` entries for `KIT_OPEN_FILE`, `KIT_RESET_ADAPTIVE_STYLE`, and `KIT_SUBMIT_MESSAGE_FEEDBACK` so preload, renderer, and handler code stay aligned.
- **Executor tool cache invalidation**: executor-side tool snapshots are now invalidated consistently when the shared catalog version changes.
- **Sidebar task navigation polish**: sessions header layout, filter affordance, and sub-task navigation behavior were tightened for collaborative runs.

## [0.4.13] - 2026-03-05

### Added

- **Universal workflow slash skills**: `/simplify` and `/batch` now work across desktop and gateway channels, including inline chaining (`then run /simplify`) and shared parsing/normalization.
- **Zero-config web search fallback**: DuckDuckGo now acts as a built-in last-resort search provider, so `web_search` works even without paid API keys.
- **Structured input requests**: plan-mode tasks can use `request_user_input` to pause for persisted multiple-choice decisions, with submission from the desktop UI or Control Plane dashboard.
- **Tier-1 integration orchestration**: new `integration_setup` flow supports `list`, `inspect`, and `configure` for Resend, Slack, the Google family, Jira, Linear, and HubSpot with `expected_plan_hash` stale-plan protection.
- **Approval-gated skill expansion**: new `skill_proposal` lifecycle lets agents draft, list, approve, and reject workspace-local skill proposals instead of mutating skills directly.
- **Workspace bootstrap lifecycle**: `.cowork/BOOTSTRAP.md`, `.cowork/VIBES.md`, `.cowork/LORE.md`, and `.cowork/workspace-state.json` now track onboarding/bootstrap state and heartbeat-ready context.
- **Workspace agent policy**: optional `agent-policy.toml` can require tool families, filter tools, tune loop thresholds, and attach pre-tool / stop-attempt hooks per workspace.
- **New bundled skills**: added Polymarket, Humanizer, YouTube video intelligence, Stock analysis, Calendly scheduling, Moltbook, and Marketing Strategist skills.
- **Developer logging capture**: `npm run dev` can mirror timestamped output to `logs/dev-latest.log`, with `npm run dev:log` forcing capture regardless of the Settings toggle.

### Changed

- **Adaptive executor defaults**: execution-oriented tasks now default to adaptive turn-window recovery, follow-up safety stops, and bounded context-overflow retries instead of treating window exhaustion as an immediate hard failure.
- **Path reliability policies**: the executor and file tools can normalize `/workspace/...` aliases and rewrite drifted relative paths back under a pinned task root, with `strict_fail` policies available when hard enforcement is desired.
- **Timeline rendering**: parallel read-only tool bursts are projected into grouped lane cards, task completion is inferred more reliably from timeline payloads, and input-request / recovery events now map cleanly across shared status and timeline models.
- **Completion and insights UX**: usage insights now surface token/runtime/top-tool metrics and reliability outcomes, while renderer timelines and output surfaces continue the filename-first, output-ready workflow.
- **Pi provider compatibility**: OpenAI ChatGPT OAuth and Pi-backed model discovery now load `@mariozechner/pi-ai` 0.56.1 through lazy ESM loaders so Electron/CommonJS bundles keep working.
- **Remote and headless operations**: the Control Plane dashboard now handles pending structured input requests in addition to tasks, approvals, workspaces, and channels.

### Fixed

- **Shell protocol violations**: `run_command` now rejects direct or wrapped `apply_patch` invocations and tells the agent to use the dedicated patch tool.
- **Task-root rewrites**: pinned-root recovery no longer skips rewrites just because an unpinned root-level path already exists, preventing drifted writes from mutating the wrong files.
- **Legacy read-only resumes**: tasks resumed without `executionModeSource` now keep user-selected non-`execute` modes instead of being auto-promoted to mutation-capable execution.
- **Electron-optional OAuth imports**: connector and Google Workspace OAuth helpers now resolve `shell.openExternal` lazily so plain Node test/release environments can import them without a packaged Electron runtime.
- **Task execution heuristics**: write-intent detection, duplicate-mutation bypass, follow-up tool locking, and browser-session verification heuristics were tightened to reduce false stalls and false completions.
- **Canvas URL validation**: canvas browsing now rejects non-HTTP(S) schemes explicitly.
- **Documentation alignment**: README, architecture, remote-access, development, and getting-started docs now reflect structured input, recovery policies, and Control Plane input-request handling.

## [0.4.12] - 2026-02-28

### Added

- **Agentic Work Unit (AWU) metric**: Usage Insights now tracks agent efficiency via AWU — successfully completed tasks measured against tokens and cost consumed. Shows AWU count, tokens/AWU, cost/AWU, AWUs per dollar, and period-over-period trend comparison.
- **All Workspaces aggregation**: Usage Insights defaults to "All Workspaces" view, aggregating metrics across every workspace. Individual workspace filtering remains available via dropdown.
- **Completion output summary payload**: `task_completed` events now support an optional `outputSummary` contract with normalized output metadata (`created`, `modifiedFallback`, `primaryOutputPath`, `outputCount`, `folders`). This keeps completion UX accurate even when renderer event history is capped.
- **Completion output UX actions**: completion toasts now show output-aware copy (including filename/count) and include direct actions for `Open file`, `Show in Finder`, and `View in Files`.
- **Shared renderer completion UX utilities**: added reusable helpers for completion toast construction, output badge behavior, panel auto-open decisions, and output/event visibility rules.
- **Artifact visibility parity across bridges**: `artifact_created` is now included in collaborative child-file merging and in the control-plane task event bridge allowlist, so artifact-only tasks are visible consistently in all surfaces.

### Changed

- **Usage Insights UI redesign**: Replaced single-column layout with compact hero stats row (completed, success rate with color-coded progress bar, failed, avg time) and two-column grid for detailed sections (Cost & AWU side-by-side, Activity Day & Hour side-by-side, Skills & Packs side-by-side).
- **Output detection rule**: completion output detection now prefers newly created outputs (`file_created`, `artifact_created`) and only falls back to modified outputs when no created outputs exist.
- **Right panel file-output emphasis**: Files section now highlights primary output, shows an output count badge, and adds a separate location context line while keeping filename-only rows.
- **Completion timeline details**: `task_completed` now renders an explicit "Output ready" details card (with actions) when outputs exist; `artifact_created` is treated as important and expandable in summary/technical timelines.
- **Status-map coherence for artifact events**: `artifact_created` now maps to `executing` in shared task event status mapping for consistent in-progress state display.

### Fixed

- **Database startup migration ordering**: moved task evaluation/index-related index creation from bootstrap table creation to post-migration execution so databases created pre-`risk_level` and `eval_*` columns no longer fail on startup (`no such column: risk_level`).
- **Hidden extensionless outputs in files list**: output files without a dot in the filename are no longer filtered out from the right-panel files section.

## [0.3.90] - 2026-02-23

### Added

- **Git Worktree Isolation**: Tasks can run in isolated git worktrees with automatic branch creation (`cowork/<task-slug>`), auto-commit, merge back to base branch, conflict detection, and worktree cleanup after completion.
- **Collaborative Mode**: Auto-create ephemeral multi-agent teams for a task. Multiple agents work in parallel, sharing their analysis and reasoning in real-time via the Collaborative Thoughts Panel, with a leader agent synthesizing the final result.
- **Multi-LLM Mode**: Send the same task to multiple LLM providers/models simultaneously. A judge agent synthesizes the best result from all participants. Configure participants and judge via the Multi-LLM Selection Panel.
- **Agent Comparison Mode**: Run the same task across different agents or models side by side using the ComparisonService. View results in a dedicated comparison UI with diff viewer.
- **Task Pinning**: Pin/unpin tasks in the sidebar for quick access. Pinned tasks always appear at the top regardless of sort order. Toggle via context menu or keyboard shortcut.
- **Wrap-Up Task**: Gracefully wrap up running tasks instead of hard-cancelling. The agent finishes its current thought and produces a summary before stopping. Available for both individual tasks and team runs.
- **Git Tools**: New agent tools for git operations — `git_commit`, `git_diff`, and `git_branch` — with worktree-aware execution for isolated task environments.
- **Capability Matcher**: Auto-select the best agents for a task based on capability matching against agent role skills and the task requirements.
- **Collaborative Thoughts Panel**: Real-time UI component showing agent thinking, analysis, and synthesis during collaborative and multi-LLM mode runs. Includes phase indicators and streaming thought bubbles.
- **Scroll-to-bottom button**: Floating button in task view for quick navigation to the latest events.
- **VPS uninstall documentation**: Added uninstall/removal instructions for VPS deployments covering both partial (keep data) and full (irreversible) paths for Docker and systemd setups.
- **New skill packs**: Crypto Trading, Crypto Execution, Trading Foundation, and Email Marketing Bible skill definitions with scripts and tests.
- **XLSX file support**: Excel spreadsheets (.xlsx/.xls) can now be read and extracted as tab-separated text in the file viewer, with formula result, rich text, and date support.
- **Attachment chips in chat bubbles**: user message bubbles render compact file-attachment chips instead of raw file-path listings.
- **Varied failure loop detection**: executor detects when a tool fails 5+ times with different inputs and nudges the agent to switch strategy.

### Changed

- **Executor modular refactoring**: TaskExecutor split into dedicated utility modules — completion logic, canvas rendering, prompt heuristics, tool execution, loop management, LLM turn handling, assistant output processing, and workspace preflight checks. New ExecutorEventEmitter and LifecycleMutex for cleaner concurrency control.
- **Task event bridge contract**: Inline event type allowlist extracted from control-plane handlers into a shared `task-event-bridge-contract` module, making it reusable and testable.
- **Task event status map**: Inline status mapping extracted to a shared `task-event-status-map` module used by both renderer and control plane.
- **Agent team orchestrator**: Extended with collaborative mode phases, thought capture, wrap-up support, multi-LLM synthesis, and run phase tracking.
- **Database schema**: Added `is_pinned` column to tasks, `agent_team_thoughts` table, `phase`/`collaborative_mode`/`multi_llm_mode` columns to agent_team_runs, worktree and comparison_session tables.
- **Document creation defaults**: Markdown (.md) is now the preferred output format; `create_document` (DOCX/PDF) only triggers on explicit user request.
- **Hooks auto-token**: enabled hooks server auto-generates a missing authentication token instead of silently disabling.
- **Reduced startup log noise**: zero-count messages for plugins, canvas sessions, and legacy settings are suppressed; MCP stderr demoted to debug.
- **Slack Socket Mode timeouts**: relaxed ping/pong timeouts (15s/60s) to reduce reconnection churn on unstable networks.

### Fixed

- **Stuck 'executing' status**: tasks can no longer remain in `executing` state after follow-ups — safety nets ensure completed or restored status.
- **User identity leakage**: personality prompt now explicitly instructs the LLM to ignore names from file paths, filenames, and OS metadata when a preferred name is stored.
- **WhatsApp connection flap detection**: rapid disconnect/reconnect cycles are detected and throttled with enforced backoff.
- **Artifact false positives**: attachment filenames (e.g. "26targets.xlsx") no longer falsely trigger document-creation mode; read-only steps skip artifact output requirement.
- **Collapsible user bubble toggle**: shows both "Show more" and "Show less" (previously button disappeared after expanding).
- **Daemon shutdown task persistence**: active tasks are marked cancelled in DB before executor cancellation to prevent orphaned-task detection on restart.

## [0.3.86] - 2026-02-14

### Added

- **ACP and Canvas control-plane endpoints**: introduced ACP task-delegation handlers and new canvas APIs (`canvas.list/get/snapshot/content/push/eval/checkpoint.*`) with corresponding protocol constants and IPC wiring.
- **Canvas checkpoint tooling**: added `canvas_checkpoint`, `canvas_restore`, and `canvas_checkpoints` tools, plus in-memory checkpoint history and restore flows in `CanvasManager`.
- **Renderer i18n support**: added language resources and UI selection for English, Japanese, and Simplified Chinese, with persisted language preference.
- **Talk Mode UX**: introduced continuous voice talk-mode hook and UI controls for conversational voice interaction in main task view.

### Changed

- **Agent execution flow hardening**: executor now emits long-running tool heartbeats, tracks recovered failures more precisely, and preflights shell-permission requirements when command execution is required.
- **Shell approvals and safety**: `run_command` now supports single-approval bundle mode for safe command sequences and normalizes signatures more robustly for duplicate detection.
- **Gateway routing extensibility**: router now supports channel-level `defaultAgentRoleId`, `defaultWorkspaceId`, and `allowedAgentRoleIds`, plus new `set_agent` router-rule action.
- **Skill registry backend**: default registry now points to GitHub static catalog mode with client-side cached search and static skill fetch/install paths.
- **Plugin discovery behavior**: plugin registry initializes at startup and supports incremental discovery of newly-added plugins without full re-init.

### Fixed

- **Sensitive shell output leakage**: command output now redacts seed phrases and private-key material before logging/model context.
- **Isolated macOS install keychain prompt safety**: added `COWORK_DISABLE_OS_KEYCHAIN=1` path to bypass OS keychain integration in disposable test environments.
- **Task activity signaling in UI**: task “working” indicators now consider tool calls/results and tool-execution progress heartbeats, reducing false idle states.
- **Install reliability carry-forward**: retains prior setup retry behavior and low-memory setup defaults while validating clean first-install flow.

## [0.3.85] - 2026-02-14

### Fixed

- **Hoisted Electron detection in setup**: `npm run setup` now treats `../electron` as valid in npm-hoisted installs, so first-time setup no longer triggers unnecessary full dependency bootstrap.
- **Native setup install scope**: missing `better-sqlite3` recovery and rebuild now run from the actual install root (not inside `node_modules/cowork-os`), reducing first-run reify pressure that caused frequent macOS `SIGKILL`.
- **Release publish gating**: npm/GitHub package publish jobs now depend on the release validation job, and smoke tests fail if setup unexpectedly falls back to dependency bootstrap.
- **Install docs hardening**: README now includes a direct native retry-wrapper fallback when `npm run --prefix node_modules/cowork-os setup` is terminated by `zsh: killed`, and recommends local bin launch over `npx` for first run.

## [0.3.84] - 2026-02-14

### Fixed

- **Release smoke-test module resolution**: installability validation now runs Electron with `cwd` set to the installed `cowork-os` package directory so `require('better-sqlite3')` resolves correctly after setup.
- **Release continuity**: keeps the 0.3.82 npm SIGKILL regression fix while restoring end-to-end GitHub release packaging path after CI validation.

## [0.3.83] - 2026-02-14

### Fixed

- **Release workflow syntax fix**: corrected the installability smoke-test shell step so the release pipeline no longer exits with `syntax error: unexpected end of file` before desktop packaging.
- **Release continuity**: preserves the 0.3.82 npm SIGKILL fix while restoring full GitHub release asset publishing (DMG/ZIP).

## [0.3.82] - 2026-02-14

### Fixed

- **SIGKILL regression fix for npm installs**: `setup_native` no longer uses `npm install --ignore-scripts=false` when recovering missing `better-sqlite3`, preventing `electron-winstaller` lifecycle scripts from being executed during first-time setup.
- **Recovery install hardening**: missing runtime dependency repair now uses `--omit=dev` and `--package-lock=false` to avoid reifying packaging/dev dependency trees in user runtime installs.

## [0.3.81] - 2026-02-14

### Fixed

- **README install path hardening**: `npm run setup` now skips a full dependency reinstall when the Electron dependency is already present, so fresh `/tmp` installs avoid avoidable reinstall-driven SIGKILL pressure.
- **Native setup reliability**: restores the 0.3.71-style flow with retryable native setup and keeps `better-sqlite3` installation script-safe, then rebuilds it explicitly against Electron ABI.

## [0.3.80] - 2026-02-14

### Fixed

- **macOS install reliability hardening**: setup now skips optional dependency reinstall during `npm run setup`, avoids propagating child SIGKILL events from native setup back to the shell, and documents a first-install flow that avoids macOS-terminating paths.
- **Release validation hardening**: CI now resolves release metadata before install validation and validates installability from either published npm tarball (if already published) or local `npm pack` fallback, preventing release regressions for first-release tags.

## [0.3.79] - 2026-02-14

### Fixed

- **macOS install reliability carry-forward**: retained the 0.3.71 SIGKILL workaround for first-time users by documenting and reinforcing the `npm install --ignore-scripts` + `npm run --prefix node_modules/cowork-os setup` flow.
- **Release workflow hardening**: ensured the macOS release job always creates or reopens the GitHub release as a draft before packaging so `electron-builder` can attach DMG/zip assets without immutable-release failures.
- **Version alignment**: published metadata now identifies this release as `0.3.79` with the same installability and packaging reliability changes.

## [0.3.78] - 2026-02-14

### Fixed

- **Release build hardening**: restored the missing `src/electron/agent/executor-helpers.ts` source file so builds can resolve `executor.ts` imports after packaging from a fresh clone.
- **TypeScript strictness fixes**: fixed implicit `any` errors in `executor.ts` that could break release builds on CI.
- **TLS fingerprint callback typing fix**: aligned `remote-client.ts` callback signature/type usage with current `ws` client typings to satisfy strict build checks.

## [0.3.77] - 2026-02-14

### Fixed

- **Setup script safety**: `npm run setup` in a fresh install now runs dependency reinstall with `--ignore-scripts` so optional postinstall hooks like `electron-winstaller` cannot SIGKILL the process during first-run recovery on macOS.
- **Install reliability carry-forward**: this patch keeps the documented `/tmp` first-install sequence intact while ensuring setup stays stable across npm install layouts.
- **Version alignment**: published metadata is now aligned on `0.3.77` so the installability fix is included in both npm and GitHub release tracks.

## [0.3.76] - 2026-02-14

### Fixed

- **Installability restoration**: pinned `electron` to `40.2.1` so first-time installs from `npm` pull the known-good Electron patch and avoid `SIGKILL` during `node_modules/electron/install.js` on affected macOS environments.
- **README alignment**: clarified the first-time CLI install path to reflect the exact commands users should run from a fresh temporary folder.

## [0.3.75] - 2026-02-14

### Fixed

- **Installability fix from 0.3.71**: restored Electron lockfile behavior by keeping `electron` at `40.2.1` during publish-time installs, matching the working `0.3.71` state and avoiding default `SIGKILL` during `node_modules/electron/install.js` on affected installs.

## [0.3.74] - 2026-02-14

### Fixed

- **Release pipeline reliability**: updated the GitHub release publish step to find and publish the tag created by `electron-builder` instead of assuming the trigger ref matches exactly.
- **Release docs/notes alignment**: updated release notes and README "What’s new" section for `0.3.74` to reflect install and CI reliability fixes.
- **Release artifact consistency**: ensured workflow publishes desktop artifacts and release notes from the same release tag path used by electron packaging.

## [0.3.73] - 2026-02-14

### Fixed

- **Release pipeline fix**: included daemon TypeScript sources in shared ESLint targets so `npm run lint` runs instead of failing with parse errors before build/publish steps.
- **Workspace/task validation fix**: enforced `PersonalityId` validation for task agent configs to prevent runtime/inference mismatches during task creation.
- **CLI and release install tests alignment**: updated control-plane and skill validation tests to match current runtime behaviors and skill metadata output.
- **Workspace preflight reliability**: stabilized ambiguous temp-task auto-switch behavior when project-signals are present and tests now validate that behavior.

## [0.3.72] - 2026-02-14

### Added

- **Session workspace isolation and cleanup**: temp tasks now get session-scoped workspace IDs, dedicated temp directories, and automatic pruning by age + usage caps.
- **Autonomous task mode** in execution flow and control-plane/web-UI paths, with optional bypass of interactive approval prompts where explicitly enabled.
- **Companion-mode handling for short conversational prompts** to return concise check-in responses without running task pipeline when appropriate.
- **Search execution ordering** now prefers Brave when available and can safely fallback through configured providers automatically.
- **PDF parsing compatibility wrapper** with runtime-safe handling for both legacy and v2 parser module shapes.

### Changed

- **Task completion validation tightened** with final-response contracts (required direct answers, artifact checks, verification evidence).
- **Stricter tool failure handling** for hard/unavailable/disallowed outcomes to prevent false completion without real progress.
- **Temporary workspace handling** now uses explicit session-aware IDs and filters temp workspaces from user-visible lists consistently.
- **Search and file tools** now enforce more bounded scanning behavior and clearer fallback behavior under high-load conditions.

### Fixed

- **Watch/skip recommendation tasks** now block artifact tools and require direct recommendation output.
- **Intermittent approval/partial-task updates** reduced by normalizing auto-approved events in UI and task-stream handling.
- **Temp workspace lifecycle reliability** improved through scheduled pruning and safer restore/create paths.

## [0.3.69] - 2026-02-11

### Fixed

- `npm install -g cowork-os` could fail on macOS with `fsevents` (`binding.gyp not found`) due an npm 11 rebuild edge case triggered by `playwright`.
- Switched runtime browser dependency to `playwright-core` via npm alias (`playwright` package name preserved in code) to avoid the failing `fsevents` install path.
- Added launcher self-heal: on first run, `cowork-os` now verifies direct runtime dependencies and repairs missing packages with a script-free npm install pass before boot.
- Moved `@types/jszip` to `devDependencies` and excluded `@types/*` from runtime dependency checks to avoid unnecessary first-run repair installs.
- Moved `@electron/rebuild` to runtime dependencies so native fallback rebuild works in npm-installed environments.
- Fixed native setup fallback to locate `@electron/rebuild` via package exports (instead of resolving blocked subpaths), so fallback rebuild actually runs when needed.
- `cowork-os` first run now uses the shell retry wrapper for native setup, reducing one-shot startup failures when macOS kills a setup attempt under memory pressure.

## [0.3.68] - 2026-02-11

### Fixed

- `cowork-os` CLI startup could still fail with `better-sqlite3` ABI mismatch on first launch.
- Launcher now validates `better-sqlite3` by opening an in-memory database (not just requiring the module) and runs native setup when needed.
- Native setup script now resolves hoisted dependencies correctly (Electron and `better-sqlite3`) so it works in npm-installed layouts.

## [0.3.67] - 2026-02-11

### Added

- Added npm CLI command support: `cowork-os`, `coworkctl`, `coworkd`, and `coworkd-node`.

### Fixed

- Fixed launcher script to resolve the Electron binary correctly (`require('electron')` instead of `require.resolve`).
- Included `dist/` in published npm files so the `cowork-os` command can start without requiring a local build step.
- Moved `electron` to runtime dependencies so CLI launch works after normal npm install.

## [0.3.66] - 2026-02-11

### Fixed

- `npm ci` could hang indefinitely in CI due an `overrides.undici` resolution loop on npm 11.
- Removed the `undici` override so release and publish jobs can complete.

## [0.3.65] - 2026-02-11

### Fixed

- npm publishing no longer waits for the macOS packaging job in `release.yml`.
- This prevents npm release delays when GitHub macOS runners are stalled while still allowing desktop packaging to run independently.

## [0.3.64] - 2026-02-11

### Fixed

- Release workflow could stall for a long time at `Install dependencies` when git-based dependencies attempted SSH transport on GitHub runners.
- CI now forces GitHub git dependencies to HTTPS before `npm ci` in all release/publish jobs.
- Added explicit workflow timeouts and `npm ci --no-audit --no-fund` to reduce long-running hangs during release.

## [0.3.63] - 2026-02-11

### Fixed

- npm installs could still fail with `SIGKILL` in transitive `protobufjs` postinstall hooks under macOS memory pressure.
- Bundled `@mariozechner/pi-ai` and `@whiskeysockets/baileys` in the published npm tarball so their transitive install scripts are not executed on end-user `npm install`.
- Restricted published package contents via `files` in `package.json` to remove large non-runtime artifacts and reduce install-time memory pressure.

## [0.3.62] - 2026-02-11

### Fixed

- npm installs could still fail when the package `postinstall` script itself was SIGKILL'd by macOS memory pressure.
- Removed `postinstall` from the published npm package so `npm install cowork-os@latest` no longer depends on any CoWork lifecycle hook.

## [0.3.61] - 2026-02-11

### Fixed

- npm installs could fail with `sh: electron-rebuild: command not found` because `postinstall` depended on a tool not available in all install contexts.
- `postinstall` now uses a best-effort native setup driver and never fails the overall npm install.
- `better-sqlite3` is now an optional dependency so transient native build failures no longer abort `npm install`; `npm run setup` now ensures it is installed before rebuild.

## [0.3.60] - 2026-02-11

### Fixed

- npm installs could fail on macOS with `Killed: 9` during dependency lifecycle scripts due to floating dependency upgrades.
- Pinned `@whiskeysockets/baileys` to `6.7.16` and `better-sqlite3` to `12.6.2` to avoid pulling newer variants that increased install-time instability.

## [0.3.59] - 2026-02-10

### Fixed

- Increased default native setup outer retry attempts on macOS so `npm run setup` is more resilient to repeated transient `Killed: 9` SIGKILLs on the first run after install.

## [0.3.58] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9` if the native setup retry wrapper itself was SIGKILL’d immediately after install; setup now performs outer retries (with backoff) around native setup so a transient SIGKILL doesn’t require manual re-runs.

## [0.3.57] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9` if the nested `npm run setup:native` process was SIGKILL’d; setup now runs the native setup retry wrapper directly (no nested npm process) and propagates SIGKILL as exit code 137 so retries reliably trigger.

## [0.3.56] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9` if macOS SIGKILL’d Node before in-process retries could run; native setup now uses a POSIX shell retry wrapper with exponential backoff so users don’t need to re-run commands manually.

## [0.3.55] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9` before the retry driver could start; setup now retries native setup at the shell level (multiple attempts) so users don’t need to re-run commands manually.

## [0.3.54] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9` on the first run under memory pressure; native setup now runs via a retrying driver and `setup` disables npm audit/fund to reduce peak memory usage.

## [0.3.53] - 2026-02-10

### Fixed

- macOS `npm run setup` could still fail with `Killed: 9`; native setup now prefers an Electron-targeted `better-sqlite3` rebuild via `npm rebuild` (often uses prebuilds) and only falls back to `electron-rebuild` when necessary.

## [0.3.52] - 2026-02-10

### Fixed

- macOS `npm run setup` could fail with `Killed: 9` during native module rebuild; native setup now defaults to low parallelism for reliability.

## [0.3.29] - 2025-02-08

### Added

- **Vision Tool** - Analyze workspace images (screenshots, photos, diagrams) via `analyze_image`
  - Supports OpenAI, Anthropic, and Google Gemini vision providers
  - Workspace-safe file resolution with MIME type detection
  - Handles images up to 20 MB
- **Email IMAP Tool** - Direct IMAP mailbox access via `email_imap_unread`
  - Check unread emails without requiring Google Workspace integration
  - Uses existing Email channel IMAP/SMTP configuration
- **Chat Commands** - New slash commands available across all gateway channels
  - `/schedule <prompt>` - Schedule recurring agent tasks with results delivered back to the chat
  - `/digest [lookback]` - Generate on-demand digest of recent chat messages
  - `/followups [lookback]` - Extract follow-ups and commitments from recent chat messages
  - `/brief [today|tomorrow|week]` - Generate brief summaries (DM only)
  - `/brief schedule|list|unschedule` - Manage recurring brief schedules
- **Inbound Attachment Persistence** - Channel messages with attachments are saved to workspace
  - Files persisted under `.cowork/inbox/attachments/<date>/<channel>/<chat>/<message>/`
  - Attachment extraction added to Discord, Slack, Teams, Telegram, Google Chat, and iMessage adapters
  - Saved paths appended to task prompts so agents can inspect files (and images via `analyze_image`)
- **Cron Template Variables** - Dynamic variables in scheduled task prompts
  - Date variables: `{{today}}`, `{{tomorrow}}`, `{{week_end}}`, `{{now}}`
  - Chat context variables: `{{chat_messages}}`, `{{chat_since}}`, `{{chat_until}}`, `{{chat_message_count}}`, `{{chat_truncated}}`
  - Conditional delivery: `deliverOnlyIfResult` skips posting when the task produces no output
- **Chat Transcript Formatter** - New `formatChatTranscriptForPrompt()` utility for injecting chat history into agent prompts
- **Tool Restrictions Tests** - New test suite for agent tool restriction enforcement
- **Image Generation (Multi-Provider)** - Generate images via `generate_image` tool with provider auto-selection
  - Supports **Gemini** (gemini-image-fast, gemini-image-pro), **OpenAI** (gpt-image-1, gpt-image-1.5, DALL-E 3/2), and **Azure OpenAI** (deployment-based)
  - Model alias resolution (e.g. "gpt-1.5" → gpt-image-1.5, "dalle-3" → dall-e-3)
  - Provider auto-selection picks the best configured provider when not specified
  - Azure deployment detection for image-capable deployments
  - 180-second tool timeout for remote image generation
- **Visual Annotation Tools** - Agentic generate → annotate → refine → repeat workflow
  - `visual_open_annotator` - Open Live Canvas with an image for visual annotation
  - `visual_update_annotator` - Update the annotator with a new iteration image
  - Structured feedback via canvas interactions (visual_feedback, visual_regenerate, visual_approve)
- **Agentic Image Loop Skill** - New built-in skill for iterative image refinement
  - Generate an image, open the Visual Annotator, collect user markup, refine prompt, regenerate
  - Loops until user approves the result
- **Inline Image Preview** - Generated images display directly in the task event timeline
  - Auto-expands for `file_created`/`file_modified` events with image files
  - Click to open in the full image viewer
- **Local Embeddings for Memory** - Lightweight local vector embeddings without external API calls
  - Token-based hashing for 256-dimensional vectors
  - `MemoryEmbeddingRepository` for persisting embeddings in `memory_embeddings` table
- **Global Imported Memory Search** - Cross-workspace search for ChatGPT imported memories
  - `searchImportedGlobal` enables sessions in any workspace to retrieve imported history
  - FTS with relaxed fallback and LIKE-based backup query

### Changed

- **Task Export** - Moved from `telemetry/` to `reports/` to better reflect purpose (structured task summaries, not telemetry)
- **Skill Metadata** - Added `requires.bins` and `invocation.disableModelInvocation` to gog and himalaya skills
- **Local Websearch Skill** - Updated branding (moltbot → cowork) and paths to `Application Support/cowork-os`
- **Agent Executor** - Improved email fallback logic: prefers `email_imap_unread` when Google Workspace tools are unavailable
- **Agent Executor** - Fixed missing `tool_result` entries on pause/cancel to keep API message history valid
- **Channel Tools** - Added channel status and warning metadata to `channel_list_chats` and `channel_history` results
- **Cron Delivery** - When a task has a non-empty result, delivery messages now include the result text directly instead of a generic status line
- **Email Client TLS** - Load macOS system keychain CAs for IMAP/SMTP connections (fixes corporate proxy/antivirus TLS inspection)
- **Email Client IMAP** - Improved response buffering and greeting handling reliability
- **Image Generation** - Replaced single-provider "nano-banana" model system with multi-provider architecture; removed deprecated model aliases from pricing
- **Gemini Provider** - Removed `banana` filter from model discovery exclusion list
- **Verification Steps** - Verification steps are now internal; agent responds with "OK" on success instead of verbose summaries
- **Task Timeline UI** - Verification step events (step_started, step_completed, verification_started/passed) are filtered from the timeline
- **Plan Display** - Verification steps hidden from displayed plan step lists (still shown on failure)

### Added (UI)

- **step_failed Event** - New event type rendered with error styling in task timeline, right panel, and task timeline views

### Fixed

- **Gateway Message Logging** - Outgoing message persistence is now best-effort (never fails delivery)
- **Security Docs** - Corrected `userData` paths, documented platform-specific locations
- **Architecture Docs** - Added vision tool, chat commands, attachment handling, and cron template variable documentation

## [0.3.25] - 2025-02-05

### Added

- **Google Workspace Integration** - Unified access to Gmail, Google Calendar, and Google Drive
  - **Shared OAuth Authentication**: Single sign-in for all Google services
  - **Gmail Tools**: `gmail_action` for sending emails, reading messages, creating drafts, searching
  - **Calendar Tools**: `calendar_action` for native event management, with `google-workspace.calendar_*` MCP tools available for Calendar list/read/availability/event CRUD when the Google Workspace MCP connector is configured
  - **Drive Tools**: Enhanced `google_drive_action` with improved error handling
  - **Settings UI**: Google Workspace is accessible as a card in **Settings** > **Integrations**
- **Gateway Channel Enhancements** - Improved channel implementations
  - **Gateway Cleanup**: Proper cleanup on disconnect for all channels
  - **Matrix Direct Rooms**: Support for direct message rooms in Matrix
  - **Slack Group Handling**: Proper `is_group` detection for Slack channels
  - **WhatsApp Config**: Enhanced configuration options for WhatsApp
  - **Security Pending State**: Better handling of pending security approvals
- **Agent Transient Error Retry** - Automatic retry for transient failures
  - **Daemon Retry**: Transient errors in daemon scheduling trigger automatic retry with exponential backoff
  - **Executor Retry**: Step processing failures are retried before failing the task
  - **Graceful Degradation**: Non-critical errors don't abort entire task execution
- **Document Tool Parameter Inference** - Smart parameter handling for document creation
  - **Filename Inference**: Automatically infer filename from path or name parameters
  - **Format Detection**: Detect document format (docx/pdf) from file extension
  - **Content Fallback**: Use assistant output as content when not explicitly provided
  - **Validation Errors**: Return helpful error messages for missing required fields
- **Channel User Repository** - Track user-channel mappings in database
- **Encrypted Settings Storage (SecureSettingsRepository)** - settings now store encrypted values/categories inside the local SQLite database
  - **OS Keychain Integration**: Settings encrypted using native OS keychain (macOS Keychain, Windows DPAPI, Linux libsecret)
  - **Fallback Encryption**: App-level AES-256 encryption when OS keychain unavailable
  - **Stable Machine ID**: Persistent machine identifier survives hostname changes and system updates
  - **Data Integrity**: SHA-256 checksums detect corruption or tampering
  - **Backup & Recovery**: Create encrypted backups of all settings, restore with optional overwrite
  - **Health Checks**: `loadWithStatus()` and `checkHealth()` APIs for debugging encryption issues
  - **Settings Categories**: voice, llm, search, appearance, personality, guardrails, hooks, mcp, controlplane, channels, builtintools, tailscale, claude-auth, queue, tray
  - **Safe Migration**: Legacy JSON settings automatically migrated with backups preserved on failure
- **Mobile Companions** - Connect iOS/Android devices as mobile nodes for device-specific actions
  - **Node Architecture**: Mobile devices connect as "nodes" via WebSocket with role-based authentication
  - **Device Capabilities**: Camera capture, location access, screen recording, SMS (Android only)
  - **Standard Commands**:
    - `camera.snap` - Take a photo with front/back camera
    - `camera.clip` - Record video clip
    - `location.get` - Get current GPS location (coarse or precise)
    - `screen.record` - Record device screen
    - `sms.send` - Send SMS message (Android only)
  - **AI Agent Tools**: 6 new tools for agent interaction with mobile devices
    - `node_list` - List connected mobile companions
    - `node_describe` - Get detailed info about a specific node
    - `node_camera_snap` - Take a photo using a mobile node's camera
    - `node_location` - Get current location from a mobile node
    - `node_screen_record` - Record screen on a mobile node
    - `node_sms_send` - Send SMS via an Android node
  - **Settings UI**: New "Mobile Companions" tab in Settings
    - View connected devices with status and capabilities
    - Test commands directly from the UI
    - Connection instructions and troubleshooting
  - **Foreground Detection**: Commands like camera/screen require the app to be in foreground
  - **Permission Tracking**: Monitor granted permissions per capability
  - **Event Broadcasting**: Operators receive real-time node connect/disconnect events
- **Live Canvas Interactive Mode** - Full browser-like interaction directly in the preview
  - **Interactive mode** (default): Embedded webview for clicking, scrolling, and interacting with canvas content
  - **Snapshot mode**: Static screenshot with auto-refresh for monitoring
  - Toggle between modes with **I** key or pointer button
  - Resizable preview by dragging the bottom edge
  - Export options: Download HTML, open in browser, show in Finder
  - Snapshot history panel to browse previous states
  - Console viewer for canvas logs
- **Scheduled Tasks (Cron Jobs)** - Automate recurring tasks with cron expressions
  - Schedule tasks using standard cron syntax (minute, hour, day, month, weekday)
  - Visual schedule builder for users unfamiliar with cron syntax
  - Workspace binding - each scheduled task runs in a specific workspace
  - Channel delivery - optionally send task results to Telegram, Discord, Slack, WhatsApp, or iMessage
  - Run history - view execution history with status, duration, and error details
  - Enable/disable jobs without deleting them
  - Manual trigger to run any scheduled task on-demand
  - Configurable concurrent run limits (default: 3)
  - Desktop notifications when scheduled tasks complete or fail
- **In-App Notification Center** - Centralized notification management
  - Bell icon in the top-right corner with unread badge count
  - Dropdown notification panel accessible from the title bar
  - Click-to-navigate - click any notification to jump to the related task
  - Mark as read - individual or bulk "mark all as read" actions
  - Delete notifications - remove individual or clear all
  - Real-time updates - new notifications appear instantly without refresh
  - macOS native desktop notifications for scheduled task completions
  - Notification types: task_completed, task_failed, scheduled_task, info, warning, error
  - Persistent storage - notifications survive app restarts
- **WhatsApp Bot Integration** - Run tasks via WhatsApp with the Baileys library
  - QR code pairing for WhatsApp Web connection
  - Self-Chat Mode for users using their personal WhatsApp number
    - Bot only responds in "Message Yourself" chat when enabled
    - Configurable response prefix (e.g., "🤖") to distinguish bot messages
  - Standard security modes: Pairing, Allowlist, Open
  - Full command support: `/start`, `/help`, `/workspaces`, `/workspace`, `/newtask`, `/status`, `/cancel`, `/pair`
  - Markdown to WhatsApp formatting conversion (`**bold**` → `*bold*`, headers, strikethrough, links)
  - Automatic cleanup of expired pairing codes
  - Logout and re-pairing support
- **AppleScript Execution** - New `run_applescript` system tool for macOS automation
  - Execute AppleScript code to control applications and automate system tasks
  - Control apps like Safari, Finder, Mail, and more
  - Manage windows, click UI elements, send keystrokes
  - Get/set system preferences and interact with files
  - 30-second timeout with 1MB output buffer
  - macOS only (graceful error on other platforms)
- **Configurable Guardrails** - User-configurable safety limits in Settings > Guardrails
  - **Token Budget**: Limit total tokens per task (default: 100,000, range: 1K-10M)
  - **Cost Budget**: Limit estimated cost per task (default: $1.00, disabled by default)
  - **Iteration Limit**: Limit LLM calls per task to prevent infinite loops (default: 50)
  - **Dangerous Command Blocking**: Block shell commands matching dangerous patterns (enabled by default)
    - Built-in patterns: `sudo`, `rm -rf /`, `mkfs`, `dd if=`, fork bombs, `curl|bash`, etc.
    - Support for custom regex patterns
  - **File Size Limit**: Limit file write size (default: 50MB)
  - **Domain Allowlist**: Restrict browser automation to approved domains (disabled by default)
- Model pricing table for cost estimation (Anthropic, Bedrock, Gemini, OpenRouter models)
- New IPC handlers and preload APIs for guardrail settings

### Changed

- Task executor now tracks token usage, cost, and iterations across LLM calls
- Shell commands are blocked by guardrails before reaching approval dialog
- File writes check size limits before writing
- Browser navigation checks domain allowlist when enabled

## [0.1.7] - 2025-01-26

### Added

- **Shell Command Execution** - AI can now execute shell commands with user approval
  - `run_command` tool for running terminal commands (npm, git, brew, etc.)
  - Each command requires explicit user approval before execution
  - Configurable timeout (default 60s, max 5 minutes)
  - Output truncation for large command outputs (100KB max)
  - New `shell` permission in workspace settings (disabled by default)
- `/shell` command for Discord/Telegram to enable/disable shell execution
  - `/shell` - Show current status
  - `/shell on` - Enable shell commands for workspace
  - `/shell off` - Disable shell commands
- **Safety & Data Loss Warning** in README
  - Prominent warning section at top of documentation
  - Guidelines for safe usage (separate environment, non-critical folders, backups)
  - Clear disclaimer of maintainer responsibility

### Changed

- Workspace permissions now include `shell: boolean` field
- Updated help text in Discord/Telegram bots to include shell command info
- Permission model documentation updated in README

## [0.1.6] - 2025-01-25

### Added

- **Discord Bot Integration** - Full Discord support with slash commands and DMs
  - `/start` - Start the bot and get help
  - `/help` - Show available commands
  - `/workspaces` - List available workspaces
  - `/workspace` - Select or show current workspace
  - `/addworkspace` - Add a new workspace by path
  - `/newtask` - Start a fresh task/conversation
  - `/provider` - Change or show current LLM provider
  - `/models` - List available AI models
  - `/model` - Change or show current model
  - `/status` - Check bot status
  - `/cancel` - Cancel current task
  - `/task` - Run a task directly
- Direct message support for conversational interactions
- Mention-based task creation in server channels
- Automatic message chunking for Discord's 2000 character limit
- Guild-specific or global slash command registration

### Changed

- Channel gateway now supports both Telegram and Discord adapters
- Added `discord.js` dependency for Discord API integration

## [0.1.5] - 2025-01-25

### Added

- **Browser Automation** - Full browser control using Playwright
  - `browser_navigate` - Navigate to any URL
  - `browser_screenshot` - Capture page or full-page screenshots
  - `browser_get_content` - Extract text, links, and forms from pages
  - `browser_click` - Click on elements using CSS selectors
  - `browser_fill` - Fill form fields
  - `browser_type` - Type text character by character (for autocomplete)
  - `browser_press` - Press keyboard keys (Enter, Tab, etc.)
  - `browser_wait` - Wait for elements to appear
  - `browser_scroll` - Scroll pages up/down/top/bottom
  - `browser_select` - Select dropdown options
  - `browser_get_text` - Get element text content
  - `browser_evaluate` - Execute JavaScript in browser context
  - `browser_back/forward` - Navigate browser history
  - `browser_reload` - Reload current page
  - `browser_save_pdf` - Save pages as PDF
  - `browser_close` - Close the browser
- Automatic browser cleanup when tasks complete or fail
- Headless Chrome browser (Chromium) via Playwright

### Changed

- Tool registry now includes 17 browser automation tools
- Executor now handles resource cleanup in finally block

## [0.1.4] - 2025-01-25

### Added

- **Real Office Format Support** - Documents now create actual Office files instead of text placeholders
  - Excel (.xlsx) files with `exceljs` - multiple sheets, auto-fit columns, header formatting, filters, frozen rows
  - Word (.docx) files with `docx` - headings, paragraphs, lists, tables, code blocks with proper styling
  - PDF files with `pdfkit` - professional document generation with custom fonts and margins
  - PowerPoint (.pptx) files with `pptxgenjs` - multiple slide layouts (title, content, two-column, image), speaker notes, themes
- Spreadsheet read capability for existing Excel files
- Fallback to CSV/Markdown when those extensions are explicitly requested

### Changed

- SpreadsheetBuilder now creates real Excel workbooks with formatting
- DocumentBuilder supports Word, PDF, and Markdown output formats
- PresentationBuilder creates professional PowerPoint presentations with layouts

## [0.1.3] - 2025-01-25

### Added

- CLI/ASCII terminal-style UI throughout the application
- Model selection dropdown (Opus 4.5, Sonnet 4.5, Haiku 4.5)
- AWS Bedrock support as alternative to Anthropic API
- Telegram bot integration with full command support
- Web search integration (Tavily, Brave, SerpAPI, Google)
- Ollama support for local LLM inference

### Changed

- Updated branding to CoWork OS
- Improved workspace selector with terminal aesthetic

## [0.1.0] - 2025-01-24

### Added

#### Core Features

- Task-based workflow with multi-step execution
- Plan-execute-observe loop for agent orchestration
- Real-time task timeline with live activity feed
- Workspace management with folder selection

#### Agent Capabilities

- File operation tools (read, write, list, rename, delete)
- Built-in skills:
  - Spreadsheet creation (Excel format)
  - Document creation (Word/PDF)
  - Presentation creation (PowerPoint)
  - Folder organization

#### Security & Permissions

- Sandboxed file operations within selected workspace
- Permission system for destructive operations
- Approval dialogs for file deletion and bulk operations
- Path traversal protection

#### LLM Integration

- Anthropic Claude API support
- AWS Bedrock support
- Multiple model selection (Opus, Sonnet, Haiku)
- Settings UI for API configuration

#### User Interface

- Electron desktop application for macOS
- React-based UI with dark theme
- CLI/ASCII terminal aesthetic
- Task list with status indicators
- System monitor panel (progress, files, context)

#### Data Management

- SQLite local database
- Task and event persistence
- Workspace history
- Artifact tracking

### Technical

- Electron 40 with React 19
- TypeScript throughout
- Vite for fast development
- electron-builder for packaging

## [0.0.1] - 2025-01-20

### Added

- Initial project setup
- Basic Electron app shell
- Database schema design
- IPC communication layer

---

## Version History Summary

| Version | Date       | Highlights                                                                                                                                                                                                        |
| ------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.5.60  | 2026-10-07 | Memory folder with dreaming and sync, Bots page and responsibilities, icon rail sidebar, sandboxed web previews, database worker threads, new channels and models, security hardening                             |
| 0.5.54  | 2026-09-20 | Registry publication recovery, exact package/checksum validation, corrected GitHub Packages access behavior, portable recovery CI, and refreshed public adoption reporting                                        |
| 0.5.53  | 2026-09-20 | Profile-first approvals, MLX/Atomic Chat/Jev execution, durable WorkSessions, bot collaboration, Box Brain, CoWork Pulse, security hardening, and release tooling                                                 |
| 0.5.52  | 2026-08-27 | OpenRouter image generation, OpenCode Zen/Go, SearXNG/Web Search Plus, Atlas Cloud, Electron 44, macOS 13 minimum, and reliability hardening                                                                      |
| 0.5.51  | 2026-08-17 | Opt-in Numbat agent security, bounded document analysis, long-session timeline stability, native System Voice TTS, WSL framing, persistent UI density, and browser/runtime recovery                               |
| 0.5.50  | 2026-07-20 | GPT-5.6 subscription controls, Mixture of Agents, browser annotations, inline mail review, video analysis, governed memory writes, safer visible automation, session retention, and new connector/skill workflows |
| 0.5.49  | 2026-06-08 | CoWork CLI, Browser Use Cloud, Codex Security workflows, automation outcomes, Usage Insights heatmaps, composer link chips, public adoption stats, and security hardening                                         |
| 0.5.48  | 2026-05-28 | Side Chat, Secure MCP Tunnels, YouTube video intelligence, timeline/sidebar paging, scheduler/routine reliability, and runtime safety fixes                                                                       |
| 0.5.47  | 2026-05-21 | Long-session reliability, off-main-thread memory recall, renderer stability, location approval safety, Maps MCP workflows, and private-memory filtering                                                           |
| 0.5.45  | 2026-05-14 | Agent Builder, finance/legal packs, channel specialization, Google Workspace Tasks/Slides, mailbox queue upgrades, runtime policy controls, Dreaming, and multitask lanes                                         |
| 0.3.90  | 2026-02-23 | Git worktree isolation, collaborative mode, multi-LLM mode, agent comparison, task pinning, wrap-up, git tools, executor refactoring                                                                              |
| 0.3.84  | 2026-02-14 | Fixes CI installability check module resolution so release validation passes and desktop packaging can continue                                                                                                   |
| 0.3.83  | 2026-02-14 | Fixes release workflow shell parsing so installability validation and desktop asset publishing complete successfully                                                                                              |
| 0.3.82  | 2026-02-14 | Removes script-enabled recovery installs that triggered electron-winstaller SIGKILL and hardens runtime repair install flags                                                                                      |
| 0.3.81  | 2026-02-14 | Restored reliable /tmp install flow with retry-safe native setup and CI validation for both registry and npm-pack install paths                                                                                   |
| 0.3.80  | 2026-02-14 | Fixed macOS first-install runtime setup reliability and hardened release validation so new tags can still run installation checks                                                                                 |
| 0.3.79  | 2026-02-14 | Retained the 0.3.71 SIGKILL workaround and hardened draft release preparation so desktop assets upload reliably                                                                                                   |
| 0.3.78  | 2026-02-14 | Fixes missing release-time `executor-helpers` source and remaining strict-mode TypeScript blockers                                                                                                                |
| 0.3.77  | 2026-02-14 | Skips lifecycle scripts during setup reinstall and prevents setup-time SIGKILL in user-first installs                                                                                                             |
| 0.3.76  | 2026-02-14 | Pinned Electron to 40.2.1 for first-run installability and aligned README CLI flow                                                                                                                                |
| 0.3.75  | 2026-02-14 | Restored 0.3.71-compatible Electron lockfile for installability and release confidence                                                                                                                            |
| 0.3.73  | 2026-02-14 | Release automation hardening and task/workspace validation fixes                                                                                                                                                  |
| 0.3.72  | 2026-02-14 | Session-based temp workspaces, autonomous execution mode, safer completion validation                                                                                                                             |
| 0.3.29  | 2025-02-08 | Multi-provider image generation, visual annotation, local embeddings, verification UX                                                                                                                             |
| 0.3.25  | 2025-02-05 | Google Workspace integration, gateway enhancements, agent retry logic                                                                                                                                             |
| 0.1.6   | 2025-01-25 | Discord bot integration with slash commands                                                                                                                                                                       |
| 0.1.5   | 2025-01-25 | Browser automation with Playwright                                                                                                                                                                                |
| 0.1.4   | 2025-01-25 | Real Office format support (Excel, Word, PDF, PowerPoint)                                                                                                                                                         |
| 0.1.3   | 2025-01-25 | Telegram bot, web search, Ollama support                                                                                                                                                                          |
| 0.1.0   | 2025-01-24 | First public release with core features                                                                                                                                                                           |
| 0.0.1   | 2025-01-20 | Initial development setup                                                                                                                                                                                         |

[Unreleased]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.71...HEAD
[0.5.71]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.70...v0.5.71
[0.5.70]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.66...v0.5.70
[0.5.66]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.65...v0.5.66
[0.5.65]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.64...v0.5.65
[0.5.64]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.63...v0.5.64
[0.5.63]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.62...v0.5.63
[0.5.62]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.61...v0.5.62
[0.5.61]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.60...v0.5.61
[0.5.60]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.54...v0.5.60
[0.5.54]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.53...v0.5.54
[0.5.53]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.52...v0.5.53
[0.5.52]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.51...v0.5.52
[0.5.51]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.50...v0.5.51
[0.5.50]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.49...v0.5.50
[0.5.49]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.48...v0.5.49
[0.5.48]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.47...v0.5.48
[0.5.47]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.45...v0.5.47
[0.5.45]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.44...v0.5.45
[0.5.44]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.43...v0.5.44
[0.5.43]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.42...v0.5.43
[0.5.42]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.41...v0.5.42
[0.5.41]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.40...v0.5.41
[0.5.40]: https://github.com/CoWork-OS/CoWork-OS/compare/v0.5.35...v0.5.40
[0.5.35]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.35
[0.5.34]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.34
[0.5.23]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.23
[0.5.19]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.19
[0.5.18]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.18
[0.5.17]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.17
[0.5.16]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.16
[0.5.15]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.15
[0.5.14]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.14
[0.5.13]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.13
[0.5.11]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.11
[0.5.1]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.1
[0.5.0]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.5.0
[0.4.13]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.13
[0.4.12]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.12
[0.4.11]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.11
[0.4.10]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.10
[0.4.9]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.9
[0.4.8]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.8
[0.4.7]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.7
[0.4.6]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.6
[0.4.1]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.4.1
[0.3.90]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.90
[0.3.84]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.84
[0.3.83]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.83
[0.3.82]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.82
[0.3.81]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.81
[0.3.80]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.80
[0.3.79]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.79
[0.3.78]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.78
[0.3.77]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.77
[0.3.76]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.76
[0.3.75]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.75
[0.3.73]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.73
[0.3.72]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.72
[0.3.71]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.71
[0.3.29]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.29
[0.3.25]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.3.25
[0.1.6]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.1.6
[0.1.5]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.1.5
[0.1.4]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.1.4
[0.1.3]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.1.3
[0.1.0]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.1.0
[0.0.1]: https://github.com/CoWork-OS/CoWork-OS/releases/tag/v0.0.1
