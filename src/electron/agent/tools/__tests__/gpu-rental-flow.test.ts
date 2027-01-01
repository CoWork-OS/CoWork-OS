/**
 * Renting a GPU machine from the tool call to the end of the machine: the real registry, policy
 * pipeline, permission engine, approval code and rental engine, with the approval settings of the
 * shipped app (the test defaults hide questions that nobody could answer). Only the cloud and the
 * SSH connection are stand-ins; no provider is contacted.
 */
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GPU_RENTAL_TOOL_NAMES } from "../../../../shared/gpu-machines";
import type { InputRequestQuestion } from "../../../../shared/types";
import { clearGpuMachineConsentsForTesting } from "../../../gpu-machines/consent";
import { GpuMachineSettingsManager } from "../../../gpu-machines/settings";
import { PermissionSettingsManager } from "../../../security/permission-settings-manager";
import {
  fakePublicKey,
  HOUR,
  makeWorld,
  MINUTE,
  T0,
  type World,
} from "../../../studio/rentals/__tests__/fakes";
import type { RentalService } from "../../../studio/rentals/rental-service";
import type { TaskLeft } from "../../../studio/rentals/task-files";
import {
  createTaskRentals,
  setTaskRentals,
  type TaskRentals,
} from "../../../studio/rentals/task-rentals";
import { buildAssistantApprovalRequest } from "../../assistant-approval";
import { AgentDaemon } from "../../daemon";
import { GpuMachineTools } from "../gpu-machine-tools";
import { clearGpuRentalToolStateForTesting, GpuRentalTools } from "../gpu-rental-tools";
import { ToolRegistry } from "../registry";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", getVersion: () => "0.0.0", isPackaged: false, on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {},
}));

// It opens the database as soon as a registry exists, and has nothing to do with this.
vi.mock("../mention-tools", () => ({
  MentionTools: class {
    static getToolDefinitions() {
      return [];
    }
  },
}));

const ENV_KEYS = ["NODE_ENV", "VITEST", "COWORK_APPROVAL_PROMPTS", "COWORK_HEADLESS"];
const savedEnv: Record<string, string | undefined> = {};
const LAUNCH = "/instance-operations/launch";
const TERMINATE = "/instance-operations/terminate";

let folder: string;
let world: World;
let service: RentalService;
let left: TaskLeft;

type Answer = (question: InputRequestQuestion, count: number) => boolean | Promise<boolean>;

function setup(tasks: Record<string, Any>, answer: Answer = () => true) {
  const rows: Record<string, Any> = Object.fromEntries(
    Object.entries(tasks).map(([id, task]) => [
      id,
      { id, title: "Render a clip", status: "executing", workspaceId: "ws", ...task },
    ]),
  );
  const workspace = {
    id: "ws",
    name: "Workspace",
    path: "/mock/workspace",
    createdAt: 0,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  const rules: Any[] = [];
  const questions: InputRequestQuestion[] = [];
  const findActive = vi.fn(async (): Promise<Any> => null);
  const consumeDurableApprovalGrant = vi.fn(async (): Promise<Any> => undefined);
  const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    activeTasks: new Map(),
    pendingApprovals: new Map(),
    sessionAutoApproveAll: false,
    transientTaskAgentConfigs: new Map(),
    options: { recurringApprovalService: { findActive } },
    consumeDurableApprovalGrant,
    taskRepo: { findById: (id: string) => rows[id] },
    workspaceRepo: { findById: () => workspace },
    workspacePermissionRuleRepo: { listByWorkspaceId: async () => rules.slice() },
    approvalRepo: {
      create: async (row: Any) => ({ id: `approval-${questions.length}`, ...row }),
      resolvePending: async () => true,
      approvedRevisionCurrent: async () => true,
    },
    logEvent: vi.fn(),
    updateTask: vi.fn(),
    getTaskById: async (id: string) => rows[id],
    getTask: (id: string) => rows[id],
    getDatabase: undefined,
    // The card in the chat. The daemon checks the decision again before it counts.
    requestAssistantApproval: async (...args: Any[]) => {
      const [question] = buildAssistantApprovalRequest(args[1], args[2], args[3]).questions;
      questions.push(question);
      const allowed = await answer(question, questions.length);
      return args[7](allowed, allowed ? "allow_once" : "deny_once");
    },
  }) as Any;
  const registryFor = (taskId: string) =>
    new ToolRegistry(daemon.getEffectiveWorkspaceForTask(taskId), daemon, taskId);
  const call = (taskId: string, tool: string, input: Any = {}): Promise<Any> =>
    registryFor(taskId).executeTool(tool, input);
  return {
    call,
    questions,
    rows,
    rules,
    registryFor,
    daemon,
    findActive,
    consumeDurableApprovalGrant,
  };
}

const started = (agentConfig: Any = {}) => ({ source: "manual", agentConfig });
const rentCall = {
  offer_id: "lambda/gpu_4x_a6000/us-south-1",
  name: "render-box",
  work_minutes: 45,
  budget_usd: 8.72,
  estimate_reason: "A test frame took 40 s here; 240 frames on four GPUs.",
};
const launches = () => world.lambda.count(LAUNCH);

/** What the tools use, where a waiting call finds that time went by at the provider. */
function connect(change: Partial<TaskRentals> = {}): void {
  const port = createTaskRentals({
    rentals: service,
    files: { left: async () => left } as never,
    machine: (id) => world.settings.get(id),
    start: async () => undefined,
    now: () => world.now,
  });
  setTaskRentals({
    ...port,
    view: async (rentalId, taskId) => {
      const { rental } = await port.view(rentalId, taskId);
      if (rental.state !== "ready") {
        world.now += MINUTE;
        world.lambda.instances.forEach((_, index) => world.lambda.boot(index));
        await service.tick(true);
      }
      return port.view(rentalId, taskId);
    },
    ...change,
  });
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "gpu-rental-flow-"));
  world = makeWorld(folder);
  service = world.window();
  left = { running: [], files: [] };
  connect();
  clearGpuMachineConsentsForTesting();
  clearGpuRentalToolStateForTesting();
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.NODE_ENV = "production";
  for (const key of ENV_KEYS.slice(1)) delete process.env[key];
  vi.spyOn(Date, "now").mockImplementation(() => world.now);
  vi.spyOn(GpuMachineSettingsManager, "list").mockImplementation(() => world.settings.list());
  vi.spyOn(GpuMachineTools.prototype, "execute").mockResolvedValue({ success: true });
  vi.spyOn(PermissionSettingsManager, "loadSettings").mockReturnValue({
    version: 1,
    defaultMode: "default",
    defaultShellEnabled: true,
    accessProfiles: [],
    rules: [],
  } as Any);
});

afterEach(async () => {
  setTaskRentals(null);
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await fs.rm(folder, { recursive: true, force: true });
});

const autonomous = {
  ...started({ autonomousMode: true, allowUserInput: false, humanInputPolicy: "none" }),
  promptProvenance: "user_typed",
};

describe("gpu_rent", () => {
  it.each([
    ["ask_for_approval", started({ accessProfileId: "ask_for_approval" })],
    ["approve_for_me", started({ accessProfileId: "approve_for_me" })],
    ["full_access", started({ accessProfileId: "full_access" })],
    ["bypass_permissions", started({ permissionMode: "bypass_permissions" })],
    ["an Autonomous session", autonomous],
    [
      "an Autonomous session with full access",
      { ...autonomous, agentConfig: { ...autonomous.agentConfig, accessProfileId: "full_access" } },
    ],
  ])("always asks, then rents once, under %s", async (_label, root) => {
    const { call, questions } = setup({ root }, () => {
      expect(launches()).toBe(0);
      return true;
    });
    const result = await call("root", "gpu_rent", rentCall);
    expect(questions).toHaveLength(1);
    expect(launches()).toBe(1);
    expect(result).toMatchObject({
      success: true,
      state: "ready",
      machine: "render-box",
      budget_usd: 8.72,
      estimated_cost_usd: 4.36,
    });
  });

  it("tells the agent how far the start is, so that it waits instead of connecting", async () => {
    // The longest wait of the call is over while the machine still sets itself up.
    world.booted = () => {
      world.now += 11 * MINUTE;
      return false;
    };
    const { call } = setup({ root: started({ accessProfileId: "full_access" }) });
    const result = await call("root", "gpu_rent", rentCall);
    expect(result).toMatchObject({ success: true, state: "starting", startup: "connecting" });
    expect(result.message).toContain("is no error. Don't connect");
  });

  it("shows the provider's facts, with the agent's words apart, and no lasting yes", async () => {
    const { call, questions } = setup({ root: started({ accessProfileId: "full_access" }) });
    await call("root", "gpu_rent", rentCall);
    const [{ rentalCard, options }] = questions;
    expect(rentalCard).toEqual({
      kind: "rent",
      name: "render-box",
      machine: expect.stringContaining("RTX A6000"),
      cloud: "Lambda",
      region: "Dallas, Texas",
      hourlyUsd: 4.36,
      estimateMinutes: 60,
      estimateUsd: 4.36,
      budgetUsd: 8.72,
      runsMs: 2 * HOUR - 2 * MINUTE,
      sshKey: "CoWork OS's own key",
      endsItself: false,
      reason: rentCall.estimate_reason,
    });
    expect(options?.map(({ label }) => label)).toEqual(["Deny", "Allow once"]);
  });

  it("rents nothing after a no", async () => {
    const { call, questions } = setup(
      { root: started({ accessProfileId: "full_access" }) },
      () => false,
    );
    expect(await call("root", "gpu_rent", rentCall)).toMatchObject({ success: false });
    expect(questions).toHaveLength(1);
    expect(launches()).toBe(0);
    expect(world.store.rentals.size).toBe(0);
  });

  it("is answered by no saved rule, recurring approval or earlier yes", async () => {
    const { call, questions, rules, daemon, findActive, consumeDurableApprovalGrant } = setup(
      { root: started({ accessProfileId: "full_access" }) },
      () => false,
    );
    daemon.sessionAutoApproveAll = true;
    findActive.mockResolvedValue({ summary: { id: "saved", effect: "allow" } });
    consumeDurableApprovalGrant.mockResolvedValue({
      approvalId: "old",
      grantedAt: 1,
      revisionHash: "x",
    });
    rules.push(
      { source: "workspace_db", effect: "allow", scope: { kind: "tool", toolName: "gpu_rent" } },
      { source: "session", effect: "allow", scope: { kind: "tool", toolName: "gpu_rent" } },
    );
    expect(await call("root", "gpu_rent", rentCall)).toMatchObject({ success: false });
    expect(questions).toHaveLength(1);
    expect(findActive).not.toHaveBeenCalled();
    expect(consumeDurableApprovalGrant).not.toHaveBeenCalled();
    expect(launches()).toBe(0);
  });

  it("never asks when a saved rule forbids it", async () => {
    const { call, questions, rules } = setup({ root: started({ accessProfileId: "full_access" }) });
    rules.push({
      source: "workspace_db",
      effect: "deny",
      scope: { kind: "tool", toolName: "gpu_rent" },
    });
    await expect(call("root", "gpu_rent", rentCall)).rejects.toThrow();
    expect(questions).toHaveLength(0);
    expect(launches()).toBe(0);
  });

  it("asks for each machine anew", async () => {
    const { call, questions } = setup({ root: started({ accessProfileId: "full_access" }) });
    await call("root", "gpu_rent", rentCall);
    await call("root", "gpu_rent", { ...rentCall, name: "second-box" });
    expect(questions).toHaveLength(2);
    expect(launches()).toBe(2);
  });

  it("asks again with both prices when the price rose after the yes", async () => {
    const { call, questions } = setup({ root: started() }, (_question, count) => {
      if (count === 1) world.lambda.cents = 480;
      return count === 1;
    });
    expect(await call("root", "gpu_rent", rentCall)).toMatchObject({ success: false });
    expect(questions.map(({ rentalCard }) => rentalCard)).toMatchObject([
      { hourlyUsd: 4.36 },
      { hourlyUsd: 4.8, previousHourlyUsd: 4.36 },
    ]);
    expect(launches()).toBe(0);
  });

  it("launches once after an unclear answer, and refuses another while it is unclear", async () => {
    world.lambda.launch = "lost";
    world.lambda.hidden.add("i-1");
    // Each look takes a minute of the world's time, so the pause between two needs none.
    const { setTimeout: wait } = globalThis;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) =>
      wait(run, ms === 3_000 ? 0 : ms)) as Any);
    const { call } = setup({ root: started() });
    const result = await call("root", "gpu_rent", rentCall);
    expect(result.state).toBe("unknown");
    expect(result.message).toContain("Do not rent another one");
    await expect(call("root", "gpu_rent", rentCall)).rejects.toThrow("not clear yet");
    expect(launches()).toBe(1);
  });

  it("asks nothing for a budget below the estimate, or without an API key", async () => {
    const { call, questions } = setup({ root: started() });
    await expect(call("root", "gpu_rent", { ...rentCall, budget_usd: 2 })).rejects.toThrow(
      "below the estimated cost",
    );
    world.keys.remove("lambda");
    service = world.window();
    connect();
    for (const tool of ["gpu_rent", "gpu_rental_offers"]) {
      const answer = await call("root", tool, tool === "gpu_rent" ? rentCall : {});
      expect(answer.error).toContain("Studio > Machines > Clouds");
    }
    expect(questions).toHaveLength(0);
  });
});

describe("the yes to a rental", () => {
  it("lets the session and its sub-agents use that machine without a second question", async () => {
    const child = { ...started(), parentTaskId: "root" };
    const { call, questions } = setup({ root: started(), child, stranger: started() });
    const { machine } = await call("root", "gpu_rent", rentCall);
    await call("root", "gpu_run_command", { machine, command: "nvidia-smi" });
    await call("child", "gpu_run_command", { machine, command: "nvidia-smi" });
    expect(questions).toHaveLength(1);
    // Another session has its own question.
    await call("stranger", "gpu_run_command", { machine, command: "nvidia-smi" });
    expect(questions).toHaveLength(2);
    expect(questions[1].rentalCard).toBeUndefined();
  });

  it("lasts over a restart of the app, for the same machine and the same rights", async () => {
    const { call, questions, rows } = setup({ root: { ...autonomous } });
    await call("root", "gpu_rent", rentCall);
    const restart = async () => {
      clearGpuMachineConsentsForTesting();
      clearGpuRentalToolStateForTesting();
      service = world.window();
      await service.tick(true);
      connect();
    };
    await restart();
    await call("root", "gpu_run_command", { machine: "render-box", command: "nvidia-smi" });
    expect(questions).toHaveLength(1);

    await restart();
    rows.root.agentConfig = started({ accessProfileId: "ask_for_approval" }).agentConfig;
    await call("root", "gpu_run_command", { machine: "render-box", command: "nvidia-smi" });
    expect(questions).toHaveLength(2);
  });

  it("covers a second machine, and the status is about the one that is open", async () => {
    const { call, questions } = setup({ root: autonomous });
    await call("root", "gpu_rent", rentCall);
    await call("root", "gpu_end_rental");
    await call("root", "gpu_rent", { ...rentCall, name: "second-box" });
    const status = await call("root", "gpu_rental_status", { wait_minutes: 10 });
    expect(status).toMatchObject({ state: "ready", machine: "second-box" });
    await call("root", "gpu_run_command", { machine: "second-box", command: "nvidia-smi" });
    expect(questions).toHaveLength(2);
  });

  it("does not cover another machine, or the same one at another address", async () => {
    const { call, questions } = setup({ root: started() });
    const { machine } = await call("root", "gpu_rent", rentCall);
    world.settings.machines = world.settings.machines.map((one) => ({
      ...one,
      host: "203.0.113.77",
    }));
    await call("root", "gpu_run_command", { machine, command: "nvidia-smi" });
    expect(questions).toHaveLength(2);
  });
});

describe("who may use the tools", () => {
  const refused: Array<[string, Any, RegExp]> = [
    ["a sub-agent", { ...started(), parentTaskId: "main" }, /sub-agent cannot rent/],
    ["a scheduled task", { source: "cron" }, /cannot ask them/],
    ["a hook", { source: "hook" }, /cannot ask them/],
    ["a task from a channel", started({ gatewayContext: "private" }), /cannot ask them/],
    ["a cowork run", started({ cli: { owner: "cowork-run" } }), /cannot ask them/],
    [
      "an Autonomous task that the person did not write",
      { ...autonomous, promptProvenance: undefined },
      /cannot ask them/,
    ],
  ];

  it.each(refused)("refuses %s, and does not offer them", async (_label, root, message) => {
    const { call, questions, registryFor } = setup({ main: started(), root });
    for (const tool of GPU_RENTAL_TOOL_NAMES) {
      await expect(call("root", tool, rentCall)).rejects.toThrow(message);
    }
    expect(questions).toHaveLength(0);
    expect(world.lambda.requests).toHaveLength(0);
    const offered = registryFor("root").getTools();
    expect(offered.some(({ name }) => name === "gpu_rent")).toBe(false);
  });

  it("refuses in a headless run and where no Studio runs", async () => {
    const { call } = setup({ root: started() });
    process.env.COWORK_HEADLESS = "1";
    await expect(call("root", "gpu_rent", rentCall)).rejects.toThrow("cannot ask them");
    delete process.env.COWORK_HEADLESS;
    setTaskRentals(null);
    await expect(call("root", "gpu_rent", rentCall)).rejects.toThrow("CoWork OS app");
  });

  it("refuses an agent of a Studio project", () => {
    const tools = new GpuRentalTools({} as Any, "root");
    expect(() => tools.assertMayUse(started() as Any, true)).toThrow("Studio project");
    expect(() => tools.assertMayUse(started() as Any, false)).not.toThrow();
  });
});

describe("the other tools", () => {
  const offersCall = { work_minutes: 45, min_gpu_memory_gb: 40 };

  it("reads offers without a question, with cost, key and the disks of the region", async () => {
    const disk = (name: string, region: string) => ({
      id: name,
      name,
      mount_point: `/lambda/nfs/${name}`,
      region: { name: region, description: "" },
      is_in_use: false,
      bytes_used: 0,
    });
    world.lambda.disks = [disk("films", "us-south-1"), disk("far", "us-east-1")];
    world.lambda.keys = [{ id: "k", name: "x", public_key: fakePublicKey(3) }];
    const { call, questions } = setup({ root: started() });
    const { offers } = await call("root", "gpu_rental_offers", offersCall);
    expect(offers).toMatchObject([
      {
        offer_id: rentCall.offer_id,
        usd_per_hour: 4.36,
        estimated_minutes_with_setup: 60,
        estimated_cost_usd: 4.36,
        ssh_key: "CoWork OS's own key",
        disks: [{ name: "films", mount_point: "/lambda/nfs/films", in_use: false }],
      },
    ]);
    expect(offers[0].disks).toHaveLength(1);
    expect(questions).toHaveLength(0);
    expect(JSON.stringify(offers)).not.toContain("test-key-lambda");
    const none = await call("root", "gpu_rental_offers", { min_gpu_memory_gb: 80 });
    expect(none).toMatchObject({ offers: [], offer_count: 0 });
  });

  it("raises a budget only after its own question", async () => {
    let yes = true;
    const { call, questions } = setup(
      { root: started({ accessProfileId: "full_access" }) },
      () => yes,
    );
    await call("root", "gpu_rent", rentCall);
    yes = false;
    const more = { budget_usd: 13.08, reason: "Frames take 60 s, not 40 s." };
    expect(await call("root", "gpu_rental_extend", more)).toMatchObject({
      success: false,
      error: expect.stringContaining("stays at $8.72 and ends the machine in 11"),
    });
    yes = true;
    expect(await call("root", "gpu_rental_extend", more)).toMatchObject({
      success: true,
      budget_usd: 13.08,
    });
    expect(questions).toHaveLength(3);
    expect(questions[2].rentalCard).toMatchObject({
      kind: "extend",
      budgetUsd: 13.08,
      previousBudgetUsd: 8.72,
      stopsAt: T0 + 3 * HOUR - 2 * MINUTE,
      reason: more.reason,
    });
    expect(questions[2].options).toHaveLength(2);
  });

  it("ends the machine without a question and reports the real cost", async () => {
    const { call, questions } = setup({ root: started() });
    await call("root", "gpu_rent", rentCall);
    world.now += 30 * MINUTE;
    const ended = await call("root", "gpu_end_rental");
    expect(ended).toMatchObject({ success: true, state: "ended", estimated_cost_usd: 4.36 });
    expect(ended.final_cost_usd).toBeGreaterThan(2);
    expect(ended.final_cost_usd).toBeLessThan(3);
    expect(ended.billed_minutes).toBeGreaterThanOrEqual(30);
    expect(ended.message).toContain("Lambda confirms that the machine is gone");
    expect(world.lambda.instances).toHaveLength(0);
    expect(questions).toHaveLength(1);
  });

  it("refuses to lose files or jobs until they were listed and given up", async () => {
    const { call } = setup({ root: started() });
    await call("root", "gpu_rent", rentCall);
    left = {
      running: [{ id: "job-1", name: "render" }],
      files: [{ name: "out", files: 3, bytes: 2_500_000, example: "out/1.png" }],
    };
    // Given up before it was shown: does not count.
    const first = await call("root", "gpu_end_rental", { discard_unsaved: true });
    expect(first).toMatchObject({
      success: false,
      ended: false,
      running_jobs: [{ job_id: "job-1", name: "render" }],
      not_downloaded: [{ path: "out", files: 3, megabytes: 2.5, example: "out/1.png" }],
    });
    expect(await call("root", "gpu_end_rental")).toMatchObject({ ended: false });
    // A model is given only the text of a refusal.
    expect(first.error).toContain("the job render (job-1) still runs");
    expect(first.error).toContain("out: 3 files, 2.5 MB, not downloaded, such as out/1.png");
    // More files than were shown: shown again first.
    left.files[0].files = 9;
    expect(await call("root", "gpu_end_rental", { discard_unsaved: true })).toMatchObject({
      ended: false,
      not_downloaded: [{ files: 9 }],
    });
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(await call("root", "gpu_end_rental", { discard_unsaved: true })).toMatchObject({
      state: "ended",
    });
  });

  it("never gives up other work of the person on the machine", async () => {
    const { call } = setup({ root: started() });
    await call("root", "gpu_rent", rentCall);
    world.unfinished = { running: [{ name: "shot 4" } as never], unsaved: [] };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await call("root", "gpu_end_rental", { discard_unsaved: true })).toMatchObject({
        ended: false,
        other_work: ["The Studio job shot 4 runs there"],
      });
    }
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("refuses to end or extend a rental of someone else", async () => {
    const { call, questions } = setup({ root: started(), other: started() });
    const { rental_id } = await call("root", "gpu_rent", rentCall);
    const mine = await service.rent({
      offerId: rentCall.offer_id,
      name: "My own",
      hours: 2,
      capUsd: 20,
      endWhenDone: false,
      shownHourlyUsd: 4.36,
    });
    if (!("rental" in mine)) throw new Error("not rented");
    for (const id of [rental_id, mine.rental.id]) {
      await expect(call("other", "gpu_end_rental", { rental_id: id })).rejects.toThrow(
        "did not rent",
      );
      await expect(
        call("other", "gpu_rental_extend", { rental_id: id, budget_usd: 99, reason: "x" }),
      ).rejects.toThrow("did not rent");
    }
    await expect(call("other", "gpu_end_rental")).rejects.toThrow("rented no machine");
    expect(questions).toHaveLength(1);
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("warns in the status once the budget is nearly used up", async () => {
    const { call } = setup({ root: started() });
    await call("root", "gpu_rent", rentCall);
    const calm = await call("root", "gpu_rental_status");
    expect(calm.warning).toBeUndefined();
    expect(calm.minutes_until_budget_ends_it).toBeGreaterThan(100);
    world.now = T0 + 2 * HOUR - 7 * MINUTE;
    const late = await call("root", "gpu_rental_status");
    expect(late.warning).toContain("ends this machine in 5 minutes");
    expect(late.warning).toContain("gpu_rental_extend");
  });
});
