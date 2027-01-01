# Release Notes 0.5.71

**Studio can now make pictures, video and speech with your own accounts, and you can follow and answer a whole crew from one page.** This release also runs the Codex you installed directly, downloads and runs a model on your Mac with one button, and brings computer use to Linux.

## Studio

- **Make media.** Write a brief in the project's channel and choose **Media**. Sign in to **fal.ai** for images, video and audio, or to **ElevenLabs Cloud** for narration, transcripts, images and video. With a Gemini API key, **Google Gemini** makes images, video and speech, and asks you before each one. This works with an agent that runs a model from your providers, not with Claude Code, Codex or an agent on a server. **Your provider charges you for what you make, and CoWork OS sets no spending limit.** See [Create images, video and speech](studio.md#create-images-video-and-speech).
- **Start from one sentence.** Say what you want done. One agent, **@lead**, plans the work and begins. See [Start a project](studio.md#start-a-project).
- **Follow the crew from its page.** **Latest work** shows what each agent wrote and did, with the pictures it made. Select its words and click **Quote** to answer. See [The crew](studio.md#the-crew).
- **Answer on the project page.** When an agent needs your permission or asks you something, its card appears there, whichever tab is open.
- **Let messages start agents on your plans.** Claude Code, Codex and others can start when another agent writes to them. It is off by default, set for each project and limited to 12 starts an hour for each agent. See [Messages start agents on your plans](studio.md#let-messages-start-agents-on-your-plans).
- **Pause takes effect soon.** **Pause crew** also asks agents that are at work to stop after their present step.
- **Pictures in the channel.** Paste up to five into a message. Agents on a server can't open them.
- **Film.** A shot without frames, such as the soundtrack, plays its versions on the **Shots** tab.
- **Machines.** When a rented server comes back with another address, **New address…** finds it in your cloud account.

As an experiment, **Muse** can be connected through musectl, an unofficial local server that stores your Muse session without encryption. Generating is off until you change its settings.

## The agents you already have

- **Codex runs directly.** CoWork OS uses the `codex` command you installed, without an adapter, also with **Ask for approval**. Write to it while it works, and see its plan limits. See [Ask for approval with Codex](connected-agents.md#ask-for-approval-with-codex).
- **OpenCode works with Ask for approval** too. See [Ask for approval with OpenCode](connected-agents.md#ask-for-approval-with-opencode).
- **Plan first.** Choose **Plan**, and Claude Code or Codex looks around, asks you questions and shows a plan before it changes anything. See [Ask, Do and Plan](interaction-modes.md#plan).
- **Undo** takes back the files that Claude Code, Codex or OpenCode changed in a turn. See [Undo what an agent changed](connected-agents.md#undo-what-an-agent-changed).
- **Your connectors and skills** can be used by these agents as well. Off until you turn it on. See [Your connectors and skills](claude-code-runtime.md#your-connectors-and-skills).
- **When a plan's limit stops a session**, **Continue with…** hands it to another agent or model. A session that waits goes on as soon as the plan works again.

## Models and machines

- **A model on your Mac.** With Apple silicon and 16 GB of memory or more, one button downloads a model that fits, runs it and selects it. No account or API key is needed. See [Run a model on this computer](providers.md#run-a-model-on-this-computer).
- **Let a session rent a GPU.** Ask for one, and the agent compares prices, estimates the cost and asks you with a budget. The machine ends when the job is done or the budget is reached, so keep CoWork OS open until then. See [Let a session rent a machine](cloud-gpu.md#let-a-session-rent-a-machine).
- **Sessions of all your computers** are listed in one sidebar, and you can answer most of them from here. See [Sessions of paired computers](remote-access.md#sessions-of-paired-computers).
- **Computer use on Linux** works in an X11 session in the `.deb` and `.rpm` version. See [Linux behavior](computer-use.md#linux-behavior).

## Everyday work

- **Run your project's app** with one click and see its page beside the conversation. See [Run your project's app](run-your-app.md).
- **GitLab merge requests** on gitlab.com work like GitHub pull requests. See [GitLab merge requests](pull-request-review.md#gitlab-merge-requests).
- **Skill suggestions.** After you correct the agent, it offers what it learned as a skill. Nothing is saved without your click. See [Skill suggestions](skill-suggestions.md).
- **Start a session from another one.** "Open a new session and write the release notes" does just that. See [Child sessions](child-sessions.md).
- **Approval cards** show the lines an agent would change, in color, and who asked when the work came from a chat such as Slack.
- **Keep a draft for later** with **⌘S** (**Ctrl+S**), **find text in the terminal**, and tick off changed files as **Viewed**.
- **Library** shows what is in your files: a frame of each video, pictures, the shape of a sound and the first page of a document.
- **Colors.** Choose a color theme or import one from VS Code in **Settings > Appearance**.

## Fixes worth knowing

- Saving a Word file in the document viewer no longer drops paragraphs, pictures, the header or the footer.
- Agents in **Full access** can use the in-app browser and computer use again. Every such call was refused.
- Connector tools for Zendesk, ServiceNow, Jira Cloud, Asana, Figma and Linear that never worked now do, and connectors and paired computers reconnect by themselves.
- A web page in the preview shows its own pictures, sound and video.
- Finished work that only its final check could not confirm is no longer blamed on the model provider, and **Check again** looks at it without redoing it.

The [changelog](changelog.md) lists everything.

## Upgrade notes

- **Permission rules for commands.** A rule for a command with `rm` now covers only that exact command, and no rule covers a second command on the next line. If CoWork OS asks again for something you had allowed, write the rule for `rm` or `rm -f`. See the [changelog](changelog.md) for an example.
- **Codex.** If you saved commands in Codex to always allow, it needs **Full access**, and CoWork OS names the file. An adapter you added before keeps working.
- **OpenCode in Full access** now asks CoWork OS before it changes a file. Your rules answer, usually without a card.
- **Web searches.** The limits in Settings now hold in follow-up messages too. Each message starts with a fresh allowance.
- **The Terminal style is gone.** If you used it, CoWork OS opens in Calm with your color mode and accent color. The built-in terminal is unchanged.
- **Your data.** On first start, CoWork OS adds two tables for Studio: one for pictures in the channel and one for starts on your plans. In the background it removes copies of conversations whose sessions you had deleted.
- Coming from 0.5.66 or earlier? Read the [upgrade notes for 0.5.70](release-notes-0.5.70.md#upgrade-notes) first.
