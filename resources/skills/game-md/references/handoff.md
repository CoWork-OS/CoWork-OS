# Handoff notes

Two small files let the next session (or the next person) continue without rereading the conversation. Write them from what you observed. Anything you did not verify is marked as such.

## NEXT.md (workspace root)

Keep it short enough to read in a minute. Replace it each session rather than appending.

```markdown
# Next

- Build: <path or command that launches the current build>
- Controls: <keys or buttons, one line>
- Try first: <the one thing a new player should do>
- Last verified: <what was played, how (scripted, browser, by hand) and when>
- Known problem: <symptom, the input or camera sequence that shows it, or "none seen">
- Last good build: <path, tag or commit that still launches> and how to go back to it
- Paid work: <calls approved or run this session with their listed price, and anything still pending>
- Open jobs: <vendor job or task ids still running; ids only, never links or keys>
- Next change: <one change, and the result that would show it was worth keeping>
```

When you pick up someone else's NEXT.md, launch the build and replay its shortest take before changing anything. A note that something works is not a substitute for seeing it work.

## evidence/run.md

One file per session (overwrite or date it). It records how the build was checked.

```markdown
# Run <date>

- Build: <path or commit>
- Launched with: <command or file>
- Checked with: <preview_web_page | browser on 127.0.0.1 | engine scripted mode | computer use | by hand (not machine-checked)>
- Device and window: <what the run used, if known>

## Take A
Inputs: <ordered list>
State at end: <the state snapshot or what was seen>

## Take B
Inputs: <ordered list>
State at end: <…>

## Retry run
Inputs: <…>
Recovered: <yes or no, and how soon the player was back in control>

## First difference
<the earliest point where the takes, or a take and the brief, disagree>

## Not checked
<sound, real device timing, untried inputs, anything else>
```

## Where builds go

Keep the launchable build where the Launch line in the brief points. Before a risky change, copy the current working build aside (for example `build/previous/`) so Keep playable always names something that starts. Private records such as vendor job ids belong in NEXT.md or a private folder that is never shipped with the game.
