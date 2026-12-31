// Stand-ins for the live check of the Studio: a "GPU machine" that is a folder on this computer,
// reached through a program called ssh, with four pretend graphics cards and pretend coding
// agents, and a film whose frames a small Python script draws. Nothing leaves this computer.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

/** Draws one landscape per frame with nothing but Python's own modules. */
export const RENDER_PY = String.raw`#!/usr/bin/env python3
"""Draws the frames of one shot. Frames that exist are skipped, so a stopped render goes on.

usage: render.py SHOT FIRST LAST FOLDER [SECONDS_PER_FRAME]
"""
import math, os, struct, sys, time, zlib

LOOKS = {
    "s1": ((18, 24, 58), (240, 128, 84), (255, 214, 150), 0.62),
    "s2": ((40, 78, 122), (236, 178, 132), (255, 236, 190), 0.50),
    "s3": ((86, 140, 178), (216, 214, 196), (255, 250, 226), 0.32),
    "s4": ((24, 44, 62), (118, 150, 150), (222, 236, 226), 0.38),
    "s5": ((62, 26, 52), (226, 92, 62), (255, 190, 110), 0.66),
    "s6": ((6, 9, 24), (32, 46, 88), (226, 232, 255), 0.24),
}
W, H = 480, 270

def mix(a, b, t):
    return tuple(int(x + (y - x) * t) for x, y in zip(a, b))

def picture(shot, frame):
    top, low, sun, height = LOOKS.get(shot, LOOKS["s1"])
    drift = frame * 0.9
    ridges = []
    for layer in range(4):
        base = 0.60 + layer * 0.095
        ridges.append([H * (base - 0.075 * math.sin((x + drift * (layer + 1) * 0.6) / (92 - layer * 17) + layer * 1.9)
                            - 0.032 * math.sin((x + drift * (layer + 1) * 0.6) / (31 - layer * 4) + layer)) for x in range(W)])
    cx, cy, r = W * (0.34 + 0.0012 * frame), H * height, 21
    rows = []
    for y in range(H):
        sky = mix(top, low, min(1, y / (H * 0.68)) ** 1.3)
        row = bytearray(b"\0")
        for x in range(W):
            colour = sky
            for layer in range(3, -1, -1):
                if y > ridges[layer][x]:
                    colour = mix(low, top, 0.42 + layer * 0.19)
                    colour = mix(colour, (6, 7, 14), 0.10 + layer * 0.17)
                    break
            else:
                d = math.hypot(x - cx, y - cy)
                if d < r:
                    colour = sun
                elif d < r * 5:
                    colour = mix(sky, sun, (1 - d / (r * 5)) ** 2 * 0.75)
            row += bytes(colour)
        rows.append(bytes(row))
    return b"".join(rows)

def png(raw):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))

def main():
    shot, first, last, folder = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    pause = float(sys.argv[5]) if len(sys.argv) > 5 else 0
    os.makedirs(folder, exist_ok=True)
    for frame in range(first, last + 1):
        name = os.path.join(folder, "%04d.png" % frame)
        if os.path.exists(name) and os.path.getsize(name) > 0:
            continue
        part = name + ".tmp"
        with open(part, "wb") as file:
            file.write(png(picture(shot, frame)))
        os.replace(part, name)
        print("%s frame %d of %d saved" % (shot, frame, last), flush=True)
        time.sleep(pause)

main()
`;

// Runs the last argument with a folder of the "machine" as the home folder, as sshd would.
const SSH = String.raw`#!/bin/bash
here="$(cd "$(dirname "$0")" && pwd)"
while [ $# -gt 0 ] && [ "$1" != "--" ]; do
  if [ "$1" = "-G" ]; then printf 'hostname 127.0.0.1\nport 22\n'; exit 0; fi
  shift
done
machine="$here/../machines/$2"
if [ ! -d "$machine" ] || [ -e "$machine/off" ]; then
  echo "ssh: connect to host $2 port 22: Connection refused" >&2; exit 255
fi
cd "$machine/home" || exit 255
exec env -i HOME="$machine/home" LANG=en_US.UTF-8 PATH="$machine/bin:$PATH" bash -c "$3"
`;

const NVIDIA_SMI = String.raw`#!/usr/bin/env python3
import math, os, time
if os.path.exists(os.path.join(os.environ["HOME"], "cpu-only")):
    raise SystemExit(0)
now, busy = time.time(), os.path.exists(os.path.join(os.environ["HOME"], "busy"))
for card in range(4):
    wave = math.sin(now / 9 + card * 1.7)
    load = int(93 + 6 * wave) if busy else 0
    print("%d, NVIDIA RTX 6000 Ada Generation, 49140, %d, %d, %d, %.1f" % (
        card, 21340 + card * 410 if busy else 4, load, 71 + card + 2 * wave if busy else 34 + card, 284 + 9 * wave if busy else 22))
`;

const SETSID = `#!/usr/bin/env python3
import os, sys
try:
    os.setsid()
except OSError:
    pass
os.execvp(sys.argv[1], sys.argv[1:])
`;

// Both answer as the real programs do when they are signed in, and use the crew's own command.
const CODING_AGENT = String.raw`#!/usr/bin/env python3
import json, os, re, subprocess, sys, time
name, args = os.path.basename(sys.argv[0]), sys.argv[1:]
if args == ["--version"]:
    print("2.1.358 (Claude Code)" if name == "claude" else "codex-cli 0.170.0"); sys.exit(0)
if args[:2] == ["auth", "status"]:
    print(json.dumps({"loggedIn": True, "authMethod": "claude.ai", "subscriptionType": "max"})); sys.exit(0)
if args[:2] == ["login", "status"]:
    sys.stderr.write("Logged in using ChatGPT\n"); sys.exit(0)
prompt = sys.stdin.read()
session = "00000000-0000-4000-8000-%012d" % os.getpid()
count = 0
def out(data): print(json.dumps(data), flush=True)
def say(text):
    global count; count += 1
    if name == "claude":
        out({"type": "assistant", "session_id": session, "message": {"content": [{"type": "text", "text": text}]}})
    else:
        out({"type": "item.completed", "item": {"id": "i%d" % count, "type": "agent_message", "text": text}})
def run(command):
    global count; count += 1
    if name == "claude":
        out({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t%d" % count, "name": "Bash", "input": {"command": command}}]}})
    else:
        out({"type": "item.started", "item": {"id": "c%d" % count, "type": "command_execution", "command": command, "status": "in_progress"}})
    done = subprocess.run(["bash", "-c", command], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    text = done.stdout.decode()
    if name == "claude":
        out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t%d" % count, "is_error": done.returncode != 0, "content": text}]}})
    else:
        out({"type": "item.completed", "item": {"id": "c%d" % count, "type": "command_execution", "command": command, "aggregated_output": text, "exit_code": done.returncode, "status": "completed" if done.returncode == 0 else "failed"}})
    return text
def revision(answer):
    match = re.search(r"\brevision:?\s+([1-9][0-9]*)\b", answer, re.IGNORECASE)
    if not match:
        raise RuntimeError("The project command returned no work revision")
    return match.group(1)
if name == "claude":
    out({"type": "system", "subtype": "init", "session_id": session, "model": "default", "tools": ["Bash"]})
else:
    out({"type": "thread.started", "thread_id": session}); out({"type": "turn.started"})
if os.path.exists(os.path.join(os.environ["HOME"], "cpu-only")):
    say("Checking the chapter on the project server.")
    first = revision(run("studio status --item checks"))
    run("studio claim item:checks")
    updated = revision(run("studio item checks --revision " + first + " --status working"))
    run("printf 'Continuity check: the opening and closing dates agree.\\n' > continuity.md")
    run("studio submit continuity.md --item checks --revision " + updated + " --label 'Continuity report'")
    run("studio release item:checks")
    run("studio send @director 'The continuity report is ready for review.'")
    say("The report is in Files.")
else:
    say("I'll look at the crew's state first.")
    run("studio status")
    run("studio claim path:sound --minutes 30")
    time.sleep(1)
    run("studio send @scenes 'Wind and a low drone are cut to 0:10.00, in sound/wind.wav. Is the last frame of s6 fixed? I end the fade there.'")
    say("The sound bed is in place up to 0:10.00. I asked @scenes about the last frame.")
if name == "claude":
    out({"type": "result", "subtype": "success", "is_error": False, "session_id": session, "result": "Done.", "duration_ms": 4200, "num_turns": 3, "usage": {"input_tokens": 1200, "output_tokens": 240}})
else:
    out({"type": "turn.completed", "usage": {"input_tokens": 1200, "cached_input_tokens": 0, "output_tokens": 240}})
`;

function program(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
}

/** Makes the folder with the pretend ssh and its machines, and puts it first on the PATH. */
export function standInMachines(names) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-studio-machines-")));
  program(path.join(root, "bin", "ssh"), SSH);
  const machines = {};
  for (const name of names) {
    const folder = path.join(root, "machines", name);
    fs.mkdirSync(path.join(folder, "home"), { recursive: true });
    program(path.join(folder, "bin", "nvidia-smi"), NVIDIA_SMI);
    program(path.join(folder, "bin", "setsid"), SETSID);
    program(path.join(folder, "bin", "claude"), CODING_AGENT);
    program(path.join(folder, "bin", "codex"), CODING_AGENT);
    machines[name] = {
      home: path.join(folder, "home"),
      /** Pretend work for the cards. */
      busy: (on) => mark(path.join(folder, "home", "busy"), on),
      off: (on) => mark(path.join(folder, "off"), on),
    };
  }
  process.env.PATH = `${path.join(root, "bin")}:${process.env.PATH}`;
  return {
    machines,
    remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }),
  };
}

function mark(file, on) {
  if (on) fs.writeFileSync(file, "");
  else fs.rmSync(file, { force: true });
}

/**
 * A film as it looks in the middle of the work: two shots done, one with a gap, one half
 * rendered, two still empty.
 */
export function writeFilm(folder) {
  fs.mkdirSync(path.join(folder, "src"), { recursive: true });
  const script = path.join(folder, "src", "render.py");
  fs.writeFileSync(script, RENDER_PY);
  fs.writeFileSync(
    path.join(folder, "AGENTS.md"),
    "# First light\n\nA 12-second film of one day over the hills. Frames are drawn by `src/render.py`.\n",
  );
  const draw = (shot, first, last) =>
    execFileSync("python3", [
      script,
      shot,
      String(first),
      String(last),
      path.join(folder, "frames", shot),
    ]);
  draw("s1", 0, 47);
  draw("s2", 48, 95);
  draw("s3", 96, 143);
  for (const frame of [117, 118, 119]) {
    fs.rmSync(path.join(folder, "frames", "s3", `0${frame}.png`));
  }
  draw("s4", 144, 163);
}
