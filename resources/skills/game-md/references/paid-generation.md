# Paid generation in a game workspace

A game workspace is one where `.cowork/GAME.md` exists or game mode is switched on. In it, CoWork OS adds a check to every paid generation call. This file lists what that check covers, what it cannot see and how to work with it.

## Paid paths CoWork OS's gate sees

| Path | Counts as paid when | Listed price |
| --- | --- | --- |
| `generate_image` | Always, because image services bill per call | None |
| `generate_video` | The provider is not local | None |
| `generate_narration_audio` | The voice provider in Settings is not local | None |
| Costed connector tools (for example Meshy) | The tool has a cost policy in CoWork OS | Yes, the policy's cost range |
| Connector tools with an unknown cost | The tool is marked as costed but has no known price | None |

## The rule

**When a person can answer the task**, every paid call above asks first. The approval card says that one approval covers one call. Saved "always allow" rules and auto-approval do not answer it, and a vendor's own per-task limit does not skip it.

**When no one can answer** (for example a scheduled routine, a headless or `cowork run` task, or a helper sub-agent):

- A call with a listed price may run without asking if it fits that vendor's per-task limit, counted the same way as any other task. CoWork OS records it with the listed price.
- A call with no listed price is refused, not queued. That covers `generate_image`, cloud `generate_video`, cloud `generate_narration_audio` and connector tools of unknown cost. The agent is told to run the task interactively or ask the user.
- A call over the vendor's limit is refused.

**The figure in GAME.md** (Paid generation ceiling) is a note for people. The gate never reads it and it never approves a call, whatever it says.

The check holds for the whole task: helper sub-agents started by a game task inherit it, and it stays on when the task's tools are rebuilt after a permission change.

Every paid call in the task, whether it ran, was declined, was blocked by a rule, was refused or failed, appears in the list CoWork OS adds under the final reply. When the task fails or is stopped, CoWork OS posts the same list as its own message.

## What the gate cannot see

- Vendor scripts or SDK calls run through `run_command` or `execute_code`.
- Requests made with `http_request` or any other raw HTTP.
- Paid connectors that have no cost policy in CoWork OS.
- Paid work done by another program or host outside this task.

These are not in the footer. Do not use them for paid generation: route the call through the tools above so the user sees it.

## Before proposing a paid call

Write a short quote first:

- service and model;
- inputs (prompt, reference files, resolution, length);
- worst-case price, or "no listed price" when there is none;
- the keep-or-reject test you will apply to the result;
- what you will do instead if the user says no (usually a placeholder shape or a synthesized sound).

Generate the part the player sees. Keep tested gameplay (sizes, pivots, collision, input) from the plain version and swap only the visuals.

## When a job stalls

- A timeout or an unclear response does not mean the job failed. Check the job's status, or list recent jobs, before doing anything else.
- Never send the same paid request again to "retry".
- Record unfinished job ids in NEXT.md. Never write links, signed URLs or keys into any file.
