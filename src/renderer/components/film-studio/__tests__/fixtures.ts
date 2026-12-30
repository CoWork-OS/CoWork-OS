/**
 * A film like the first real one: six shots, 720 frames, drawn by four agents in different
 * programs on a rented machine, a second machine and this computer. For tests and previews.
 *
 *   filmSnapshot(), filmSummary(), machinesSnapshot()  fresh copies with every state in them
 *   fakeStudioApi(answers)                             a preload with your answers and a call list
 *   STUDIO_NOW                                         the time all of it was written at
 */
import type {
  StudioAPI,
  StudioChange,
  StudioDetectedShot,
  StudioFilmSnapshot,
  StudioFilmSummary,
  StudioJob,
  StudioMachinesSnapshot,
  StudioMessage,
  StudioMethodName,
  StudioMethods,
  StudioOffer,
  StudioSeat,
  StudioShot,
  StudioShotProgress,
  StudioTurn,
} from "../../../../shared/studio";

export const STUDIO_NOW = Date.UTC(2026, 11, 29, 18, 30);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => STUDIO_NOW - ms;

export const FILM_ID = "film-foundry";

const shot = (
  number: number,
  title: string,
  frameStart: number,
  frameEnd: number,
  rest: Partial<StudioShot> = {},
): StudioShot => ({
  id: `shot-${number}`,
  filmId: FILM_ID,
  code: `s${number}`,
  title,
  notes: "",
  frameStart,
  frameEnd,
  framesDir: `kareler2/s${number}`,
  status: "working",
  ownerSeatId: null,
  position: number - 1,
  updatedAt: ago(HOUR),
  ...rest,
});

/** 60 steps, each the share of its frames that is finished. */
export function coverageOf(total: number, isDone: (index: number) => boolean): number[] {
  return Array.from({ length: 60 }, (_, step) => {
    const from = Math.floor((step * total) / 60);
    const to = Math.max(from + 1, Math.floor(((step + 1) * total) / 60));
    let done = 0;
    for (let index = from; index < to; index += 1) if (isDone(index)) done += 1;
    return done / (to - from);
  });
}

function shots(): StudioShot[] {
  return [
    shot(1, "Foundry at dawn", 0, 95, { status: "approved", ownerSeatId: "seat-opus" }),
    shot(2, "Stones fall into the drum", 96, 203, {
      status: "review",
      ownerSeatId: "seat-opus",
      notes: "The stones must not float. Weight first, then dust.",
    }),
    shot(3, "Smoke over the square", 204, 311, {
      ownerSeatId: "seat-light",
      notes: "Smoke against the light, never white.",
    }),
    shot(4, "The town wakes up", 312, 455, { ownerSeatId: "seat-codex" }),
    shot(5, "Hands at the scale", 456, 551, { ownerSeatId: "seat-light" }),
    shot(6, "Steam and title", 552, 719, { status: "todo", framesDir: "" }),
  ];
}

function progress(): StudioShotProgress[] {
  const whole = (shotId: string, last: number, total: number, at: number): StudioShotProgress => ({
    shotId,
    done: total,
    total,
    first: last - total + 1,
    last,
    gaps: [],
    gapCount: 0,
    empty: 0,
    newest: { frame: last, path: `kareler2/${shotId.replace("shot-", "s")}/${last}.exr`, at },
    coverage: Array.from({ length: 60 }, () => 1),
  });
  const s3Missing = (index: number) => (index >= 40 && index <= 42) || index === 60 || index > 90;
  return [
    whole("shot-1", 95, 96, ago(26 * HOUR)),
    whole("shot-2", 203, 108, ago(5 * HOUR)),
    {
      shotId: "shot-3",
      done: 87,
      total: 108,
      first: 204,
      last: 294,
      gaps: [
        [244, 246],
        [264, 264],
      ],
      gapCount: 2,
      empty: 2,
      newest: { frame: 294, path: "kareler2/s3/0294.exr", at: ago(20_000) },
      perMinute: 2.4,
      coverage: coverageOf(108, (index) => !s3Missing(index)),
    },
    {
      shotId: "shot-4",
      done: 48,
      total: 144,
      first: 312,
      last: 359,
      gaps: [],
      gapCount: 0,
      empty: 0,
      newest: { frame: 359, path: "kareler2/s4/0359.exr", at: ago(3 * MINUTE) },
      perMinute: 0.3,
      coverage: coverageOf(144, (index) => index < 48),
    },
    {
      shotId: "shot-5",
      done: 0,
      total: 96,
      gaps: [],
      gapCount: 0,
      empty: 0,
      coverage: Array.from({ length: 60 }, () => 0),
    },
    {
      shotId: "shot-6",
      done: 0,
      total: 168,
      gaps: [],
      gapCount: 0,
      empty: 0,
      coverage: Array.from({ length: 60 }, () => 0),
    },
  ];
}

function seats(): StudioSeat[] {
  const seat = (rest: Partial<StudioSeat> & Pick<StudioSeat, "id" | "handle">): StudioSeat => ({
    filmId: FILM_ID,
    role: "",
    color: 0,
    runtime: { kind: "claude_code" },
    runtimeLabel: "Claude Code",
    icon: "claude-code",
    taskId: null,
    state: "idle",
    waiting: 0,
    wakesItself: false,
    createdAt: ago(30 * HOUR),
    ...rest,
  });
  return [
    seat({
      id: "seat-opus",
      handle: "opus",
      role: "Scenes: builds the drum, the stones and the town, and keeps the proportions right.",
      color: 4,
      runtime: { kind: "claude_code", model: "opus" },
      runtimeLabel: "Claude Code · Opus 5.6",
      taskId: "task-opus",
      state: "working",
      detail: "Checking the drum against the measured drawing",
      waiting: 2,
      lastActiveAt: ago(15_000),
    }),
    seat({
      id: "seat-light",
      handle: "light",
      role: "Light and look: sun, smoke, colour from shot to shot.",
      color: 1,
      runtime: { kind: "provider", providerType: "openai", modelKey: "gpt-5" },
      runtimeLabel: "OpenAI · GPT-5",
      icon: "openai",
      taskId: "task-light",
      state: "needs_you",
      detail: "Wants to run a command outside the film's folder",
      wakesItself: true,
      lastActiveAt: ago(4 * MINUTE),
    }),
    seat({
      id: "seat-codex",
      handle: "codex",
      role: "Renders on the rented machine and fills gaps.",
      color: 2,
      runtime: { kind: "server", accountId: "account-codex", access: "edit" },
      runtimeLabel: "Codex on Lambda 1 · Work account",
      icon: "codex",
      state: "working",
      detail: "Waiting for frame 360 of s4",
      lastActiveAt: ago(MINUTE),
    }),
    seat({
      id: "seat-checker",
      handle: "checker",
      role: "Checker: looks at every tenth frame and writes down what is wrong.",
      color: 5,
      runtime: { kind: "agent", agentId: "agent-opencode" },
      runtimeLabel: "OpenCode",
      icon: "opencode",
      taskId: "task-checker",
      state: "failed",
      detail: "The program ended with code 1",
      waiting: 1,
      lastActiveAt: ago(2 * HOUR),
    }),
  ];
}

function messages(): StudioMessage[] {
  const message = (
    seq: number,
    at: number,
    rest: Partial<StudioMessage> & Pick<StudioMessage, "body">,
  ): StudioMessage => ({
    id: `message-${seq}`,
    filmId: FILM_ID,
    seq,
    kind: "message",
    fromSeatId: null,
    toSeatIds: [],
    toEveryone: false,
    forDirector: false,
    createdAt: at,
    deliveries: [],
    ...rest,
  });
  return [
    message(1, ago(27 * HOUR), {
      body: "We draw s1 and s2 first. Nothing white in the smoke, please.",
      toEveryone: true,
      deliveries: [
        { seatId: "seat-opus", state: "read", at: ago(27 * HOUR) },
        { seatId: "seat-light", state: "read", at: ago(27 * HOUR) },
      ],
    }),
    message(2, ago(26 * HOUR), {
      body: "s1 is complete: 96 of 96 frames.",
      fromSeatId: "seat-opus",
      toEveryone: true,
      shotId: "shot-1",
    }),
    message(3, ago(40 * MINUTE), {
      body: "Your smoke is brighter than the wall behind it from frame 230 on.\nCan you lower `density` to 0.6?",
      fromSeatId: "seat-checker",
      toSeatIds: ["seat-light"],
      shotId: "shot-3",
      deliveries: [{ seatId: "seat-light", state: "read", at: ago(38 * MINUTE) }],
    }),
    message(4, ago(22 * MINUTE), {
      kind: "system",
      body: "Render s4 started on Lambda 1.",
      shotId: "shot-4",
    }),
    message(5, ago(6 * MINUTE), {
      body: "Two looks for s3 are ready: warm and grey. Which one do you want?",
      fromSeatId: "seat-light",
      forDirector: true,
      shotId: "shot-3",
    }),
    message(6, ago(2 * MINUTE), {
      body: "Please use the drum from `model_v4.py`, the older one is 8 % too wide. <b>Not</b> bold.",
      fromSeatId: "seat-codex",
      toSeatIds: ["seat-opus"],
      deliveries: [{ seatId: "seat-opus", state: "waiting", at: ago(2 * MINUTE) }],
    }),
  ];
}

function jobs(): StudioJob[] {
  const job = (rest: Partial<StudioJob> & Pick<StudioJob, "id" | "name" | "state">): StudioJob => ({
    filmId: FILM_ID,
    shotId: null,
    seatId: null,
    machineId: "machine-lambda",
    machineName: "Lambda 1",
    remoteJobId: `4f2a99c1-${rest.id}-9b1c2d`,
    command: "blender -b --factory-startup -P src/render.py -- --shot s4",
    gpus: [0, 1, 2, 3],
    upload: ["assets/town.blend"],
    sendCode: true,
    startedAt: ago(22 * MINUTE),
    limitSeconds: 6 * 3_600,
    sync: { state: "none", same: 0, total: 0, conflicts: [] },
    ...rest,
  });
  return [
    job({
      id: "job-s4",
      name: "s4 final",
      shotId: "shot-4",
      seatId: "seat-codex",
      state: "running",
      frames: { remoteDir: "kareler2/s4", start: 312, end: 455 },
      framesDone: 48,
      newestFrame: 359,
      costUsd: 1.6,
      lastLine: "Fra:360 | Sample 512/1024",
      sync: { state: "copying", same: 41, total: 144, conflicts: [] },
    }),
    job({
      id: "job-s3",
      name: "s3 smoke",
      shotId: "shot-3",
      machineId: "machine-workshop",
      machineName: "Workshop",
      state: "running",
      startedAt: ago(70 * MINUTE),
      gpus: [0],
      frames: { remoteDir: "kareler2/s3", start: 204, end: 311 },
      framesDone: 87,
      newestFrame: 294,
      stalled: true,
    }),
    job({
      id: "job-s2",
      name: "s2 final",
      shotId: "shot-2",
      state: "finished",
      startedAt: ago(7 * HOUR),
      endedAt: ago(5 * HOUR),
      exitCode: 0,
      frames: { remoteDir: "kareler2/s2", start: 96, end: 203 },
      framesDone: 108,
      newestFrame: 203,
      costUsd: 8.72,
      sync: { state: "verified", same: 108, total: 108, conflicts: [], at: ago(5 * HOUR) },
    }),
    job({
      id: "job-s5",
      name: "s5 test",
      shotId: "shot-5",
      state: "failed",
      startedAt: ago(3 * HOUR),
      endedAt: ago(3 * HOUR - 40_000),
      exitCode: 1,
      error: "The program ended with code 1.",
      lastLine: "RuntimeError: scale.glb not found",
      costUsd: 0.05,
    }),
  ];
}

export function filmSnapshot(change: Partial<StudioFilmSnapshot> = {}): StudioFilmSnapshot {
  return {
    film: {
      id: FILM_ID,
      workspaceId: "workspace-films",
      name: "Foundry",
      brief: "Thirty seconds about a small foundry in a valley. Quiet, warm, no faces.",
      folder: "foundry",
      fps: 24,
      width: 1920,
      height: 1080,
      paused: false,
      crewMachineIds: ["machine-lambda"],
      createdAt: ago(9 * 24 * HOUR),
      updatedAt: ago(HOUR),
    },
    workspaceName: "Sample Films",
    workspacePath: "/films/sample-films",
    // xAI is signed in with a plan here, OpenAI has a key.
    planProviders: ["xai"],
    shots: shots(),
    progress: progress(),
    seats: seats(),
    messages: messages(),
    claims: [
      {
        id: "claim-1",
        filmId: FILM_ID,
        seatId: "seat-opus",
        target: "path:src/model_v4.py",
        note: "New drum",
        createdAt: ago(20 * MINUTE),
        expiresAt: STUDIO_NOW + 40 * MINUTE,
      },
      {
        id: "claim-2",
        filmId: FILM_ID,
        seatId: "seat-light",
        target: "shot:s3",
        note: "",
        createdAt: ago(30 * MINUTE),
        expiresAt: STUDIO_NOW + 30 * MINUTE,
      },
    ],
    jobs: jobs(),
    cuts: [
      {
        id: "cut-2",
        filmId: FILM_ID,
        shotId: null,
        path: "foundry/out/foundry_v2.mp4",
        label: "Foundry v2",
        fromSeatId: "seat-opus",
        state: "new",
        createdAt: ago(50 * MINUTE),
        fileVersion: "9000-2",
      },
      {
        id: "cut-1",
        filmId: FILM_ID,
        shotId: "shot-1",
        path: "foundry/out/s1.mp4",
        label: "s1 alone",
        fromSeatId: null,
        state: "approved",
        createdAt: ago(25 * HOUR),
        fileVersion: "4000-1",
      },
    ],
    notes: [
      {
        id: "note-1",
        cutId: "cut-2",
        frame: 296,
        body: "The smoke jumps here.",
        done: false,
        createdAt: ago(45 * MINUTE),
      },
      {
        id: "note-2",
        cutId: "cut-2",
        frame: 40,
        body: "Hold this picture half a second longer.",
        done: true,
        createdAt: ago(44 * MINUTE),
        messageId: "message-3",
      },
    ],
    ...change,
  };
}

/** A film that was just made: no shots, agents, messages or renders. */
export function emptyFilmSnapshot(): StudioFilmSnapshot {
  return filmSnapshot({
    shots: [],
    progress: [],
    seats: [],
    messages: [],
    claims: [],
    jobs: [],
    cuts: [],
    notes: [],
  });
}

export function filmSummary(change: Partial<StudioFilmSummary> = {}): StudioFilmSummary {
  return {
    ...filmSnapshot().film,
    workspaceName: "Sample Films",
    shotCount: 6,
    approvedShots: 1,
    framesDone: 339,
    framesTotal: 720,
    uncountedShots: 0,
    seatCount: 4,
    workingSeats: 2,
    needsYou: 2,
    runningJobs: 2,
    ...change,
  };
}

export function machinesSnapshot(
  change: Partial<StudioMachinesSnapshot> = {},
): StudioMachinesSnapshot {
  const wave = (mean: number) =>
    Array.from({ length: 60 }, (_, index) => Math.round(mean + 6 * Math.sin(index / 4)));
  return {
    machines: [
      {
        id: "machine-lambda",
        name: "Lambda 1",
        address: "ubuntu@203.0.113.5",
        hourlyUsd: 4.36,
        rentalId: "rental-1",
        reachable: "yes",
        checkedAt: ago(4_000),
        gpus: [91, 88, 93, null].map((utilization, index) => ({
          index,
          name: "NVIDIA RTX A6000",
          memoryTotalMb: 49_140,
          memoryUsedMb: 30_800 + index * 210,
          utilization,
          temperatureC: utilization === null ? null : 66 + index,
          powerW: utilization === null ? null : 262 + index * 4,
        })),
        history: wave(88),
        cpuCount: 56,
        load1: 7.4,
        memoryTotalMb: 402_000,
        memoryUsedMb: 61_000,
        diskFreeGb: 812,
        os: "Ubuntu 22.04.5 LTS",
        tools: ["blender", "ffmpeg", "tmux", "codex"],
        runningJobs: 1,
      },
      {
        id: "machine-workshop",
        name: "Workshop",
        address: "film@workshop.example",
        reachable: "yes",
        checkedAt: ago(9_000),
        gpus: [
          {
            index: 0,
            name: "NVIDIA GeForce RTX 4090",
            memoryTotalMb: 24_564,
            memoryUsedMb: 1_020,
            utilization: 2,
            temperatureC: 41,
            powerW: 38,
          },
        ],
        history: Array.from({ length: 60 }, (_, index) => (index < 20 ? null : 2)),
        diskFreeGb: 96,
        tools: ["blender"],
        runningJobs: 1,
      },
      {
        id: "machine-old",
        name: "Old server",
        address: "render@198.51.100.7",
        hourlyUsd: 1.1,
        reachable: "no",
        error: "The connection timed out.",
        checkedAt: ago(6 * MINUTE),
        gpus: [],
        history: Array.from({ length: 60 }, () => null),
        tools: [],
        runningJobs: 0,
      },
    ],
    accounts: [
      {
        id: "account-codex",
        machineId: "machine-lambda",
        machineName: "Lambda 1",
        program: "codex",
        label: "Work account",
        configDir: "",
        status: {
          checkedAt: ago(12 * MINUTE),
          installed: true,
          version: "0.98.0",
          signedIn: true,
          plan: "ChatGPT",
        },
      },
      {
        id: "account-claude",
        machineId: "machine-workshop",
        machineName: "Workshop",
        program: "claude",
        label: "Second account",
        configDir: ".claude-second",
        status: { checkedAt: ago(HOUR), installed: true, version: "3.1.4", signedIn: false },
      },
    ],
    rentals: [
      {
        id: "rental-1",
        cloud: "lambda",
        name: "Lambda 1",
        title: "4 × RTX A6000",
        region: "us-west-1",
        hourlyUsd: 4.36,
        state: "ready",
        machineId: "machine-lambda",
        requestedAt: ago(8 * HOUR),
        readyAt: ago(8 * HOUR - 6 * MINUTE),
        endsAt: STUDIO_NOW + 4 * HOUR,
        capUsd: 55,
        endWhenDone: true,
        costUsd: 34.45,
      },
    ],
    clouds: [
      { cloud: "lambda", hasKey: true, endsItself: false, checkedAt: ago(3 * MINUTE) },
      { cloud: "shadeform", hasKey: false, endsItself: true },
      { cloud: "runpod", hasKey: false, endsItself: true },
    ],
    alerts: [
      {
        id: "alert-1",
        level: "warning",
        kind: "job_stalled",
        title: "s3 smoke has drawn nothing for 24 minutes",
        detail: "Its newest frame on Workshop is 294.",
        machineId: "machine-workshop",
        jobId: "job-s3",
        filmId: FILM_ID,
        at: ago(5 * MINUTE),
      },
      {
        id: "alert-2",
        level: "info",
        kind: "safe_to_end",
        title: "All frames of s2 final are here",
        detail: "108 of 108 are identical on both sides.",
        machineId: "machine-lambda",
        rentalId: "rental-1",
        at: ago(5 * HOUR),
      },
    ],
    jobs: jobs(),
    runningHourlyUsd: 4.36,
    todayUsd: 34.45,
    monthUsd: 127.9,
    monthLimitUsd: 200,
    ...change,
  };
}

export function detectedShots(): StudioDetectedShot[] {
  const folder = (dir: string, code: string, start: number, end: number, at: number) => ({
    framesDir: `${dir}/${code}`,
    code,
    frameStart: start,
    frameEnd: end,
    frames: end - start + 1,
    extension: "exr",
    modifiedAt: at,
  });
  return [
    folder("kareler4", "s2", 96, 203, ago(5 * HOUR)),
    folder("kareler4", "s1", 0, 95, ago(6 * HOUR)),
    folder("kareler2", "s10", 720, 800, ago(24 * HOUR)),
    folder("kareler2", "s2", 96, 203, ago(26 * HOUR)),
    folder("kareler2", "s1", 0, 95, ago(27 * HOUR)),
  ];
}

export function offers(): StudioOffer[] {
  const base = { cloud: "lambda", container: false, regionLabel: "California" } as const;
  return [
    {
      ...base,
      id: "offer-a6000",
      title: "4 × RTX A6000",
      gpuModel: "RTX A6000",
      gpuCount: 4,
      vramGb: 48,
      rayTracing: true,
      vcpus: 56,
      memoryGb: 400,
      diskGb: 1_024,
      region: "us-west-1",
      hourlyUsd: 4.36,
      available: true,
    },
    {
      ...base,
      id: "offer-h100",
      title: "1 × H100",
      gpuModel: "H100",
      gpuCount: 1,
      vramGb: 80,
      rayTracing: false,
      region: "us-west-1",
      hourlyUsd: 3.29,
      available: false,
    },
    {
      ...base,
      id: "offer-4090",
      cloud: "runpod",
      container: true,
      soldBy: "Community",
      title: "2 × RTX 4090",
      gpuModel: "RTX 4090",
      gpuCount: 2,
      vramGb: 24,
      rayTracing: null,
      region: "eu-ro-1",
      regionLabel: "Romania",
      hourlyUsd: 1.38,
      available: true,
    },
  ];
}

export function serverTurns(): StudioTurn[] {
  return [
    {
      id: "turn-1",
      seatId: "seat-codex",
      prompt: "Render s4 on this machine and fill the gaps.",
      state: "running",
      startedAt: ago(23 * MINUTE),
      events: [
        { type: "text", text: "I start with a test of one frame." },
        { type: "tool", id: "tool-1", name: "shell", summary: "nvidia-smi" },
        { type: "tool_done", id: "tool-1", ok: true, summary: "4 cards" },
        { type: "notice", text: "Render s4 started." },
      ],
      reconnecting: true,
    },
  ];
}

type Answers = {
  [K in StudioMethodName]?: (
    input: StudioMethods[K]["input"],
  ) => StudioMethods[K]["output"] | Promise<StudioMethods[K]["output"]>;
};

/** Put `api` on `window.electronAPI.studio`. A method without an answer rejects. */
export function fakeStudioApi(answers: Answers = {}) {
  const calls: Array<{ method: StudioMethodName; input: unknown }> = [];
  const listeners = new Set<(change: StudioChange) => void>();
  const all: Answers = {
    "films.list": ({ archived }) => (archived ? [] : [filmSummary()]),
    "films.get": () => filmSnapshot(),
    "films.watch": () => undefined,
    "machines.get": () => machinesSnapshot(),
    "shots.detect": () => detectedShots(),
    "seats.turns": () => serverTurns(),
    ...answers,
  };
  const api: StudioAPI = {
    request: async (method, input) => {
      calls.push({ method, input });
      const answer = all[method] as ((value: typeof input) => unknown) | undefined;
      if (!answer) throw new Error(`No answer for ${method}`);
      return answer(input) as never;
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    api,
    calls,
    /** Tells the window that something changed. */
    change: (change: StudioChange) => {
      for (const listener of listeners) listener(change);
    },
    listenerCount: () => listeners.size,
    count: (method: StudioMethodName) => calls.filter((call) => call.method === method).length,
  };
}
