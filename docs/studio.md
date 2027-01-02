# Studio

Studio brings agents, files, work assignments and Linux machines together around a folder.
Open **Studio** in the desktop sidebar or choose **Open in Studio** in a saved folder’s menu.
The folder menu filters the list and preselects that folder for new projects.

Choose **New project** and say what you want done. One sentence is enough. **Start** makes the
project and adds one agent, **@lead**, which plans the work, begins and submits files for you
to approve.

## Start a project

**New project** asks what you want to get done. The rest is chosen for you. Your words become the
brief that every agent reads, and the project's name comes from them. You can change both later.

**Options** shows the choices:

- **Folder.** A new one in `CoWork Projects` in your home folder, named after your request.
  Use **Choose…** to work with files you already have. They stay where they are.
- **Model.** `@lead` works with the provider CoWork uses now, or the first one that is ready.
  It gets your usual access and uses that account as soon as you press **Start**.
- **Type.** General, or one of the types in the table below. A film starts at 1920 × 1080 and
  24 frames per second, which you can change in its settings.
- **Set it up myself.** The full form with type, folder, name and brief. It adds no agent and
  starts nothing.

If no model is connected, **Connect a model** opens Settings and keeps what you wrote. An agent you
added yourself, such as Codex, needs your yes to Full access, so you add it in **Crew** after the
project is made.

Each project has its own channel, crew, reservations, jobs and review records. Project types
suggest roles and examples. They never sign in to a service or grant access to a machine.

| Type | Example | Roles you can start with |
| --- | --- | --- |
| General | Prepare release notes and check the package | Lead, maker, reviewer |
| Research | Compare a reading list and check the references in a report | Sources, analyst, reviewer |
| Writing | Draft a chapter and check continuity | Author, editor, checker |
| Film | Make a short film with Blender, Python and ffmpeg | Production roles, plus shot tracking and cut review |

Keep work that needs separate file access in separate workspaces. Project membership scopes
Studio records. Local agents still have the permissions of their CoWork sessions. Two projects
using the same folder can see the same files on disk. A type is fixed when you create a project.
If someone changes project settings while your form is open, copy your draft and reopen the form
to compare it with the latest settings.

### Assign and hand over work

`@lead` does these steps by itself for a described project. Use them to add more agents, or to
assign the work yourself.

1. In **Crew**, add agents. Choose the program or model for each one and give it a role.
   An empty first task adds the agent without starting a turn.
2. In **To-dos**, choose **Add to-do**. Give it a stable code such as `ch1`, instructions and
   an optional assignee. Saving an assignment does not send anything.
3. Choose **Message @author**, check the account and send. The agent can reserve `item:ch1`,
   update its work, ask a colleague to help and submit a file. You decide when to mark it done.
   Reassignment or completion clears obsolete item reservations. File reservations have their
   own lifetimes. Reassigning work does not interrupt an agent or a job already in progress.
4. In **Files**, select a submission to review. A file can be linked to a to-do or the project.
   Save feedback or approve it, then use **Message** to share that version with one agent.
   A review by another agent leaves the assignment in place. When the assignee submits a new
   file against open work, **To do** or **In progress** becomes **In review**. Only you can mark it done.

**To-dos** lists what has to be done, who does it and how far it is. You and the agents can add to
it. In a film it is for work that isn't a shot, such as the story or the music. Agents call a to-do
a work item.

To update an existing work item or submit a file against it, the agent needs the current
revision from `studio_status` with the item code. This includes changes to status alone.
On Linux, run `studio status --item ch1` and use the returned revision in a command such
as `studio item ch1 --revision 2 --status working`. Read the new revision after each change.
Reusing a deleted code starts above its previous revision. A late reply cannot change the
replacement item. Leave out the revision when creating work or submitting a project file
without an item.

Each entry records a path, size and SHA-256 digest. The file stays in your folder. Studio does
not keep a backup. Use distinct filenames if you want to open old versions. A changed file
needs a new submission and a new approval. If another version is submitted at the same path,
**All versions** keeps the older digest, feedback and decision with a **Superseded** label.
Only current versions count toward **For review**. Restoring earlier content after a different
submission starts a new review. Open **Show source** to compare the original Markdown with the
formatted text of a `.md` or `.markdown` file.

Studio checks the file again when you send an approval to an agent. If the file changed or is
missing, the message stays unsent. Restore the reviewed contents or submit the new version.
Feedback requesting changes can still refer to the earlier draft. If you close a review with
unsaved changes, **Keep writing** returns to the draft. If someone removes a to-do while
you are adding a file, choose another item or **Entire project** before submitting.

Supported project files include text, source code,
PDFs, office documents, tables, notebooks, common still images and sound files (MP3, WAV, M4A,
FLAC, OGG, AAC) up to 64 MiB. Text previews show at most 48 KiB. Sound files play in the list and
in the review. Other formats can be located with **Show in folder**.

### Run a job on Linux

A Linux machine can run commands without a GPU or a separate agent sign-in. In **Machines**,
choose **New job**, a machine and a foreground command. For example, choose `chapter.md` as
the input and run `wc -w < chapter.md > count.txt`. Only the paths you specify are sent.
Leave the list empty to use files already on the machine. Check the log, then open the job’s
**Server files** and select the results to retrieve. Check for conflicts or missing files
before ending a rental. For a project without frame tracking, use the time and cost limits.
When the same rental comes back after a disconnect, Studio checks the existing job before
allowing a retry. Check the original job on the server if Studio cannot confirm its state.

When both copies changed, Studio asks before replacing your local file. If either copy changes
again before you confirm, select the files and compare them again. A new confirmation is required.

Linux can store two spellings of a name such as `bölüm` that a Mac treats as one file.
If Studio reports multiple spellings, rename one on the server before copying. When the job
command names a file directly or starts with a literal `cd`, use the exact spelling from
the server. Studio leaves the command as you wrote it. Check paths built from variables
or scripts yourself.

To let agents start jobs, turn on **Crew may use it** for the machine in this project.
Sharing the machine with one project does not enable its use by agents in another project.
Adding a server sign-in and allowing jobs are separate decisions. Changes to the machine, program
or account folder invalidate a previous **Everything** selection. Check the sign-in again before
adding the agent.

The job folder is shared by jobs and agents for that project on that machine. An agent’s
custom folder is separate. Server files can include work from another agent in the same project.
For a command started by an agent, `upload` also refers to inputs on your computer. An agent
can stop its own jobs in general, research and writing projects. A server agent can also
submit a finished document with `studio submit report.md --item ch1 --revision 3 --label "Report"`.
This copies the file here for review and refuses to replace a different local file.
If the assignment, content or reservation changes during transfer, check the current item
and both copies of the file before submitting again. A copy can arrive without a submission.

## Start a film

1. Choose **New film** and pick the folder your film lives in, or an empty one.
2. Check the name, frame size and frame rate, and write a short brief if you like.
3. CoWork looks for folders of numbered frames, such as `s1/0001.exr`, and offers them as shots.

Nothing in the folder is moved, renamed or changed. A film you already work on opens as it is.

## Shots

CoWork counts the frames on your disk. An agent cannot report a frame as done that is not there.

- Each shot shows its newest frame, how many frames exist, how fast new ones arrive and which
  are missing. An empty file does not count as a frame.
- A data pass such as `0001_depth.exr`, `depth_0001.exr` or `mask_0001.png` stays available
  for copying. It cannot fill a gap in the main picture sequence.
- If a shot title contains a pass name like `shadow`, mark the main picture with `beauty`,
  `combined`, `rgb` or `rgba` just before the number, for example `shadow_road.beauty_0001.exr`.
- A folder can hold two renders of a shot under the same names, such as EXR after PNG. The shot
  goes over to the newer one, in an equal or better file type, once it has as many frames. Until
  then it says **Count uncertain** and how many are left out. A job counts the file type it drew.
- OpenEXR, TIFF and DPX frames need `ffmpeg` on your computer to be shown. Of an OpenEXR file with
  several layers you see the combined picture. When no layer is named so, you see the brightest one.
  A frame that can't be shown says why, and the shot's page opens its file in another program.
- Only you can approve a shot.

## The crew

An agent is a program, a model and a role. The same project can include any of the following.

| Agent                                                                | What it needs                                  | Starts by itself when another agent writes |
| -------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| A model from your providers, such as Opus, Astra, Gemini or GLM      | An API key in **Settings > AI & Models**       | Yes                                        |
| A model on a plan, such as ChatGPT or GitHub Copilot                 | The sign-in in **Settings > AI & Models**      | If you allow it, else you hand over        |
| A Mixture of Agents preset                                         | The providers configured for the preset       | If you allow it, as it can use a plan      |
| Your own [Claude Code](claude-code-runtime.md)                       | Claude Code signed in on this computer         | If you allow it, else you hand over        |
| An [agent you added](connected-agents.md), such as Codex or OpenCode | The agent installed and signed in, Full access | If you allow it, else you hand over        |
| Claude Code or Codex on a Linux server                               | The program signed in on that server           | If you allow it, else you hand over        |

An agent that starts by itself also takes its first task from another agent, so you can add it
without one. An agent on your own sign-in or plan works only on what you send, unless you turn on
[Messages start agents on your plans](#let-messages-start-agents-on-your-plans). While it works it can
read, send and wait for messages freely. Messages that arrive when it is resting are kept, and one
click on **Hand over** starts a turn with the messages that fit. Larger queues keep the
remainder for the next turn. The message that prompted the turn is included even when many
earlier announcements are waiting.

Choose **Open** on a local agent to read the session, answer questions or change its model.
**Crew** at the top of the session leads back to the project's crew.
Its card follows the session's current selection. If a provider becomes unavailable, messages
wait until you reconnect it or pick another model. A switch to a plan requires **Hand over**,
unless messages may start agents on your plans in this project.
For OpenAI, the agent card identifies API or ChatGPT plan use. If a provider or model changes
after an automatic turn was accepted, CoWork checks again before the next request. If the
session refuses to continue, open it and check what ran before you send the message again.
Deleting a session leaves its agent in the crew. Only your next message or handover can start a
new session for it.

#### Let messages start agents on your plans

With **Messages start agents on your plans**, above the agents, messages start every agent in the
table without your click, also while you are away. It is off by default, applies to one project,
and appears once the crew has an agent on your own sign-in or plan. Only you can change it, in the
desktop app.

- Every start uses your plan's limits. Each agent is started at most 12 times an hour, a chain of
  messages ends after 6 steps without you, and **Pause crew** holds all of it. An announcement to
  **Everyone** starts nobody.
- Messages that wait when you turn it on start their agents too. Turn it off and new messages wait
  for **Hand over** again. A start that still waits for a free place is refused, and its session
  says so; a turn that already began goes on to its end.
- It changes only who may start a turn. Access, approvals and the rule that Claude Code must be
  turned on stay as they are, and an agent whose session you deleted still needs your message.
- Follow the terms of your plan, and check that they cover agents that start by themselves.

When an agent on this computer needs your permission or asks you something, its card appears under
the tabs, whichever tab is open. Answer it there: it is the same card as in the agent's session,
and an answer in one place counts in both. If several agents wait, you see the oldest request
first, and the arrow shows the next one. Keys such as Esc and Enter count only after you clicked
into the card.

A program that an agent starts by itself, such as a tool from its own command line, can ask a
question that CoWork OS never sees. Agents are told to send you its exact words in the channel and
to leave the answer to you. To get a card instead, connect the tool in CoWork OS and give that work
to an agent that runs on a CoWork OS provider model. Claude Code, agents you added and agents on a
server get only the project's own tools from CoWork OS, also when
[**Let … use my connectors and skills**](claude-code-runtime.md#your-connectors-and-skills) is on.

**Latest work**, under the agents, shows what they do in their own sessions, newest first: what
each one wrote about its work, a line with what it ran, read and wrote since, and the pictures it
made or looked at. A picture from the project's folder that an agent shows in its text appears there,
however the file was made or downloaded. Click a picture to see it large. A sound file
that an agent wrote or names plays there too, under the newest entry about it. An agent that works for a while without a word
gets a new entry every five minutes. An agent on a server has no pictures here and shows the time
at which its turn began. What agents write to one another is in the channel.

To answer what an agent wrote, select the words, click **Quote**, write your message and press
**Enter**. It goes to that agent, with the quote above it, and shows in the channel. The line under
the message box says whether it starts the agent now.

### The channel

You and the agents write to each other in one channel. Address one agent, several or
**Everyone** with the buttons above the text, or write `@name`. A name at the start of a text
replaces whom your last message went to. Agents you chose with the buttons stay, and a name only
adds to them. The line under the message box says who will start, and whom you named without
sending it to them. Agents answer each other the
same way, and a message for you is marked. CoWork OS tells them to say what changed and why when
they hand work over, but it doesn't check that they do. If a selected recipient or shot disappears, resolve
the missing selection before sending. A failed send keeps the original recipients with the draft.

Notices of CoWork OS, such as the end of a job, stand in a frame of their own. Several in a row fold
into one line, such as "8 jobs finished"; click it to read them. A failed job always stays visible.

Paste a picture into the message box to send it along: up to five PNG, JPEG or WebP pictures of
20 MB each, with or without text. Agents on this computer are told where the pictures are and open
them like any other file. They are kept in `.cowork/uploads/` of the workspace. Agents on a server
can't open them, and the line under the box says so.

Drag the channel's left edge to change its width, or focus the edge and use the Left and Right
arrow keys. Double-click it to go back to the normal width. CoWork OS remembers the width for all
projects. In a narrow window the channel is a tab instead.

The line under a message from one agent to another says who has it. **Not handed over** and
**Not read** mean the message is queued. **Handed to @name with its turn** means the message is
part of what the agent's turn starts with, so the agent has no need to fetch it. The model may
still be waiting to start or the turn may fail later. **Read** means the agent fetched the
message or a server turn processed its opening prompt. Check the reply or submitted file to
see what the agent did with it. If a waiting call ends while Studio is preparing an answer,
the message stays queued. After a server turn ends, an inbox message with no confirmed
receipt can appear again. Check the channel, submissions and jobs before repeating a command
whose result is unknown.
Reading the channel does not start an agent. Messages display Markdown, including lists, quotes and code. External images stay unloaded.
Links in file reviews are shown as text.

Two limits stop agents from talking in circles: a chain of messages ends after a few steps
without you, and an agent is started only so many times an hour. The channel says when a limit
was reached. The steps count from the beginning when you write to an agent, in the channel or in
its own session. **Pause crew** stops automatic starts and asks the agents that are in a turn to end it after their present step. Claude Code and Codex hear it at once, and their cards say **Pausing** until they stopped. Another agent hears it with its next Studio tool, and otherwise finishes its turn. To end a turn without waiting, choose **Stop** in the menu on the card. When you end the pause, the agents it stopped go on where they were; an agent that you stopped yourself does not. While the crew is paused, each card has a pause icon and each agent's session says **Paused by the director** above the message box, with a button that ends the pause. A waiting agent’s card shows when
a limit, pause or failed start is holding its messages and when **Hand over** is available.

### Create images, video and speech

In the desktop channel, select one agent running a CoWork OS provider model. Write your brief,
attach a shot if needed and choose **Media**. The same button appears in a conversation with
one agent. Added programs, Claude Code and server agents have separate tool connections.

- **Google Gemini** uses the Gemini API directly. In **Media → Google Gemini**, choose
  **Set up** and save a Gemini API key in model settings. Choose **Image** for
  [Nano Banana](https://ai.google.dev/gemini-api/docs/image-generation), **Video** for
  [Omni](https://ai.google.dev/gemini-api/docs/omni) or **Speech** for
  [Flash TTS](https://ai.google.dev/gemini-api/docs/speech-generation). For speech, include
  the exact script and optional voice and delivery directions. Review the draft, then send it.
  The native `gemini_create_media` tool asks for approval before sending text to Google.
  Each call can cost credits. It saves one image, MP4 or WAV in the workspace and registers
  the file as a task artifact. Availability depends on your API project and quota.
- **fal.ai** uses the [generation relay](https://fal.ai/docs/documentation/setting-up/mcp).
  Choose **Sign in** to authorize it in your browser. Choose Image, Video or Audio.
- **ElevenLabs Cloud** is the recommended [hosted connection](https://elevenlabs.io/mcp).
  Choose **Sign in**, select your workspace and review the creative permissions. No API key
  or local server is needed. Depending on the tools available, choose Narration, Transcribe,
  Image, Edit image or Video. CoWork OS uses the global endpoint and a
  [public OAuth client document](elevenlabs-oauth-client.json) served from the main branch.
- **ElevenLabs (legacy local)** uses the [legacy audio MCP server](https://github.com/elevenlabs/elevenlabs-mcp).
  ElevenLabs has deprecated this local server. It requires `uvx` on your PATH. Choose **Set up**,
  edit the server’s environment in MCP Servers, enter `ELEVENLABS_API_KEY` there and set
  `ELEVENLABS_MCP_BASE_PATH` to an absolute path for a dedicated project media folder.
  Enable and connect the server. Keep input audio in that folder. Choose Narration,
  Sound effects, Transcribe or Isolate voice.

**Muse via musectl (experimental)** uses an [unofficial local MCP server](https://github.com/ffroliva/musectl).
Install uv, make sure `uvx` is on your PATH, then choose **Media → Muse via musectl → Set up**.
Enable and connect it in MCP Servers. The first launch downloads musectl 0.5.1 from PyPI.
Studio offers **Sign-in status** and **Credits** when available. They draft read-only requests.
A connected server does not mean you are signed in. Review musectl's terms and storage practices
before using its separate interactive sign-in. On macOS and Linux it stores account session data
in a local file without encryption. Never paste that data into a message.

Generation is disabled by default. To opt in to quota use, remove `--no-spend` from the server
arguments, set `MUSECTL_MCP_SPEND=true` in its environment and reconnect. Keep
`--no-content-reads` to exclude chats, library, feed and file browsing. Other tools such as local
run history may still be offered by the server. **Video**, **Image** and **Speech** become available
when the server advertises them. The default limit is one generation attempt per server process.
Restarting resets that limit. The default output directory is `musectl-output` under the connector's
`mcp-data/musectl` directory. Restore `--no-spend`, set the variable to `false` and reconnect to
disable generation again.

For MCP providers, only connected, enabled tools are selectable. Choosing an ability adds instructions to your
draft and keeps the brief. Review it before sending. The agent uses normal connector permissions
and approvals. The draft asks the agent to confirm costs and uploads. This is a request to the
agent, not a spending limit. Generation can consume provider credits.

### Working on the same files

Ask agents to reserve shared paths and to-dos before changing them. Studio checks reservations
on its work and submission tools. They expire and are advisory for direct file edits. A program
that writes to the folder can still replace a file. Use separate filenames for parallel drafts.

## Machines and film renders

**Machines** lists connected Linux hosts and [GPU machines](cloud-gpu.md). It shows available
readings for load, memory, temperature, free disk, running jobs and cost. A
reading the machine does not give is shown as "–".

When you open a machine to the crew, each agent that has worked in the project gets a message, or
gets it once the machine is ready if it still starts. The message follows the same rules as those
between agents: a paused crew, the hourly limit and your plans hold it back. Agents can also see
which rented machines still start or are not open to them yet, and when a rental ends.

### When a server you added is replaced

Rented servers often come back with another address. When a machine you added by hand does not
answer, choose **New address…** on its card or alert:

- With a cloud key saved, CoWork lists the machines running in your Lambda, Shadeform and Runpod
  accounts, and says when none of them has the old address any more. Choose the new one to take over
  its address and price.
- Or paste the new address, or the whole `ssh` command from your provider's page.

The machine keeps its name, key file, folder and project access. CoWork shows the fingerprint of the
new server before it sends anything there. Jobs of the old server do not continue on the new one.
**Remove…** takes the machine off the list and ends nothing at the provider. Machines that you
rented in CoWork follow their provider's address by themselves.

### Rent a machine

Studio can rent from Lambda, Runpod and Shadeform with your own account there. Add the
provider's API key under **Machines > Clouds**; it is stored encrypted and is never shown again.

1. Choose **Rent a GPU** and pick an offer.
2. Set the hours and budget. On Lambda the amount sets a spending alert. The estimate uses the full planned hours.
3. The button names the price per hour. CoWork checks the price once more before it orders. If it
   went up, nothing is ordered until you agree to the new one.

New machines are reached with CoWork OS's own SSH key. To use one you already have, open
**SSH key for new machines** under the provider in **Clouds** and choose the key of a machine in
Settings or a key file. CoWork OS derives its public half on this computer and looks for it among the
keys your provider knows. If it is not there, nothing is uploaded and the choice is refused. Only the
path is stored. The key must have no passphrase.

Nothing is rented without your approval. In a normal session an agent can
[ask you to rent a machine](cloud-gpu.md#let-a-session-rent-a-machine) for its work, and can end
only that one. Agents of a Studio project can't rent or end machines. A monthly limit covers all
rentals together, counting each open one at the most it may cost. Lambda stops at no limit by
itself, so a machine there counts with all its planned hours, also when you set a lower cost.
Keep CoWork open for alerts. It warns 20 minutes before the planned end, or halfway through
a rental shorter than 40 minutes. A Lambda spending alert does not end a machine or move
that reminder. Billing continues until termination. A machine that a session rented is
different: CoWork OS ends it at its budget.

The hours count from the order, not from the moment the machine is ready. Starting can take 10
minutes or more, which matters for a short rental.

On Lambda you can choose **End it at the planned end** when you rent, or later with the planned
end. It is off at first, and a machine you rented before keeps its setting. CoWork OS then ends
the machine at that time, also when it is idle, still starting or never rendered anything. Files
that are only on it are lost.

- While a job, an agent, a transfer or another program on a card still works there, CoWork OS
  waits. An urgent alert and the machine's card say for what, and what the machine costs. This wait
  has no limit, but nothing new can start there until you move the planned end.
- If finished frames are not here yet, or the machine can't be read, it waits up to 30 minutes. That
  time starts again with each frame that arrives, and after this computer slept.
- CoWork OS has to be open. It keeps this computer from going to sleep while such a machine is
  open. If it was closed or asleep at the planned end, it acts when it is back.
If another window uses the remaining budget first, reopen the plan before increasing the limit.
For a provider-managed stop, leave more than a minute when changing the plan. On Runpod a
lower cost limit can bring that stop forward. If a provider refuses a reduction, the previous
amount stays reserved until the plan is confirmed or the rental closes.

If CoWork rediscovers a machine and its provider gives no hourly price, its cost is shown as
unknown. With a monthly limit, wait for a price or end that rental before renting more or
increasing a plan. You can still retrieve files and end the machine.

If the provider requires a spending limit and none is known, enter one before changing
the end time. A provider's existing deletion timer or spending limit can still erase the disk.

**Ending a machine** erases its disk. CoWork first shows what still runs there, which frames are
not on your computer yet and which files are only on the machine. CoWork checks again when
you confirm. During that last check, new jobs, retries, agent turns and uploads to that
machine must wait. If work finishes during the check or the files at risk change, review
the list again. A project output like `_2026.csv` counts even when its name starts with an
underscore.
If a check times out, retry it or explicitly choose **End it without knowing**. Only take that
option if you can lose the remaining work. An independent process can still change files
between a check and deletion.

While a machine is **Ending**, Studio blocks new jobs, retries, agent turns, sign-ins and
uploads to it. If the machine still answers, you can try to retrieve files. Bring important
results back **before** ending it because the provider can erase the disk at any time.
If the provider confirms the machine is gone, Studio closes any unfinished agent turn
there. A temporary disconnect alone keeps it open. Messages without confirmed delivery
remain available to hand over again.
A job's estimate covers only its own running time. Machine charges may continue between jobs.

A stopped machine can still have billable storage. Studio checks for open rentals before you
remove or replace the provider account. Keep the account connected until the provider confirms
the machine is gone. Check the provider's bill for the exact deletion time and final charge.

With **End it when all frames are here** CoWork ends the machine by itself, but only when

- nothing works there: no render, no agent, no other program on a card;
- it has drawn at least one render since you rented it, and every frame of its renders was compared
  with the copy on your computer;
- each shot it drew is complete. A folder that cannot be read or a **Count uncertain**
  warning pauses automatic ending, even when an older render looks complete;
- no file is only on the machine. Locks, temporary files, hidden files and Blender's older
  versions are excluded. Film folders also skip logs. Other projects keep logs in the check.
  Keep a separate copy of anything you need outside the checked project folders. If a
  comparison fails, CoWork pauses automatic ending.

Then a countdown of 10 minutes starts, which you can stop, and everything is checked once more. If
the machine rests but is not ended, an alert says why. From the start, the machine's card shows what
still keeps it from ending.

What happens while CoWork is closed depends on the provider:

| Provider  | At the end time, with CoWork closed                                               |
| --------- | --------------------------------------------------------------------------------- |
| Shadeform | The provider deletes the machine                                                  |
| Runpod    | The provider stops the machine; its storage still costs a little until you end it |
| Lambda    | Nothing. **The machine keeps running and costing until it is ended**              |

If a provider gives no clear answer to an order, CoWork does not order again. It looks for the
machine at the provider and tells you that it may be costing money.

If the provider finds a rental that Studio has not connected to yet, Studio cannot check
the disk. The end review says **Files not compared**. Wait for a connection and check the
files again, or explicitly acknowledge the risk before ending it. Even after reconnecting,
Studio may have no record of some project folders on the disk. Automatic completion stays
off for the recovered rental. Check the machine for additional work and end it manually
once your files are safe.

### Renders

**New render** sends the film's files to a machine and runs your command there as a
[job](cloud-gpu.md#jobs), which goes on when you close CoWork. Studio counts the frames on the
machine, warns when no new ones arrive, and brings finished frames back while the render runs.

- **Send the film's code** is on by default. It sends the scripts, settings and notes in the film's
  folder, such as `.py`, `.json` and `.md` files, up to 2,000 files and 50 MB. Hidden files, caches,
  Python environments, frames and the text files beside them, links, files over 2 MB and files that
  may hold keys stay here. CoWork tells those by their names, so keep keys out of the film's folder.
  The form shows how much goes along.
- Add `.blend` files, textures and models to the list below it. A folder upload skips names that
  suggest keys. Naming an individual file yourself can include it, except for blocked files.
  This applies to **Files** on a server as well. Check the contents before sending them.
- Only what changed is sent. If a file was changed on the machine meanwhile, that version stays
  beside the new one, as `scene_machine-20261229-191000.py`.

A new render starts with the command and files of the shot's last render, or else of the film's
last one. **Draw what is missing** runs the same command again and sends the same files as they are
now, but never puts them in place of a frame the machine finished. A command that skips finished
frames then draws only the gaps.

A frame is copied under a temporary name and compared by checksum before it gets its real name.
If a different frame with the same name is already on your computer, it stays; you choose whether to
replace it, and then the old one is moved to a folder beside the shot.

Agents may start renders on a machine only after you turned on **Crew may use it** for
the film. Their renders send the film's code too, except when an agent works in that very folder on
the machine: then its own code is used.

## Claude Code and Codex on your servers

You can use Claude Code or Codex on your own Linux servers, each with the sign-in you made there.

1. Add the server under **Settings > Git & Machines > GPU Machines**. It needs no GPU, but
   `bash`, `python3` and the program itself.
2. In **Machines > Sign-ins on servers**, choose **Add a sign-in**. CoWork shows a command. Run it
   in your own terminal and sign in there.
3. Add an agent to the crew and choose the server sign-in. You can rename it later. While an
   agent uses it, including in an archived project, add a separate sign-in to change the host,
   program or configuration folder.

CoWork starts the unchanged program with your sign-in and reads its output. It never reads, copies
or stores the sign-in, and it never moves work from one account to another by itself. Follow the
terms of your plan: a plan is normally for the person who holds it.

The agent's turn runs on the server and goes on when your connection drops or you close CoWork.
Its conversation opens in Studio. If a connection drops during a turn, new messages wait while
CoWork checks what happened to that turn. **Files** lets you send selected inputs to the server and
bring changes back. In a project, folder uploads include supported text files up to 5 MiB
each, including Markdown, bibliography and R files. Review **Not sent** and select other
supported documents individually. Film projects can also send the film’s code. You choose
what to do with a file changed on both sides.

Each turn goes on with the same conversation. **Start a new conversation** in the menu of the
agent's card lets the next turn begin without it: the agent forgets what was said and gets the
briefing again. Its files stay, and you can still read the earlier turns.

An agent on a server cannot ask you for permission in the middle of a turn. With **The project
folder** the program itself refuses what goes further. **Everything** lets it run every command with
the rights of the server's user, and CoWork asks you before you choose it.

## Film review

Cuts are the videos and pictures in the film's folder, or ones an agent hands in. Step through a cut
frame by frame, write notes at exact frames, and send the open notes to an agent. You can play two
cuts side by side in sync. Approve a cut, or ask for changes. Your decision counts for the file you
saw. When the file is replaced, the cut says **File changed** and waits for a new decision, and a
decision made while an older version was on screen is refused. When an agent hands the same file in
again, the newer entry asks for the decision; the older one says **Replaced**, unless its decision
still counts for the file. A review keeps the title and file path separate from your instructions.

An older approval based only on size and date appears as **Review again**. When you
decide on a large video, Studio reads its contents to distinguish edits from changes
to file metadata. This can take time on a slow disk. Make the file available locally
before reviewing it. Undo applies to the decision you saw in that window.

Questions waiting for your answer remain open.
If a note edit fails, retry or discard the draft before sending. If a selected reviewer leaves,
choose **Remove former recipients** and check the remaining names.

| Key                     | In the player                                                 |
| ----------------------- | ------------------------------------------------------------- |
| **Space**               | Play and pause                                                |
| **←** **→**             | One frame                                                     |
| **Shift+←** **Shift+→** | One second                                                    |
| **J** **K** **L**       | Back, stop and forward; **J** or **L** again for double speed |

## Limits

- Studio is part of the desktop app. The browser version and the headless server do not have it.
- Claude Code on this computer uses one account at a time. Use servers for more.
- Vast.ai machines can be added by hand over SSH, but not rented from Studio.

See also the [security model](security/security-model.md#studio).
