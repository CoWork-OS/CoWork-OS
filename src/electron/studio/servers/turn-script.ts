/**
 * The fixed scripts that check a program on a server, prepare a turn and start it. Values reach
 * them as arguments or as JSON on standard input, never as code.
 *
 * The program is the one the person installed, with the sign-in they made themselves. Nothing
 * here opens a file of that sign-in. API keys and tokens in the server's environment are taken
 * out before the program starts, so a turn uses exactly the account that was chosen.
 */
import { shellQuote } from "../../gpu-machines/ssh";
import type { StudioServerAccess, StudioServerProgram } from "../../../shared/studio";

/** Marks our own lines, since a login script on the server may print something as well. */
export const REPLY_MARK = "@studio ";

/**
 * Starts python with the PATH of a login shell, because that is where people set it up for
 * programs like these. `$base` comes from `machineScript`; $1 is the python script.
 */
export const RUN_PYTHON = `
script="$1"; login="$2"; shift 2
if [ "$login" = login ]; then
  found=$(timeout 20 bash -lc 'printf "\\n@path %s\\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^@path //p' | tail -n 1)
  PATH="\${found:-$PATH}"
fi
command -v python3 >/dev/null 2>&1 || PATH="$PATH:/usr/local/bin:/usr/bin:/bin"
export PATH
command -v python3 >/dev/null 2>&1 || { echo '${REPLY_MARK}{"ok":false,"t":"fatal","problem":"python"}'; exit 0; }
exec python3 -I -u -c "$script" "$base" "$@"
`;

const COMMON = String.raw`
import glob, json, os, re, shutil, signal, subprocess, sys, time

HOME = os.path.expanduser("~")
CONFIG = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME"}
KEYS = re.compile(
    r"^(ANTHROPIC_|OPENAI_|CLAUDE_CODE_USE_)"
    r"|^(CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_CLIENT_KEY|CLAUDE_CODE_CLIENT_KEY_PASSPHRASE"
    r"|CODEX_API_KEY|CODEX_ACCESS_TOKEN|AWS_BEARER_TOKEN_BEDROCK|CLAUDECODE)$")


def reply(data):
    sys.stdout.write("${REPLY_MARK}" + json.dumps(data) + "\n")
    sys.stdout.flush()


def environment(program, config, first=()):
    env = dict((key, value) for key, value in os.environ.items() if not KEYS.match(key))
    env.pop("CLAUDE_CONFIG_DIR", None)
    env.pop("CODEX_HOME", None)
    if config:
        env[CONFIG[program]] = os.path.join(HOME, config)
    # Where the installers of both programs put them, for servers whose login shell lacks it.
    places = [os.path.join(HOME, place) for place in (
        ".local/bin", ".claude/local", ".codex/bin", ".npm-global/bin", ".bun/bin", "bin")]
    places += sorted(glob.glob(os.path.join(HOME, ".nvm/versions/node/*/bin")), reverse=True)
    path = list(first) + env.get("PATH", "").split(os.pathsep) + places
    env["PATH"] = os.pathsep.join(place for place in path if place)
    # CoWork OS never makes the person's program update itself in the middle of a turn.
    env["DISABLE_AUTOUPDATER"] = "1"
    return env
`;

/** Arguments: base folder, program, config folder. Prints only what the window shows. */
export const CHECK_PROGRAM = String.raw`${COMMON}
program, config = sys.argv[2], sys.argv[3]
env = environment(program, config)
found = shutil.which(program, path=env["PATH"])


def ask(*args):
    try:
        result = subprocess.run([found] + list(args), env=env, cwd=HOME, timeout=40,
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE)
        return result.returncode, result.stdout.decode("utf-8", "replace"), \
            result.stderr.decode("utf-8", "replace")
    except (OSError, subprocess.SubprocessError):
        return None, "", ""


if config and not os.path.isdir(os.path.join(HOME, config)) and found:
    # Asking the program would create the folder; without it there is no sign-in either.
    env.pop(CONFIG[program], None)
    code, out, err = ask("--version")
    reply({"ok": True, "installed": True, "version": (out or err)[:200], "signedIn": False})
elif not found:
    reply({"ok": True, "installed": False})
else:
    code, out, err = ask("--version")
    data = {"ok": True, "installed": True, "version": (out or err)[:200]}
    if program == "claude":
        code, out, err = ask("auth", "status", "--json")
        try:
            status = json.loads(out)
            data["signedIn"] = status.get("loggedIn") is True
            # Names, addresses and organizations in the answer stay on the server.
            data["method"] = str(status.get("authMethod") or "")[:40]
            data["plan"] = str(status.get("subscriptionType") or "")[:40]
        except ValueError:
            pass
    else:
        code, out, err = ask("login", "status")
        text = (out + "\n" + err).lower()
        if "not logged in" in text:
            data["signedIn"] = False
        elif code == 0 and "logged in" in text:
            data["signedIn"] = True
            data["method"] = "chatgpt" if "chatgpt" in text else \
                "api_key" if "api key" in text else ""
    reply(data)
`;

/**
 * Argument: base folder. Standard input: a `TurnPlan`. Writes everything the turn needs into the
 * seat's own folder, readable by this user only, and says where it is.
 */
export const PREPARE_TURN = String.raw`${COMMON}
os.umask(0o077)
base = sys.argv[1]
plan = json.loads(sys.stdin.buffer.read().decode("utf-8"))
for name in ("seat", "turn"):
    if not re.match(r"^[A-Za-z0-9-]{1,64}$", plan[name]):
        reply({"ok": False, "problem": "id"})
        sys.exit(0)
seat = os.path.join(base, ".cowork", "studio", plan["seat"])
turn = os.path.join(seat, "turns", plan["turn"])


def write(path, text, mode=0o600):
    draft = path + ".new"
    fd = os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "wb") as handle:
        handle.write(text.encode("utf-8", "replace"))
    os.chmod(draft, mode)
    os.rename(draft, path)


def prepare():
    folder = os.path.join(HOME if plan["home"] else base, plan["folder"])
    os.makedirs(folder, 0o755, exist_ok=True)
    env = environment(plan["program"], plan["config"])
    if not shutil.which(plan["program"], path=env["PATH"]):
        return {"ok": False, "problem": "not_installed"}
    for place in ("bin", "turns"):
        os.makedirs(os.path.join(seat, place), exist_ok=True)
    # Old turns were read long ago; "closed" is written once CoWork OS has all of them.
    for old in glob.glob(os.path.join(seat, "turns", "*", "closed")):
        if time.time() - os.stat(old).st_mtime > 14 * 86400:
            shutil.rmtree(os.path.dirname(old), ignore_errors=True)
    for box in ("requests", "taken", "answers", "late"):
        os.makedirs(os.path.join(turn, "mail", box))
    command = os.path.join(seat, "bin", "studio")
    write(command + ".py", plan["command"])
    write(command, plan["wrapper"], 0o700)
    write(os.path.join(seat, "bin", "launch.py"), plan["launcher"])
    places = {"@STUDIO@": command, "@MAIL@": os.path.join(turn, "mail")}

    def fill(text):
        for name, place in places.items():
            text = text.replace(name, place)
        return text

    write(os.path.join(turn, "prompt.txt"), plan["prompt"] + fill(plan["note"]))
    write(os.path.join(turn, "launch.json"), json.dumps({
        "program": plan["program"], "config": plan["config"], "folder": folder,
        "args": [fill(word) for word in plan["args"]]}))
    write(os.path.join(seat, "seat.json"), json.dumps({
        "turn": plan["turn"], "pass": plan["pass"], "grace": plan["grace"], "folder": folder}))
    return {"ok": True, "launcher": os.path.join(seat, "bin", "launch.py"), "turn": turn}


try:
    reply(prepare())
except OSError as error:
    reply({"ok": False, "problem": "disk", "detail": str(error.strerror or error)[:200]})
`;

/**
 * Runs as the job. It becomes the program, so the job's end is the program's end. Output goes to
 * files, one for events and one for complaints, that are read from there over any connection.
 */
export const LAUNCH_TURN = String.raw`${COMMON}
turn = sys.argv[1]
os.umask(0o077)
with open(os.path.join(turn, "launch.json")) as handle:
    plan = json.load(handle)
events = os.open(os.path.join(turn, "events.jsonl"), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
errors = os.open(os.path.join(turn, "stderr.log"), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
prompt = os.open(os.path.join(turn, "prompt.txt"), os.O_RDONLY)
for source, target in ((prompt, 0), (events, 1), (errors, 2)):
    os.dup2(source, target)
seat_bin = os.path.dirname(os.path.abspath(__file__))
env = environment(plan["program"], plan["config"], [seat_bin])
if plan["program"] == "claude":
    # A command may wait for a message longer than the two minutes the program allows by default.
    env.setdefault("BASH_DEFAULT_TIMEOUT_MS", "330000")
found = shutil.which(plan["program"], path=env["PATH"])
if not found:
    sys.stderr.write("cowork: not installed\n")
    sys.exit(127)
try:
    os.chdir(plan["folder"])
except OSError:
    sys.stderr.write("cowork: no folder\n")
    sys.exit(97)
# A shell starts background programs deaf to this signal, which is how a turn is ended properly.
signal.signal(signal.SIGINT, signal.SIG_DFL)
with open(os.path.join(turn, "pid"), "w") as handle:
    handle.write(str(os.getpid()))
# Stop can arrive after preparation but before the job directory exists. Publish
# our pid first, so a later interrupt can still reach us after this check.
if os.path.exists(os.path.join(turn, "stopped")):
    sys.exit(130)
os.execve(found, [plan["program"]] + plan["args"], env)
`;

/** The job's command: starts the launcher that was prepared. */
export function launchCommand(launcher: string, turnFolder: string): string {
  return `exec python3 -I ${shellQuote(launcher)} ${shellQuote(turnFolder)}`;
}

/**
 * Asks the program to end its turn, as Ctrl+C does, so that it saves the conversation. Arguments:
 * job, seat, turn. The caller ends it the hard way when it is still there afterwards.
 */
export const INTERRUPT_TURN = `
job="$base/.cowork/jobs/$1"; turn="$base/.cowork/studio/$2/turns/$3"
if [ -f "$job/exit" ]; then echo ended; exit 0; fi
if [ -d "$turn" ]; then : >"$turn/stopped" || exit 1; fi
if [ ! -d "$job" ]; then echo missing; exit 0; fi
if [ -f "$job/exit" ]; then echo ended; exit 0; fi
if [ "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)" != "$(cat "$job/boot" 2>/dev/null)" ]; then echo ended; exit 0; fi
: >"$job/stopped"
if [ -s "$turn/pid" ]; then kill -INT "$(cat "$turn/pid")" 2>/dev/null; fi
for _ in $(seq 1 "$4"); do
  if [ -f "$job/exit" ]; then echo ended; exit 0; fi
  sleep 1
done
echo running
`;

/** What the server gets to prepare a turn; the prompt never becomes an argument. */
export interface TurnPlan {
  seat: string;
  turn: string;
  program: StudioServerProgram;
  /** Below the home folder; empty for the program's own default. */
  config: string;
  folder: string;
  /** The folder is below the home folder, else below the machine's base folder. */
  home: boolean;
  args: string[];
  prompt: string;
  note: string;
  pass: string;
  /** Seconds the studio command waits for a connection. */
  grace: number;
  command: string;
  wrapper: string;
  launcher: string;
}

/**
 * The program's arguments. "edit" changes files in the film's folder and uses the studio
 * command; everything else the program refuses by itself, since nobody is there to ask.
 */
export function turnArguments(input: {
  program: StudioServerProgram;
  access: StudioServerAccess;
  model?: string;
  sessionId?: string;
}): string[] {
  const full = input.access === "full";
  if (input.program === "claude") {
    return [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      full ? "bypassPermissions" : "acceptEdits",
      ...(full
        ? []
        : [
            "--allowedTools",
            "Bash(studio *),Bash(@STUDIO@ *)",
            // Hooks and servers in the film's folder run without a question in this mode, and
            // another agent could have written them there. The person's own settings still count.
            "--setting-sources",
            "user",
            "--strict-mcp-config",
          ]),
      ...(input.model ? ["--model", input.model] : []),
      ...(input.sessionId ? ["--resume", input.sessionId] : []),
    ];
  }
  return [
    "exec",
    "--json",
    // These stand before "resume", where they also replace what the conversation began with.
    "--sandbox",
    full ? "danger-full-access" : "workspace-write",
    // The film's folder on a server is seldom a Git repository.
    "--skip-git-repo-check",
    // The mailbox of the studio command lies outside the film's folder.
    ...(full ? [] : ["--add-dir", "@MAIL@"]),
    ...(input.model ? ["--model", input.model] : []),
    ...(input.sessionId ? ["resume", input.sessionId, "-"] : ["-"]),
  ];
}
