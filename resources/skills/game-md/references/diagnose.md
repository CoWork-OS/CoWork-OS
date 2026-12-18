# Diagnose

Start from what the player notices, check the most likely cause first, and confirm it with a test that costs nothing and runs locally. Change one cause per pass, and keep the last good build launchable while you do.

| Symptom | Check first | Cheap local test |
| --- | --- | --- |
| Two takes with different inputs end the same way | Whether input reaches the game at all: focus, key names, the listener target | Read `state()` right after the first key action. If nothing changed, fix input before anything else. |
| The jump feels floaty | Gravity, time to the top of the arc, and whether falling uses the same gravity as rising | Log height every frame for one jump. Try stronger gravity on the way down and compare two takes. |
| Controls feel late | Smoothing or easing on movement, input read once per fixed step, animation that must finish first | Log the time from key down to the first change in position. Remove the smoothing for one take. |
| The player passes through walls when moving fast | Distance moved per frame against the thickness of the wall and the player | Run the same take at a low and a high frame rate. Split large steps into smaller ones or sweep the collider. |
| A sound or effect repeats or piles up | An event fired every frame while a condition holds, instead of once when it changes | Count the event during one take. It should match the number of times it happened. |
| A miss feels unfair | Whether the hazard was readable before it hit, and how much warning time there was | Slow the take, read the state just before the hit, and check that something visible changed first. |
| Recovery takes too long | Time from a miss to the player having control again | Time the Retry run. Cut menus or fades between the miss and the next try. |
| Players miss the goal or the exit | Contrast, placement, what is in view when the player arrives | Do one take with no hint text. Make the goal brighter or move it into the arrival view, then retake. |
| The world looks the wrong size | Camera height, field of view, and a known-size object in view | Put a plain door and a person-sized block in the scene and compare against a reference. |
| Motion stutters though stills look fine | Frame time spikes: loading during play, shader compile, too many objects updating | Play the same route twice with timing on. Switch off one group of objects at a time to find the spike. |
| The camera shakes or lags | Update order between player and camera, mixed fixed and variable steps | Move the camera update after the player's final position for one take. |
| It runs here but not on another machine | Absolute paths, file name case, files left out of the build, network access | Copy the build to a fresh folder, turn off the network, and launch it from the route in the brief. |

## When a fix does not hold

- If the same failure appears twice in a row after two different fixes, stop changing the game. Build a smaller scene that shows only the failure and work there.
- If a change makes something else worse, go back to the last good build and try a smaller change.
- If the cause is outside the build (the device, a driver, a store page), write it down in NEXT.md and say so in the reply instead of patching around it.
