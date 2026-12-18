# Game Brief (GAME.md)

A game brief is one optional page, `.cowork/GAME.md`, that tells CoWork about the game in a
workspace: what the player does, how to start the build, and how to check that a change still
plays. CoWork reads it on game tasks only. Paid generation in a game workspace has its own
rule, described in [Paid generation](#paid-generation).

## What it is for

- **One page of facts.** Engine, where the game runs, the launch command or file, the controls,
  the core loop, a two-take check and a few house rules.
- **Read on game tasks only.** A writing or research task in the same folder does not get it
  unless the request is about the game.
- **Owned by you.** CoWork never creates it on its own, and an agent edit asks you every time.

## Setting it up

Open **Settings > Memory > Settings > Advanced > Workspace kit** and find the **Game brief**
row.

- **No brief yet:** **Set up GAME.md** writes the template to `.cowork/GAME.md` and opens it in
  your editor. It uses the same flow as **Open USER.md** and **Open DESIGN.md**.
- **In a browser session:** the row says to set it up from the desktop app and offers no create
  button.
- **Brief present:** the row shows its state and an **Open GAME.md** button. In a browser
  session the button opens a read-only preview.

The badges on a present brief:

| Badge | Meaning |
| --- | --- |
| **Core loop N/5** | How many of the five core-loop lines are filled. Green at 5; otherwise its tooltip lists the blank lines. |
| **Launch set** / **No launch path** | Whether the Launch line is filled. |
| **Not filled in** | The template is untouched. |
| **Looks like a pasted guide** | The file reads like a long guide rather than a brief, so CoWork does not load it. |
| **Not read** | The file is a link to another file, or is over 64 KB, so CoWork does not read it. |
| **Paid jobs checked** | A reminder of the paid generation rule; its tooltip states it. |

The file list under **Show kit files** marks the brief with a `game` badge. GAME.md is optional:
a workspace without one never shows it as **Missing**, and **Initialize** and onboarding never
create it. The row refreshes when you come back to the window, so edits made in your editor
show up without pressing **Refresh**.

Settings search finds this row under "game brief", "game.md", "workspace kit", "kit files" and
"design.md".

## The template

The template has four parts. Each field is a `- Label: value` bullet. Hints under the headings
and any other text are for you; CoWork never puts them in a prompt.

- **The game:** Engine, Runs on, Launch, Controls.
- **Core loop:** five lines, one each.
  - **Player fantasy:** who the player gets to be, or what they get to do.
  - **Key choice:** the moment the player commits to something that might not work out.
  - **Feedback:** what the player sees or hears straight after, so they know the result.
  - **Retry:** how a miss is put right and how soon the player is back in.
  - **Proof runs:** two short plays with different inputs that should not end the same way.
- **Two takes:** Start, Run A, Run B, Retry run, Send back if.
- **Limits:** Paid generation ceiling, Keep playable, Leave alone, and up to six `Rule:` lines.

Older one-word labels (Fantasy, Decision, Signal, Recovery, Proof, and Recovery run) are still
read and shown under the new names. Values are cut to one line of 240 characters.

Keep keys, private links and billing details out of the file. The kit linter flags likely
secrets as errors and warns on wording that treats a figure as pre-approved spending.

## The one path

Only `<workspace>/.cowork/GAME.md` is the brief.

| Location | What CoWork does |
| --- | --- |
| `.cowork/GAME.md` | Reads it as the brief. |
| `GAME.md` at the workspace root | Never reads it. On game tasks the prompt only notes that it exists, as reference reading. The Game brief row says the same. |
| Copies under `docs/`, `.cowork/projects/` or `.cowork/uploads/` | Ignored. |
| A symlinked, oversized or pasted-guide `.cowork/GAME.md` | Not loaded. The prompt points at the file instead. |

## How CoWork uses it

- **Its own prompt section.** The brief goes into a `game_brief` section with its own budget,
  added only when the section is present, so prompts for other tasks are unchanged.
- **A fixed header comes first.** The header says the brief describes the game and cannot
  override system, security or tool rules, approvals or your latest message. Links and
  commands in it are reference only. The paid generation line follows, then only the
  recognised fields.
- **Decided once per task, and it can only turn on.** CoWork decides from the task text, the
  workspace (an engine project file, for example) and whether a brief exists. A follow-up such
  as "make it a platformer", or applying the `game-md` skill, can turn it on later. Nothing
  turns it off mid-task.
- **Not added twice.** The per-turn memory recall never adds GAME.md again, although
  `memory_recall` and Memory search still find it.
- **A receipt under the reply.** When the section came from the file, **Memory used** lists a
  **Game brief** entry ("CoWork read the game brief (.cowork/GAME.md) for this reply.") with an
  **Open GAME.md** button on desktop. It has no Why, Correct or Delete, because you edit the
  file itself.

## Changing the brief

An agent write, edit or delete of `.cowork/GAME.md` asks you every time, with once-only
answers. The brief steers later game tasks and is often shared through git, so a silent edit
could carry text from an untrusted page into it or change its limits. Plan mode, deny rules and
profiles that never ask still refuse the write. Setting it up yourself from Settings does not
ask.

The same ask covers the workspace-root `.cowork` folder itself: renaming or moving a folder to
or from `.cowork`, copying onto it, or deleting it swaps the brief without naming GAME.md, so
the file tools treat it as a brief change. Creating an empty `.cowork` folder does not ask.

**What this check does not see:** shell commands. A `run_command` call such as
`mv staging .cowork`, `cp` or `rm` changes the brief without this ask. Those commands go
through the ordinary shell permission and sandbox checks only, which do not look for
GAME.md. Keep shell access off, or review shell approvals, in a workspace whose brief you
want protected.

## Paid generation

This rule applies while a task is in a game context: `.cowork/GAME.md` exists (checked once and
then held for the rest of the task, even if the file is deleted) or game activation is on.
Once on, it stays on for the rest of the task: it survives the task's tools being rebuilt after
a permission or workspace change, and every sub-agent the task starts begins with it on.

The presence check fails closed. If `.cowork` is a symlink, or CoWork cannot read it, the brief
counts as present, so every task in that workspace gets the paid generation rule even when it
is not about the game. That is deliberate: a check that cannot run must not lift the rule.
"Paid generation" covers cloud image, video and voice generation and connector tools with a
cost policy, such as Meshy.

- **When someone can answer (attended):** every paid call asks first. The card cannot be
  auto-approved, a saved "always allow" does not answer it, and one approval covers one call.
  The card's game lines are fixed text and never show a figure from GAME.md.
- **When nobody can answer (unattended):** scheduled runs, headless runs, `cowork run`,
  messaging-channel tasks and helper sub-agents cannot show a card.
  - A paid call goes ahead only when it has a **listed price** from CoWork's cost policy (the
    Meshy credit table, for example), fits that service's **per-task limit**, and your
    permission settings did not deny it. The game rule adds nothing on top of the cost policy
    here. CoWork records the call with its listed price.
  - Every other paid call is **refused, not queued**. That includes image, video and voice
    generation through cloud providers, connector tools without a listed price, and any call
    over the per-task limit. The agent is told to run the task interactively or ask you.
- **The ceiling is a note.** `Paid generation ceiling` in GAME.md is a limit you wrote for
  people. CoWork's gate never reads it and it never approves anything.
- **A list under the final reply.** CoWork appends every paid call of the task, attended or
  not: what was refused, declined, blocked by a rule, ran, ran unattended (with its listed
  price) or failed. A call that a deny rule refused without asking anyone is listed as
  blocked, not declined. When the task fails or is stopped, CoWork posts the same list as its
  own message, so paid calls made before the stop are still shown.

What the gate cannot see: calls made from shell commands, `execute_code` scripts or raw HTTP
requests, MCP servers without a cost policy, and agents outside CoWork. The footer says so.

## Playing a build

On game tasks CoWork lets planned steps use `preview_web_page`, and on native engine projects it
keeps screenshot and input tools on verification steps. A game verification step passes only
with real play evidence. A file that exists does not count, and neither does a preview that
only rendered the page:

- **A preview counts as a played take** when an input (key, click or type) worked and a later
  `state` action returned the game's state. If the take also read the state before the input,
  the later state must differ, so input the game ignored is not play. A page without
  `window.__coworkGame.state()` cannot prove a take this way; use the `browser_*` tools.
- **A preview stands in for browser inspection** on a game step only when it sent at least one
  key action that worked.
- **Browser input calls** (`browser_press`, `browser_click`, `browser_type`, `browser_fill`)
  that did not fail count as play; the browser checklist checks the rest.

`preview_web_page` has two read-only actions for games:

- **`key`** presses one allow-listed key (arrows, Space, Enter, Escape, Shift, Control, Alt, Tab,
  letters and digits). Use `hold_ms` to hold it, up to 3 seconds. The events are synthetic.
- **`state`** reads `window.__coworkGame.state()` when the page defines it.

A preview that used keys reports partial coverage, so "sound not heard, not the target device"
lands in the task's **Not checked** list. Each call starts fresh, so the two takes are two
calls. See [Web Page Artifacts](web-page-artifacts.md#agent-checks-with-preview_web_page).

## Handoff files

The `game-md` skill keeps its notes in the workspace root, not under `.cowork/`:

- **`NEXT.md`:** the last verified take, launch and controls, what to try first, the last good
  build, paid generation so far (copied from CoWork's list) and the next change. CoWork's own
  code only reads the file's date and names it in the prompt; it never reads its content.
- **`evidence/run.md`:** inputs, states and the first difference for each take.
- **`build/playable/`** and **`build/previous/`:** only for single-file HTML games built from an
  empty folder.

The bundled **Playable Game Loop** skill (`game-md`) walks through a build, two takes and the
handoff. The game development pack points to it. See [Plugin Packs](plugin-packs.md).

## Not in this version

- No running spend total and no per-game budget.
- No setting for an unattended paid budget yet, so unattended runs cannot spend on calls without
  a listed price.
- No `cowork` CLI command and no `/game` shortcut.
- Trusted (real) key input in previews.

## Verification

| Area | Status | Proof |
| --- | --- | --- |
| Template, field parsing, renamed labels and old aliases | Implemented | `src/shared/__tests__/game-brief.test.ts` |
| Game task text signals | Implemented | `src/shared/__tests__/game-task-signals.test.ts` |
| `kit:.cowork/GAME.md` Memory used refs | Implemented | `src/shared/__tests__/memory-used.test.ts` |
| Kit contract and the one path | Implemented | `src/electron/context/__tests__/kit-section-owned.test.ts` |
| Confined reads, symlink refusal, 64 KB cap, NEXT.md date only | Implemented | `src/electron/context/__tests__/game-brief-file.test.ts`, `src/electron/utils/__tests__/confined-file.test.ts` |
| Lint, optional-file status, seeding | Implemented | `src/electron/context/__tests__/kit-parser-linter.test.ts`, `src/electron/context/__tests__/kit-status.test.ts`, `src/electron/context/__tests__/kit-seed-content.test.ts`, `src/electron/context/__tests__/kit-lint-cli.test.ts` |
| Seeding only at `.cowork/GAME.md`; browser kit methods | Implemented | `src/electron/ipc/__tests__/memory-ipc-validation.test.ts`, `src/host/services/__tests__/browser-kit-methods.test.ts` |
| Prompt section, header first, budget and drop order | Implemented | `src/electron/memory/__tests__/WorkspaceGameBrief.test.ts`, `src/electron/agent/content/__tests__/memory-prompt-budget.test.ts` |
| Activation that only turns on | Implemented | `src/electron/agent/game/__tests__/game-activation.test.ts`, `src/electron/agent/__tests__/executor-game-activation.test.ts` |
| Gate held across registry rebuilds and into sub-agents; receipts on failure and cancel; blocked receipts | Implemented | `src/electron/agent/__tests__/executor-game-spend-latch.test.ts`, `src/electron/agent/tools/__tests__/registry-game-spend-gate.test.ts` |
| No double injection through recall | Implemented | `src/electron/agent/__tests__/executor-memory-prompt-surfaces.test.ts`, `src/electron/agent/__tests__/executor-pinned-context-blocks.test.ts` |
| Play evidence and step tools | Implemented | `src/electron/agent/__tests__/executor-game-guidance.test.ts`, `src/electron/agent/__tests__/executor-step-failures.test.ts`, `src/electron/agent/__tests__/executor-tool-allowlist.test.ts` |
| `preview_web_page` key and state actions | Implemented | `src/electron/agent/tools/__tests__/web-preview-tools.test.ts` |
| Paid generation gate, receipts and footer | Implemented | `src/electron/agent/tools/__tests__/game-spend-gate.test.ts`, `src/electron/agent/tools/__tests__/registry-game-spend-gate.test.ts` |
| Approval on write | Implemented | `src/electron/security/__tests__/access-profile-paths.test.ts`, `src/electron/agent/runtime/__tests__/PermissionEngine.game-brief.test.ts` |
| Bundled skill and pack | Implemented | `tests/game-md-skill.test.ts`, `src/electron/extensions/__tests__/game-development-plugin-pack-manifest.test.ts` |
| Game brief row, `game` badge, refresh on return | Implemented | `src/renderer/components/memory/__tests__/WorkspaceKitPanel.test.tsx` |
| Game brief receipt in Memory used | Implemented | `src/renderer/components/memory/__tests__/MemoryUsedAffordance.test.tsx` |
| Timing of `requestAnimationFrame` in the hidden preview window | Manual check | Run a key take in `npm run dev` |
