---
title: CoWork OS vs Hermes Agent
description: A comparison of Hermes Agent and CoWork OS for desktop, recurring work, and multi-agent workflows.
---

# CoWork OS vs Hermes Agent

Hermes Agent shares sessions, settings, skills, and memory across its native desktop app, terminal interfaces, and gateway. CoWork OS combines a desktop workspace for documents, coding, and browser work with a CLI, a Node daemon, and paired browser access. [Hermes Desktop](https://hermes-agent.nousresearch.com/docs/user-guide/desktop) · [CoWork remote access](../remote-access.md)

| Workflow | Hermes Agent | CoWork OS |
| --- | --- | --- |
| Keep work running with Desktop closed | The gateway owns execution. Authorized clients can return to the same session. [Hermes sessions](https://hermes-agent.nousresearch.com/docs/user-guide/sessions) | A configured Node host owns its schedules. For the unread inbox brief, a paired browser can approve the Google Chat delivery and inspect its receipt. [Always-on inbox brief](../always-on-inbox-brief.md) |
| Verify a persistent goal | `/goal` continues across turns. Explicit completion gates can run before the goal judge. [Hermes goals](https://hermes-agent.nousresearch.com/docs/user-guide/features/goals) | `/goal` records command results, workspace artifact checks, and application readbacks. It shows unmet criteria when the goal pauses. [Goal completion](../message-box-shortcuts.md#persistent-goal-completion) |
| Reuse a successful procedure | `/learn` and the skill tools build reusable procedures. [Hermes skills](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills) | A completed desktop task can become an editable workspace skill. Approval publishes a slash shortcut, with version history and restoration. [Save as skill](../message-box-shortcuts.md#save-as-skill) |
| Hand work between agents | Kanban coordinates dependencies, worker attempts, and reviews across named profiles. [Hermes Kanban](https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban) | Mission Board starts an assigned work item after an optional same-workspace prerequisite and sends the evidence to a separate read-only reviewer. [Mission Board](../mission-control.md#start-work-from-the-board) |

Choose Hermes if you want named profiles, a long-lived gateway, and Kanban coordination across agents. Choose CoWork OS if you want to inspect tasks, approvals, and workspace files alongside the work itself. Both projects support multiple model providers. [Hermes providers](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/integrations/providers.md) · [CoWork providers](../providers.md)

If you already use Hermes, CoWork can preview and import parts of your existing setup. [Migrating from Hermes](../migrating-from-hermes.md)

_Last reviewed on 2026-11-28. CoWork OS is not affiliated with Hermes Agent._
