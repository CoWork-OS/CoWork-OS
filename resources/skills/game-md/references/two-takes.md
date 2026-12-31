# Two takes

A take is one short, recorded play of the build. Two takes from the same start with different inputs show whether the game responds to the player at all, and where it stops responding the way the brief says it should.

## Before the first take

1. Read the Two takes section of `.cowork/GAME.md`. Start is where both takes begin, Run A and Run B are the two input sequences, Retry run is a take that misses on purpose and recovers, and Send back if names the result that fails the check.
2. If the brief has no takes yet, write two yourself and add them to your proposed brief edit:
   - Run A: the straight route a new player would try first.
   - Run B: a different choice at the Key choice moment, so the outcome should differ.
   - Retry run: a deliberate miss, then the recovery.
3. Launch the build from its usual route (the Launch line), not from an editor shortcut the player will never have.

## The state hook

A web build should expose one global object so a take can read the game instead of guessing from pixels:

```js
window.__coworkGame = {
  // Small, readable snapshot. Keep it under about 1,500 characters once serialized.
  state() {
    return { scene: game.scene, x: Math.round(player.x), y: Math.round(player.y), score: game.score, lives: game.lives, lastEvent: game.lastEvent };
  },
  // Optional: start again from a known seed so takes are repeatable.
  reset(seed) { startGame(seed ?? 1); },
};
```

Name values the way the brief names them (score, lives, door open or shut), round numbers, and include the last notable event so a take can see that a hit or a pickup actually happened.

## Running a take

**Single HTML file.** Call `preview_web_page` once per take. Each call loads the page fresh, which gives both takes the same start. A take is an ordered list of actions, at most 20:

```json
{
  "path": "index.html",
  "actions": [
    { "type": "wait", "ms": 300 },
    { "type": "state" },
    { "type": "key", "key": "ArrowRight", "hold_ms": 600 },
    { "type": "key", "key": "Space" },
    { "type": "wait", "ms": 400 },
    { "type": "state" }
  ]
}
```

Use `hold_ms` for movement and charged actions, short presses for taps, and finish with `state`. Read `state` once before the first key as well: CoWork OS counts a take as played only when a state read after the input returns the game's state and, when there was an earlier read, that state changed. A page without `window.__coworkGame.state()` cannot prove a take this way, so add the hook or use the `browser_*` tools. A `state` action in the middle is also useful just before the Key choice.

**Several web files.** Start a static file server bound to 127.0.0.1, then drive the page with the `browser_*` tools (navigate, press, click, read). Stop the server when the takes are done.

**Engine builds.** Prefer the engine's scripted or headless mode, run through `run_command` when shell access is allowed, with input replayed from a file or a test scene. If the engine cannot be scripted, use computer use against the running game. Say which one you used.

**By hand.** When nothing can be driven, give the user numbered steps for each take and mark the result "not machine-checked".

## Comparing

Write both takes side by side in `evidence/run.md`:

- the inputs, in order;
- the state read at the end (and at any midpoint);
- whether Send back if was triggered.

Then name the **first** point where the takes differ, or the first point where one of them departs from what the brief expects. Fix that before anything later in the run: later problems often come from it.

Two takes that end identically despite different inputs mean the choice is not reaching the game. That is the first bug.

## What a take does not prove

Scripted key events are synthetic and run in a hidden window. A take does not show how the game sounds, how it feels at the target frame rate on the target device, or how it handles inputs nobody tried. List those under what was not checked instead of implying they passed.
