# Door exercise

A starter for an empty project, or a warm-up before a bigger scene. A hinged door is small, everyone knows how one should behave, and getting it right touches input, motion, collision, feedback and recovery at once. If the game already has an interaction of its own, use that instead and keep the same steps.

## Setup (our numbers)

Work in metres, seen from above:

- the wall lies on the line y = 0 and has a gap from x = 0 to x = 1.0;
- the hinge sits at the origin, and the shut door lies across the gap, its latch end at (1.0, 0);
- the door is 0.05 m thick;
- the player is a circle of radius 0.3 m, starting in a corridor on the y < 0 side;
- the door opens towards y > 0, turning 90 degrees about the hinge.

If the engine uses other units, convert all of these once at the start rather than per object.

## Build it plain first

1. Two rooms, the wall, the gap and a flat box for the door. No art, no sound files. A top-down camera is enough; add the game's real camera once the top view behaves.
2. Make the door a child of a pivot placed at the hinge. The visible box and its collider share one transform, so what the player sees is what blocks them.
3. One deliberate input (the E key, or a button on screen) opens and shuts the door, and only when the player is close. Being close may show a prompt; it never moves the player.
4. Drive the swing from elapsed time, not from frame count. Ignore presses while the door is moving and ignore key repeat.
5. Before each swing step, test the door against the player. If the step would overlap the player, stop short and let the player step back and try again. Never let the door push through or snap past the player between frames.
6. When the door reaches the shut position, raise one "latched" event. That single event plays the click and changes something visible, so the test still reads with sound off. Standing still, holding the key or a blocked swing must not replay it.

## Takes for the brief

- Start: player in the corridor, facing the shut door, 1.5 m back.
- Run A: walk up, press E, wait for the door to open, walk through.
- Run B: walk up, press E, step into the swing; the door must stop, not pass through.
- Retry run: back off after the blocked swing, press E again, walk through.
- Send back if: the player can pass a shut door, the door passes through the player, or the latch sound plays more than once per close.

Run each take at a low and a high frame rate if the engine allows it.

## Geometry check

Paste this block into `monty_run` as `code`. It uses plain arithmetic with fixed cosine and sine values for 0, 45 and 90 degrees, imports nothing and runs well inside Monty's default limits. Every check should report `passed: true`, and the result ends with `ok: true`.

Passing proves the shape only. The real input, the engine's collision and the sound still need a take of their own.

```python
# Door check seen from above, in metres. Hinge at the origin; the wall is the line y = 0.
# The door swings from 0 degrees (shut, lying across the gap) to 90 degrees (open).
GAP = 1.0        # width of the gap, and of the door that fills it
PLAYER_R = 0.3   # player radius
HALF_T = 0.025   # half the door's thickness
REACH = PLAYER_R + HALF_T
EPS = 0.000001

# cos and sin of each test angle, written out so the check needs no imports
TRIG = {0: (1.0, 0.0), 45: (0.7071068, 0.7071068), 90: (0.0, 1.0)}

def latch(angle):
    c, s = TRIG[angle]
    return (GAP * c, GAP * s)

def gap_to_door_sq(px, py, angle):
    # squared distance from a point to the door's centre line
    lx, ly = latch(angle)
    t = (px * lx + py * ly) / (GAP * GAP)
    if t < 0.0:
        t = 0.0
    if t > 1.0:
        t = 1.0
    dx = px - t * lx
    dy = py - t * ly
    return dx * dx + dy * dy

def hits(px, py, angle):
    return gap_to_door_sq(px, py, angle) <= REACH * REACH

checks = []

def check(name, passed):
    checks.append({"name": name, "passed": passed})

for angle in [0, 45, 90]:
    lx, ly = latch(angle)
    check("latch stays one door width from the hinge at " + str(angle), abs(lx * lx + ly * ly - GAP * GAP) < EPS)

check("open door leaves room for the player", GAP - 2 * HALF_T >= 2 * PLAYER_R)
check("open door clears a player in the middle of the gap", not hits(0.5, 0.0, 90))
check("shut door blocks a player in the middle of the gap", hits(0.5, 0.0, 0))
check("shut door leaves a player waiting in the hallway alone", not hits(0.5, -0.45, 0))
check("half-open door reaches a player beside the hinge", hits(0.2, 0.6, 45))
check("swinging door never reaches the hallway side", not hits(0.5, -0.45, 45))

ok = True
for item in checks:
    if not item["passed"]:
        ok = False

{"ok": ok, "checks": checks}
```

## After the plain door works

Keep the plain version as the reference. Art goes on top: a generated or drawn door replaces only the visible box, and keeps the tested pivot, size, collider and input. A frame or trim around the door is a good first asset to try, because it does not move. Any paid asset follows `paid-generation.md`.
