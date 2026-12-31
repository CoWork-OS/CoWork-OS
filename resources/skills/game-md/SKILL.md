---
name: game-md
description: "Turn a game idea into something playable, check it with two recorded takes, fix one cause at a time, and keep a game brief (.cowork/GAME.md) and handoff notes, spending $0 by default."
version: "1.0.0"
metadata:
  author: CoWork OS Contributors <info@coworkosapp.com>
---

# Playable Game Loop

## Purpose

A game is only finished enough to judge when someone can play it. This skill keeps the work in that state: build the smallest thing that can be played, play it twice from the same start, change one cause at a time, and write down what happened so the next session does not start from memory.

The game brief lives at `.cowork/GAME.md`. It holds facts (engine, launch route, controls, the core loop, the two-take check and house limits), not a design document. CoWork OS reads it on game tasks; saving changes to it asks the user.

## When to use

- A new idea should become playable quickly ("build the smallest playable version of…").
- A game exists but feels wrong and needs a diagnosis with before and after takes.
- A game jam entry or a small prototype is being started.
- The user wants a game brief set up, checked or followed.

Hand off instead for engine API questions (unity-development, unreal-development, the Game Development pack), frame-rate work (game-performance) and 3D models (meshy-3d). Playable ads, app usability tests, game theory and sports results are out of scope.

## Fallback ladder

Use the first rung that works for the build, and say in the reply which rung each take used.

1. **One HTML file**: `preview_web_page` once per take, with a `state` action, then `key` actions (`hold_ms` for held keys), then a closing `state` action that reads `window.__coworkGame.state()`. CoWork OS counts a take as played only when the closing state is readable and differs from the opening one.
2. **Several web files**: a static server bound to 127.0.0.1, played with the `browser_*` tools.
3. **Engine project**: the engine's own launch or scripted (headless) mode through `run_command`, when shell access is allowed; computer use when it is not.
4. **Nothing above works**: numbered manual steps for the user, marked "not machine-checked".

Scripted key events are synthetic. They do not prove how the game sounds, how it feels on the target device or how it reacts to inputs nobody tried; list those under what was not checked.

## Spend rules

- Spending starts at $0. Propose a paid call only with the service, model, inputs, worst-case price and a keep-or-reject test.
- When a person can answer, CoWork OS asks before every paid generation call in a game workspace, and one approval covers one call. Saved "always allow" rules do not answer these asks.
- Helper sub-agents of a game task inherit the same check. When no one can answer (for example a scheduled routine, a headless or `cowork run` task, or a helper sub-agent), a call with a listed price may run without asking if it fits that vendor's per-task limit; CoWork OS records it with the listed price. A call with no listed price, or one over the limit, is refused rather than queued. Run such a task interactively or ask the user.
- The Paid generation ceiling in GAME.md is a note for people. CoWork OS's gate never reads it, and it never approves a call.
- A timed-out or unclear job is checked, never sent again. Paid generation never goes through shell, code or raw HTTP. Keys and signed links never go into files.

## References index

| File | What it holds |
| --- | --- |
| `references/brief-template.md` | The default `.cowork/GAME.md`, exactly as CoWork OS creates it |
| `references/two-takes.md` | How to run and compare two takes, and the `__coworkGame` hook |
| `references/handoff.md` | Shapes for `NEXT.md` and `evidence/run.md` |
| `references/diagnose.md` | Common symptoms, the first thing to check and a cheap local test |
| `references/door-exercise.md` | A starter exercise for an empty project, with a geometry check for `monty_run` |
| `references/paid-generation.md` | CoWork OS's paid generation paths and what the gate cannot see |
