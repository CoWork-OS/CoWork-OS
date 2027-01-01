# Skill Suggestions

When you ask for the same kind of work again and again, or correct how the agent did something, CoWork OS offers what it learned as a **skill draft** in the conversation. A skill is a short set of instructions that later tasks in the project can use. Nothing is saved until you press Save.

## The card

The draft appears under the answer of the turn it came from:

- **Save this as a skill?** heads the card, followed by the skill's name and a sentence on when to use it.
- One line says why it is offered: "You asked for this 3 times." or "From your correction: “…”".
- The instructions are readable without a click. Long ones are cut to about eight lines, with **Show all** and **Show less**. Links, comments and other parts that Markdown normally hides are shown as written, because they are saved too.
- If the skill asks for values, the card lists each one with its description, choices, usual value and any other field that is saved.
- If the task read content from outside, such as a web page or an email, the card says so: "This task read content from outside. Check the steps before you save."

| Button | What it does |
| --- | --- |
| **Save** | Saves the skill in this project's `skills/` folder. The card becomes one line: "Saved “<name>”. Tasks in this project can use it." |
| **Edit** | Turns the card into three fields: Name, When to use it, and Instructions. **Save** saves your text, **Cancel** drops your changes. Unsaved changes survive new messages and switching sessions, but not a restart. |
| **Not now** | Removes the card. A similar draft is not offered again for 30 days. |

A saved or declined card stays that way after a restart. If something goes wrong, the card says so and keeps the draft. You can change or remove a saved skill in **Settings > Skills**.

## How a saved skill is used

You don't have to name a saved skill. When a request shares enough words with a skill's name and its "When to use it" sentence, the task is told about the skill, and the agent decides whether it fits. At most three are named at a time. Saved skills are not compared with the skills that come with CoWork OS, so one of those can't push yours out.

- **A new session** names the skill while it plans, and again in each step, so a step can use it even when the plan doesn't mention it. This also holds for a task that continues after a restart.
- **A follow-up message** is compared by its own words.
- **Chat mode** has no tools, so it can't use skills.

The match works on words. "Sales report from a CSV file" is found more often than "document", so name the kind of work the way you ask for it, in the language you ask in.

This goes for every skill in the project's `skills/` folder, also one that came with a cloned repository. Until the agent uses it, the task only gets its ID, name and "When to use it" sentence. Using a skill gives no extra access: the usual permissions and approvals still apply.

## When a draft is offered

A draft is offered at most once per task, only after a turn that ended successfully, and only for one of two reasons:

- **You corrected the agent.** You typed a correction in the session, in English or Turkish, and the turn after it ended well. Only words you typed count, not quoted text, attached files or messages from other agents.
  - Clear corrections always count, such as "That's not right", "You forgot to run the tests" or "Wrong folder."
  - Once the agent has answered, so do "No, please use day.month.year dates", rules such as "Next time put the totals first" or "In my reports the totals always come first", and how the result should be, such as "The totals should be at the top".
  - Plain change requests such as "Make it shorter" or "Can you put the totals first?" don't count, and neither do questions or answers such as "No, that's all". If a change should hold for later tasks too, say so: "Always put the totals first".
- **You asked for something similar at least three times.** The task that just ended and at least two earlier ones in the same project ask for a similar thing, and at least half of the tools they used are the same. Only tasks you typed count. Scheduled runs, automations, heartbeats and sub-agents never do.

No draft is offered when:

- the task is a sub-agent's, was started by an automation, or came from a shared or someone else's channel;
- memory is off for the task or the project, or you wrote `<no-memory>`;
- the project's memory privacy is strict, because a draft is a plain file in the project;
- the task already used a skill;
- a similar draft is waiting, was saved, or was declined in the last 30 days;
- a draft for repeated work was offered in this project in the last 24 hours;
- the task may not write to the project's `.cowork/skills/proposals` folder, or has no project folder;
- another program runs the session with its own model, such as an [added agent](connected-agents.md).

Drafts are written only in the desktop app, where a window can show the card. The daemon, the CLI and the app in headless mode never write one or make the extra model request, whatever the switch says.

The agent can also suggest a skill itself with its `skill_proposal` tool. That shows the same card with the line "The agent suggested this while working."

## How the draft is written

The task's own model gets one extra request after the turn has ended. It sees a short record of the whole session, also after a restart:

- what you typed, and where in the work you corrected the agent;
- the tools the agent used, under the plan step they belong to, with what each was pointed at. A call that failed is marked, with the first line of its error. In a long session some calls of each step are left out, and in a very long one some steps.

It does not see tool results, or the contents of files and pages. A script or a long text typed into a command is left out too. Passwords, keys and `<private>` text are removed first.

A draft is meant to be short. It holds only what the agent would get wrong or have to ask you again: your rules, and commands, places and formats that stay the same. One rule is enough for a skill.

The model may answer that nothing here is worth saving:

- the correction only put a fact of this one task right, such as a date or a name;
- the repeated work went right from the request alone;
- a skill already covers it. After a correction this takes a skill of your own that already has the same rule. Skills that come with CoWork OS don't count, because they can't know your rules.

The draft is also checked in code. When an answer stops before the draft is complete, which a local model sometimes does, the model is asked once more. A draft with a secret or a path in your home folder, or one that is still incomplete, is dropped. If the request fails, you see nothing and the task stays finished.

## Turn it off

**Settings > Skills > Suggest skills from my work** is on by default. When it is off, no draft is written and no extra model request is made. The agent's own `skill_proposal` tool still works.

## Safety

- **Only a click saves.** No tool, model output, remote device or invited guest can press Save. The agent's own way to save a proposal still asks you with the exact draft. See [Agent Self-Modification Gates](security/self-modification-gates.md#skill-proposals-need-the-users-approval).
- **You save what you saw.** The click names the exact text on the card. If the draft changed in the meantime, nothing is saved and the card shows the new text.
- **Nothing is overwritten.** A card always makes a new skill. If the name is taken, the skill gets a free id.
- **Text from outside can't slip in unseen.** The model that writes the draft is told that the record is data, not instructions, and characters that can't be seen are removed.

## Where it is stored

Drafts are JSON files in the project's `.cowork/skills/proposals` folder, and saved skills are in its `skills/` folder. A session that works in its own Git worktree saves to the project folder too, so tasks in other worktrees see the skill once it is in Git. Drafts that older versions wrote automatically without checked evidence stay in the folder but are never shown.

## Tests

`src/electron/agent/skills/__tests__/SkillDraftService.test.ts`, `skill-draft-triggers.test.ts` and `skill-draft-writer.test.ts` cover the rules, the writer and saving, and `src/electron/agent/__tests__/executor-skill-drafts.test.ts` the record of the work. `src/electron/ipc/__tests__/skill-draft-handlers.test.ts` covers who may decide, and `src/renderer/components/MainContent/__tests__/SkillDraftCard.test.tsx` the card. `scripts/qa/skill-drafts.mjs` tries it in the desktop app (see [Live Checks](live-checks.md)).

For saved skills, `src/electron/agent/__tests__/executor-saved-skills.test.ts` covers which requests find one, `executor-skill-routing.test.ts` the plan, the steps and follow-ups, and `scripts/qa/saved-skill-use.mjs` a session in the desktop app.
