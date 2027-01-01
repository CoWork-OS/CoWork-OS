/**
 * A server for tests: runs the real scripts with bash in a temporary home folder, with programs
 * that print recorded lines in place of the real ones. Nothing leaves this computer.
 */
import { execFileSync, spawn, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PassThrough } from "stream";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import type { StudioFilm, StudioProject, StudioServerAccess } from "../../../../shared/studio";
import { GpuMachineSshError, type RemoteRunner } from "../../../gpu-machines/ssh";
import type {
  FilmPort,
  StoredAccount,
  StoredSeat,
  StoredTurn,
  StudioBase,
  StudioStore,
  StudioToolCall,
  StudioToolResult,
} from "../../contracts";
import { earlierCostFromRows } from "../../store/studio-rows";
import { ServerAgentService, type ServerAgentTiming } from "../server-agent-service";
import { MachineActivity } from "../../machines/machine-activity";

const SETSID = `import os, sys
try:
    os.setsid()
except OSError:
    pass
os.execvp(sys.argv[1], sys.argv[1:])
`;

/** As much of the real one as the job runner uses: it passes signals on to all it started. */
const TIMEOUT = `import os, signal, subprocess, sys
args = [word for word in sys.argv[1:] if not word.startswith("--")]
limit, command = float(args[0].rstrip("s")), args[1:]
try:
    os.setpgid(0, 0)
except OSError:
    pass
child = subprocess.Popen(command)
def end(*_):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    os.kill(0, signal.SIGTERM)
signal.signal(signal.SIGTERM, end)
try:
    code = child.wait(limit)
    sys.exit(code if code >= 0 else 128 - code)
except subprocess.TimeoutExpired:
    end()
    child.wait()
    sys.exit(124)
`;

/**
 * Both programs. Lines of the prompt that start with "DO " say what it does; the rest is what a
 * real program would read and answer.
 */
const PROGRAM = String.raw`import json, os, signal, subprocess, sys, time
name, args = sys.argv[1], sys.argv[2:]
home = os.environ["HOME"]
config = os.environ.get("CLAUDE_CONFIG_DIR" if name == "claude" else "CODEX_HOME", "")
signed_in = os.path.exists(os.path.join(home, "signed-out")) is False
if args == ["--version"]:
    print("2.1.358 (Claude Code)" if name == "claude" else "codex-cli 0.170.0")
    sys.exit(0)
if args[:2] == ["auth", "status"]:
    print(json.dumps({"loggedIn": signed_in, "authMethod": "claude.ai", "email": "me@example.com",
                      "orgName": "Private", "subscriptionType": "max"}))
    sys.exit(0 if signed_in else 1)
if args[:2] == ["login", "status"]:
    sys.stderr.write("Logged in using ChatGPT\n" if signed_in else "Not logged in\n")
    sys.exit(0 if signed_in else 1)
prompt = sys.stdin.read()
with open(os.path.join(home, "calls.jsonl"), "a") as log:
    log.write(json.dumps({"program": name, "args": args, "config": config, "cwd": os.getcwd(),
        "keys": sorted(key for key in os.environ if key.startswith(("ANTHROPIC_", "OPENAI_", "CODEX_API"))),
        "prompt": prompt}) + "\n")
resumed = args[args.index("--resume") + 1] if "--resume" in args else \
    args[args.index("resume") + 1] if "resume" in args else None
session = resumed or "00000000-0000-4000-8000-%012d" % os.getpid()
step = 0

def out(data):
    sys.stdout.write((data if isinstance(data, str) else json.dumps(data)) + "\n")
    sys.stdout.flush()

def say(text):
    global step
    step += 1
    if name == "claude":
        out({"type": "assistant", "parent_tool_use_id": None, "session_id": session,
             "message": {"content": [{"type": "text", "text": text}]}})
    else:
        out({"type": "item.completed", "item": {"id": "item_%d" % step, "type": "agent_message", "text": text}})

def run(command):
    global step
    step += 1
    if name == "claude":
        out({"type": "assistant", "parent_tool_use_id": None, "message": {"content": [
            {"type": "tool_use", "id": "t%d" % step, "name": "Bash", "input": {"command": command}}]}})
    else:
        out({"type": "item.started", "item": {"id": "c%d" % step, "type": "command_execution",
             "command": "bash -lc '%s'" % command, "status": "in_progress"}})
    # A real shell of these programs reads the login files again.
    done = subprocess.run(["bash", "-c", command], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    text = done.stdout.decode()
    if name == "claude":
        out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t%d" % step,
             "is_error": done.returncode != 0, "content": text}]}})
    else:
        out({"type": "item.completed", "item": {"id": "c%d" % step, "type": "command_execution",
             "command": command, "aggregated_output": text, "exit_code": done.returncode,
             "status": "completed" if done.returncode == 0 else "failed"}})
    return done.returncode

def interrupted(*_):
    say("Interrupted")
    sys.exit(1)

signal.signal(signal.SIGINT, interrupted)
if name == "claude":
    out({"type": "system", "subtype": "init", "session_id": session, "cwd": os.getcwd(), "tools": []})
else:
    out({"type": "thread.started", "thread_id": session})
    out({"type": "turn.started"})
for line in prompt.split("\n"):
    if not line.startswith("DO "):
        continue
    action, _, rest = line[3:].partition(" ")
    if action == "say":
        say(rest)
    elif action == "run":
        run(rest)
    elif action == "count":
        for number in range(int(rest)):
            say("line %d" % number)
    elif action == "raw":
        out(rest)
    elif action == "await":
        while not os.path.exists(os.path.join(home, rest)):
            time.sleep(0.03)
    elif action == "write":
        path, _, text = rest.partition(" ")
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w") as handle:
            handle.write(text)
    elif action == "stderr":
        sys.stderr.write(rest + "\n")
    elif action == "deaf":
        signal.signal(signal.SIGINT, signal.SIG_IGN)
    elif action == "partial":
        sys.stdout.write(rest)
        sys.stdout.flush()
    elif action == "exit":
        sys.exit(int(rest))
if name == "claude":
    out({"type": "result", "subtype": "success", "is_error": False, "result": "ok",
         "session_id": session, "num_turns": 2, "total_cost_usd": 0.5 if resumed is None else 0.8,
         "usage": {"input_tokens": 10, "cache_read_input_tokens": 5, "output_tokens": 7}})
else:
    out({"type": "turn.completed", "usage": {"input_tokens": 20, "output_tokens": 9}})
`;

export async function until(check: () => unknown, what = "the condition", ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Waited too long for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export class FakeServer {
  readonly root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "studio-server-")));
  readonly home = path.join(this.root, "home");
  readonly tools = path.join(this.root, "tools");
  readonly machine: GpuMachine = { id: "m1", name: "Lambda 1", host: "203.0.113.5" };
  offline = false;
  /** Calls made, by a word of the script each one ran. */
  readonly commands: string[] = [];
  private readonly live = new Set<{
    child: ChildProcess;
    follower: boolean;
    drop: (silently: boolean) => void;
  }>();
  private readonly children = new Set<ChildProcess>();

  constructor() {
    fs.mkdirSync(this.home, { recursive: true });
    fs.mkdirSync(this.tools);
    const python = execFileSync("/bin/sh", ["-c", "command -v python3"]).toString().trim();
    const tool = (name: string, source: string, first = "") => {
      const script = path.join(this.root, `${name}.py`);
      fs.writeFileSync(script, source);
      fs.writeFileSync(
        path.join(this.tools, name),
        `#!/bin/sh\nexec "${python}" -I "${script}" ${first} "$@"\n`,
        { mode: 0o755 },
      );
    };
    fs.writeFileSync(path.join(this.tools, "python3"), `#!/bin/sh\nexec "${python}" "$@"\n`, {
      mode: 0o755,
    });
    tool("setsid", SETSID);
    tool("timeout", TIMEOUT);
    this.install("claude");
    this.install("codex");
    // Real programs of this computer must never be found from here. The noise is on purpose.
    fs.writeFileSync(
      path.join(this.home, ".bash_profile"),
      `export PATH="${this.path}"\nexport ANTHROPIC_API_KEY=not-a-key OPENAI_API_KEY=not-a-key\necho "Welcome to the server"\n`,
    );
  }

  private get path(): string {
    return `${this.tools}:/usr/bin:/bin:/usr/sbin:/sbin`;
  }

  install(name: "claude" | "codex"): void {
    const script = path.join(this.root, "program.py");
    fs.writeFileSync(script, PROGRAM);
    fs.writeFileSync(
      path.join(this.tools, name),
      `#!/bin/sh\nexec "${path.join(this.tools, "python3")}" -I "${script}" ${name} "$@"\n`,
      { mode: 0o755 },
    );
  }

  uninstall(name: "claude" | "codex"): void {
    fs.rmSync(path.join(this.tools, name));
  }

  file(name: string): string {
    return path.join(this.home, name);
  }

  calls(): Array<{
    program: string;
    args: string[];
    config: string;
    cwd: string;
    keys: string[];
    prompt: string;
  }> {
    if (!fs.existsSync(this.file("calls.jsonl"))) return [];
    return fs
      .readFileSync(this.file("calls.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  }

  readonly run: RemoteRunner = (machine, command, options) =>
    new Promise((resolve, reject) => {
      this.commands.push(command);
      if (this.offline) {
        reject(new GpuMachineSshError(`Could not reach ${machine.name} (timed out).`));
        return;
      }
      const child = spawn("/bin/bash", ["-c", command], {
        cwd: this.home,
        env: { HOME: this.home, PATH: this.path, LANG: "en_US.UTF-8" },
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.children.add(child);
      child.on("close", () => this.children.delete(child));
      let stdout = "";
      let stderr = "";
      const output = new PassThrough();
      let settled = false;
      const settle = (action: () => void) => {
        if (settled) return;
        settled = true;
        this.live.delete(entry);
        options.signal?.removeEventListener("abort", onAbort);
        action();
      };
      const fail = (message: string) => {
        child.stdin.destroy();
        child.stdout.destroy();
        output.destroy();
        settle(() => reject(new GpuMachineSshError(message)));
      };
      const entry = {
        child,
        follower: command.includes("heard = time.time()"),
        drop: (silently: boolean) => {
          const message = "The connection was closed by the remote host.";
          if (!silently) return fail(message);
          // The far end hears nothing of it: its output goes nowhere and its input stays open.
          if (options.input && typeof options.input !== "string") options.input.unpipe(child.stdin);
          child.stdout.unpipe(output).resume();
          output.destroy();
          settle(() => reject(new GpuMachineSshError(message)));
        },
      };
      this.live.add(entry);
      const onAbort = () => fail("Cancelled.");
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.signal?.aborted) return onAbort();
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      let consumed: Promise<unknown> = Promise.resolve();
      if (options.onStdout) {
        consumed = options.onStdout(child.stdout.pipe(output)).catch(() => undefined);
      } else child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stdin.on("error", () => undefined);
      if (options.input === undefined || typeof options.input === "string") {
        child.stdin.end(options.input ?? "");
      } else options.input.pipe(child.stdin);
      child.on("close", (code) => {
        void consumed.then(() =>
          settle(() => resolve({ exitCode: code ?? 1, stdout, stderr, truncated: false })),
        );
      });
    });

  get followers(): number {
    return [...this.live].filter((entry) => entry.follower).length;
  }

  /** Every open connection breaks. What runs on the server goes on. */
  drop(silently = false): void {
    for (const entry of this.live) entry.drop(silently);
  }

  /** Far ends of connections that still run, those CoWork gave up included. */
  get farEnds(): number {
    return this.children.size;
  }

  async remove(): Promise<void> {
    // Only what this test started, and all of it: a late one would write into a removed folder.
    for (const child of this.children) child.kill("SIGKILL");
    await until(() => this.children.size === 0, "the end of the connections");
    const jobs = path.join(this.home, ".cowork", "jobs");
    for (const job of fs.existsSync(jobs) ? fs.readdirSync(jobs) : []) {
      if (fs.existsSync(path.join(jobs, job, "exit"))) continue;
      const pid = Number(fs.readFileSync(path.join(jobs, job, "pid"), "utf8").trim() || 0);
      try {
        if (pid > 1) process.kill(-pid, "SIGKILL");
      } catch {
        // It is already gone.
      }
    }
    fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

/** The part of the store this service uses, with the same rules as the real one. */
export function fakeStore(seats: StoredSeat[]) {
  const accounts = new Map<string, StoredAccount>();
  const turns = new Map<string, StoredTurn>();
  const events = new Map<string, unknown[]>();
  const values = new Map<string, string>();
  /** Last state of every message that was moved. */
  const deliveries = new Map<string, string>();
  const copy = <T>(value: T): T => structuredClone(value);
  const store = {
    listAccounts: async () => [...accounts.values()].map(copy),
    putAccount: async (account: StoredAccount) => void accounts.set(account.id, copy(account)),
    deleteAccount: async (id: string) => void accounts.delete(id),
    getSeat: async (id: string) => seats.find((seat) => seat.id === id) ?? null,
    putTurn: async (turn: StoredTurn) => {
      const linesRead = Math.max(turn.linesRead, turns.get(turn.id)?.linesRead ?? 0);
      turns.set(turn.id, copy({ ...turn, linesRead }));
    },
    getTurn: async (id: string) => copy(turns.get(id) ?? null),
    earlierTurnCost: async (id: string, sessionId: string, reportedUsd?: number) => {
      const current = turns.get(id);
      if (!current) return 0;
      const rows = [];
      for (const turn of turns.values()) {
        if (turn.id === id) break;
        if (
          turn.seatId === current.seatId &&
          turn.machineId === current.machineId &&
          turn.sessionId === sessionId
        )
          rows.push({ usage: turn.usage ? JSON.stringify(turn.usage) : null });
      }
      return earlierCostFromRows(rows.reverse(), reportedUsd);
    },
    listTurns: async (seatId: string, limit: number) =>
      [...turns.values()]
        .filter((turn) => turn.seatId === seatId)
        .slice(-limit)
        .map(copy),
    openTurns: async () =>
      [...turns.values()]
        .filter((turn) => turn.state === "starting" || turn.state === "running")
        .map(copy),
    appendTurnEvents: async (id: string, from: number, to: number, added: unknown[]) => {
      const turn = turns.get(id);
      if (!turn || turn.linesRead !== from || to < from) return false;
      turn.linesRead = to;
      events.set(id, [...(events.get(id) ?? []), ...copy(added)]);
      return true;
    },
    turnEvents: async (id: string) => copy(events.get(id) ?? []),
    getValue: async (key: string) => values.get(key) ?? null,
    setValue: async (key: string, value: string | null) => {
      if (value === null) values.delete(key);
      else values.set(key, value);
    },
    unreadFor: async (_seatId: string, states: string[]) =>
      [...deliveries].filter(([, state]) => states.includes(state)).map(([id]) => ({ id })),
    setDeliveries: async (_seatId: string, ids: string[], state: string) =>
      ids.forEach((id) => deliveries.set(id, state)),
  };
  return { store: store as unknown as StudioStore, accounts, turns, events, values, deliveries };
}

export const film: StudioFilm = {
  id: "f1234567-aaaa",
  workspaceId: "w1",
  name: "Foundry",
  brief: "",
  folder: "",
  fps: 24,
  width: 1920,
  height: 1080,
  paused: false,
  crewMachineIds: [],
  createdAt: 1,
  updatedAt: 1,
};

export function seat(
  id: string,
  handle: string,
  accountId = "a-claude",
  access: StudioServerAccess = "edit",
): StoredSeat {
  return {
    id,
    filmId: film.id,
    handle,
    role: "",
    color: 0,
    runtime: { kind: "server", accountId, access },
    taskId: null,
    createdAt: 1,
  };
}

const TIMING: Partial<ServerAgentTiming> = {
  follower: {
    backoffMs: [50, 100, 200],
    pollSeconds: 0.05,
    pingMs: 200,
    silenceMs: 8_000,
    connectionMs: 60_000,
  },
  reconnectShownMs: 100,
  interruptSeconds: 5,
  commandGraceSeconds: 2,
};

/** CoWork on the other side: its folder, store and service, which can be closed and started. */
export class FakeCoWork {
  readonly activity = new MachineActivity();
  readonly local: string;
  readonly film: string;
  readonly toolCalls: StudioToolCall[] = [];
  readonly changedSeats: string[] = [];
  assertCanStart: (machineId: string) => void = () => {};
  rentalEndedAt: (machineId: string) => number | null | undefined = () => undefined;
  tool: (call: StudioToolCall) => Promise<StudioToolResult> = async (call) => ({
    ok: true,
    text: `done ${call.tool}`,
  });
  readonly data: ReturnType<typeof fakeStore>;
  service: ServerAgentService;

  constructor(
    readonly server: FakeServer,
    readonly seats: StoredSeat[],
    readonly project: StudioProject = film,
  ) {
    this.local = path.join(server.root, "local");
    this.film = path.join(this.local, "film");
    fs.mkdirSync(this.film, { recursive: true });
    this.data = fakeStore(seats);
    this.data.store.getFilm = async (id) => (id === project.id ? project : null);
    this.data.store.listClaims = async () => [];
    this.data.store.listItems = async () => [];
    for (const program of ["claude", "codex"] as const) {
      const id = `a-${program}`;
      this.data.accounts.set(id, {
        id,
        machineId: "m1",
        program,
        label: `Work ${program}`,
        configDir: "",
        status: {},
      });
    }
    this.service = this.open();
  }

  private open(): ServerAgentService {
    const base: StudioBase = {
      store: this.data.store,
      publish: () => undefined,
      now: () => Date.now(),
      dataDir: path.join(this.local, "data"),
      workspace: async () => null,
    };
    const films = {
      project: async () => this.project,
      projectPath: async () => this.film,
      pathInProject: async (_film: StudioFilm, relative: string) => {
        const target = path.resolve(this.film, relative);
        if (!target.startsWith(`${this.film}${path.sep}`)) throw new Error("Outside the film.");
        return target;
      },
      refreshProgress: () => undefined,
    } as unknown as FilmPort;
    return new ServerAgentService(
      base,
      films,
      {
        run: this.server.run,
        activity: this.activity,
        machine: (id) => (id === "m1" ? this.server.machine : undefined),
        machineList: () => [this.server.machine],
        assertCanStart: (id) => this.assertCanStart(id),
        rentalEndedAt: (id) => this.rentalEndedAt(id),
        callTool: async (call) => {
          this.toolCalls.push(call);
          return this.tool(call);
        },
        seatChanged: (id) => this.changedSeats.push(id),
        seatWithFilm: async (id) => {
          const found = this.seats.find((entry) => entry.id === id);
          return found ? { seat: found, film: this.project } : null;
        },
      },
      TIMING,
    );
  }

  /** CoWork is closed and opened again. */
  async restart(whileClosed: () => unknown = () => undefined): Promise<void> {
    await this.service.close();
    await whileClosed();
    this.service = this.open();
    await this.service.start();
  }

  async lastTurn(seatId: string) {
    const turn = (await this.service.turns(seatId)).at(-1);
    if (!turn) throw new Error("There is no turn.");
    return turn;
  }

  async ended(seatId: string) {
    await until(
      async () => !["starting", "running"].includes((await this.lastTurn(seatId)).state),
      "the end of the turn",
    );
    await until(async () => (await this.service.seatState(seatId)).state !== "working");
    return this.lastTurn(seatId);
  }
}
