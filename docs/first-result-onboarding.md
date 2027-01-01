# First-result onboarding and contextual connections

New users see one page, **Welcome to CoWork OS**, with up to three sections:

- **AI** gives each account and agent found on this computer one row and one button. Open
  **Connect an account, API or local model** for other options, or **More ways to connect** when
  something is listed.
- **Projects**: shown when Claude Code or Codex is installed. **Find my projects** looks for the
  folders you already work in.
- **First task**: optional. **Try an example** offers a project update, inbox triage, a local
  meeting checklist and a comparison task. An example only fills the box.

Every section can be left alone. **Start** opens the app; it reads **Start without AI** until an
AI is connected, and **Start task** once the box holds a request. With a request in the box,
**Explore CoWork OS** opens the app without starting it. **Personalize first** opens the optional
guided setup, which also offers the import from another assistant.

**Try an offline sample** shows a short release note and two prepared drafts. Switch between
**Team** and **Customer** to see how the text changes. When the first task is empty, the example
can fill it with a matching prompt. This never starts a task or contacts a model. After **Start
without AI**, use **Connect AI** in the message box to finish setup. The first-run checks are
in `src/renderer/components/Onboarding/__tests__/offline-example.test.tsx` and
`scripts/qa/smoke-offline-first-run.mjs`.

## Accounts found on this computer

The opening page and the model setup list the AI subscriptions that are already signed in on
this computer, each with one step to use it. Nothing is listed when none is found.

| Found | How CoWork knows | What the button does |
| --- | --- | --- |
| Claude Code | It asks the installed program for its version and whether it is signed in, as **Settings > AI & Models > Claude Code** does | **Use** shows the notice. After you accept it, Claude Code is on and picked for new sessions, and the first task runs there |
| ChatGPT | It asks the installed Codex with `codex login status` | **Connect** opens CoWork's own Sign in with ChatGPT in the browser. The request you are writing stays |

CoWork never reads the credentials of either program, and can't use Codex's sign-in as its own.
It keeps only whether each is signed in and the kind of sign-in. A program inside one of your
workspaces is never started. The browser app doesn't look for accounts. Tests:
`src/electron/onboarding/__tests__/codex-sign-in.test.ts` and
`src/renderer/components/Onboarding/__tests__/found-accounts.test.ts`.

If Claude Code was picked but is signed out by the time the task starts, the task doesn't move to
another provider: you stay on the page and choose. Picking a provider there ends the choice
of Claude Code or another agent for new sessions.

## Other agents on this computer

Every agent program CoWork OS can start, such as OpenCode or Codex, has its own row. Finding it
only looks for the program and starts none. **Use** shows what applies to this agent. After **Turn
on**, CoWork OS starts it once in an empty folder to check its account; no task is sent. The row then
says **Ready**, and new sessions start in that agent until you use something else on this page.
Otherwise the row says the one thing to do next, such as the command that signs in, with **Check
again**, **Sign in** or **Turn on**.

| Agent | First task on this page |
| --- | --- |
| Codex | Runs in it with Ask for approval, because it asks before every change. With saved rules in Codex that allow commands, it needs Full access, and the page says which file holds them |
| OpenCode | Runs in it with Ask for approval, because it asks before every change |
| Every other one | Needs Full access, which you choose in the workspace. The page says so, and the request doesn't move to another AI |

Claude Code that is installed but not signed in, or too old, has a row that says what to do.
Programs that can only take over work inside a session, such as Gemini CLI, are named in one line.
See [Running a session in another agent](connected-agents.md). Tests:
`src/renderer/components/Onboarding/__tests__/installed-agents.test.ts`,
`src/electron/ipc/__tests__/first-task-admission.test.ts` and
`src/electron/onboarding/__tests__/installed-agents.test.ts`.

## A model on this computer

On a Mac with Apple silicon and 16 GB of memory or more, one line offers **Run a model on this computer** with the size of the
download and one button. You can go on with the first screen while it downloads. The model is
selected once it runs. **Options** lists the other models that fit. See
[Run a model on this computer](providers.md#run-a-model-on-this-computer). Test:
`src/renderer/local-models/__tests__/local-models.test.tsx`.

## Other ways to connect

Open the connection list to sign in to OpenRouter, ChatGPT or Grok, use a local Ollama or
LM Studio that is already running, or paste an API key. A
key is tested before it is saved, and a refused key says why. When Claude Code isn't installed,
the list says where to get it. The first task shows what it runs in and its permissions above the
prompt.

## Find my projects

CoWork reads nothing until you press **Find my projects**. It then looks through the session
history that Claude Code and Codex keep on this computer, and takes from each session only the
folder it ran in. Nothing is sent anywhere, and nothing is saved until you start.

| Rule | Detail |
| --- | --- |
| What is listed | The folder, or the main folder of its git repository, with the git remote and when you last worked there. A user name or password inside a remote is removed |
| What is left out | Your home folder itself, Desktop, Documents and Downloads themselves, system, hidden and temporary folders, folders that are gone, and folders CoWork already has |
| What is ticked | Up to 10 projects used in the last 30 days. You can change every tick |
| When they are added | When you leave the page: this adds the ticked folders as projects in the sidebar, with the default permissions: shell access is off. If adding fails, you stay on the page and can try again |

The search stops after 20 seconds or 5,000 sessions of either program, and says so if it did not
get through everything.

**Also show my recent use** counts your sessions of the last 7 days in the same history. For Codex
it also shows how much of your plan limit was used when Codex last noted it, with the age of that
figure. A limit that has reset since is not shown. CoWork never reads the sign-in of either
program for this. For current Claude Code limits, see
[Running a session in your own Claude Code](claude-code-runtime.md).

The browser app has no project search. Tests: `src/electron/onboarding/__tests__/project-history.test.ts`,
`src/electron/ipc/__tests__/onboarding-handlers.test.ts` and
`src/renderer/components/Onboarding/__tests__/welcome.test.ts`.

## Model access

The task-first path reuses the selected model route when configured. Otherwise the
page opens the connection list and keeps the request. Connect one, then choose
**Start task** again. It does not supply a free model or install a local model
runtime. Existing identity, voice, memory, and workspace preferences stay as they
are. Connecting still uses the existing credential storage and connection test.

After the existing security notice, a first task enters the normal task runtime
in the current workspace or a private starter workspace. Launch failure or
connector cancellation returns to the editable request. **Cancel task** during
the AI access check also restores the request.
Changing workspaces invalidates the pending submission and requires a fresh click.

After an unconfirmed start, **Retry task** uses the original submission ID and
workspace. The host stores a request digest and task reference in the same SQLite
transaction that creates the task. If the reply was lost, retry opens the existing
task without dispatching it twice. Editing the request or changing workspaces
creates a new submission. Check the original workspace for admitted work before
starting a different request.

The same window can recover a submitted draft after a reload. Its session storage
contains the request text, submission ID and workspace and model identifiers.
It never restores an executable command or workspace permissions. A successful
reply or explicit exit clears the draft. Changing the selected AI route during
setup blocks the stale request. Ordinary text requests enter the durable queue
with their ID in one transaction so startup can recover a crash before dispatch.
Collaborative requests retain their separate setup phase.

The onboarding request is plain text. A quoted `@everyone` or role name cannot
dispatch agents. To select a role, open the desktop new-task composer and
[choose it from the mention menu](composer-mentions.md#choosing-agents).

Run `node scripts/qa/smoke-onboarding-project-review.mjs` with Playwright Chromium
installed, or set `COWORK_QA_CHROME_CHANNEL=chrome` for local Chrome. This offline
smoke test serves synthetic replies from inside the browser automation process.
It covers the real page, reload and explicit retry, missing AI access, project
search and adding, Explore, cancellation, and the [project review UI](project-delivery.md).

## Contextual connector setup

For new tasks and local task follow-ups, explicit references to supported apps
can open **Connect apps for this task** before submission. The preflight supports
Gmail, Google Drive, Google Calendar, Notion, Box, Dropbox, OneDrive, SharePoint,
Linear, Jira, Asana, Salesforce, HubSpot, and Figma. It uses conservative source
phrases such as “from my Linear issues” and explicit `@Jira` mentions. Generic
inbox requests, comparison questions, negated sources, and named local exports
do not imply an account connection. This is a bounded preflight, not universal
app discovery or an agent-triggered setup tool during execution.

Readiness reuses native status and the existing MCP integration catalog, including
MCP alternatives for native integrations. Configured MCP credentials alone do not
count as connected. Google Workspace permission requirements remain visible, and
status checks time out into an actionable setup state.

**Set up** opens the existing connector details and OAuth/credential controls.
Closing those details returns to the pending request and refreshes readiness.
Users review accounts in those existing controls. **Continue task** submits the
original request, including its original workspace and attachments. **Continue
without connecting** permits the normal task to explain missing access or use an
authorized alternative. **Back to request** cancels submission. A second click
cannot replace an in-progress setup request. Connections do not change the task's
access profile or approval policy.

## Running-app acceptance

Use an isolated profile with the requested ChatGPT subscription configured. Do not
run the acceptance script against a working profile: it resets that profile's
onboarding and registers a read-only local MCP fixture named Linear.

```sh
COWORK_USER_DATA_DIR=/tmp/cowork-first-result-qa/profile \
COWORK_REMOTE_DEBUGGING_PORT=9355 \
COWORK_DEV_SERVER_PORT=5193 npm run dev
```

When another app instance uses the same Electron bundle, use a separate Electron
copy via `ELECTRON_OVERRIDE_DIST_PATH` and `COWORK_DEV_BRAND_APP=0`, preserving the
running app. Configure the QA profile through the existing provider controls.

```sh
COWORK_FIRST_RESULT_QA=1 \
COWORK_QA_CDP_URL=http://127.0.0.1:9355 \
node scripts/qa/first-result-onboarding-smoke.cjs
```

The smoke run exercises the real renderer, host API, MCP subprocess, ChatGPT model,
task runtime, and filesystem. It checks cancellation without task creation,
request restoration, connection through the existing UI, one task admission,
completion, and saved report content with tool readback. Its issue records are
synthetic and labelled as such; it does not prove third-party OAuth or live Linear
tenant access. Screenshots and an acceptance record go to
`output/playwright/first-result/`.

The script waits up to five minutes for completion and does not automatically
answer runtime approval requests. If the model chooses shell operations, inspect
each requested operation and use the existing approval controls as appropriate;
do not disable them to make acceptance pass. A timeout or paused task is not a
completed acceptance result, even when a report exists on disk.

To reproduce the Summarize regression journey, add
`COWORK_QA_REQUIRE_SUMMARIZE=1` to the smoke command. This edits the starter request
to require the built-in Summarize skill, followed by `write_file` and `read_file`.
The script checks that the skill was actually applied and that no later step
acquired `mutation_tools_restricted_by_role` from its prerequisites. Previously,
Summarize's `requires.tools: ["run_command"]` became a task-wide allowlist and
blocked report creation. Prerequisites now remain eligibility checks; caller and
worker restrictions still apply. See [Skill runtime model](skills-runtime-model.md).

Focused regressions cover named-source matching, negation, local exports, existing
connections, expired credentials, missing Google scopes, status timeouts, and
preservation of the final artifact requirement during read-only scope discovery.
