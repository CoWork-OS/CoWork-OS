import { beforeEach, describe, expect, it, vi } from "vitest";
import { GPU_TOOL_NAMES, type GpuMachine } from "../../../../shared/gpu-machines";
import { clearGpuMachineConsentsForTesting } from "../../../gpu-machines/consent";
import { GpuMachineSshError } from "../../../gpu-machines/ssh";
import { ToolFailureTracker } from "../../executor-helpers";
import { buildNormalizedToolResult } from "../../executor-tool-execution-utils";
import { normalizeToolOutcome, projectToolResult } from "../../runtime/tool-outcome";
import { evaluateToolAvailability } from "../../tool-policy-engine";
import { GpuMachineTools } from "../gpu-machine-tools";
import { getDefaultRuntimeToolMetadata } from "../runtime-tool-definition";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

const JOB = "root-render-9b1c2d";
const a10: GpuMachine = { id: "m1", name: "Lambda A10", host: "203.0.113.5", hourlyUsd: 1.2 };
const h100: GpuMachine = { id: "m2", name: "H100", host: "203.0.113.6" };

const jobStatus = (state: string, extra = "") =>
  `state=${state}\n${extra}elapsed=60\nlimit=7200\nsize=12\nlog:\nframe 1 of 9\n`;

function setup(
  options: { machines?: GpuMachine[]; taskId?: string; events?: boolean; permissions?: Any } = {},
) {
  const parents: Record<string, string | undefined> = { child: "root" };
  const run = vi.fn(async (..._args: Any[]) => ({
    exitCode: 0,
    stdout: "",
    stderr: "",
    truncated: false,
  }));
  const daemon = {
    logEvent: vi.fn(),
    getTaskById: vi.fn(async (id: string) => ({ id, parentTaskId: parents[id] })),
    getTaskConsentAuthority: vi.fn(async () => "rights"),
    requestApproval: vi.fn(async () => true),
    hasEventWaitSupport: () => options.events !== false,
    beginEventWait: vi.fn(async (_taskId: string, input: Any) => ({
      triggerId: "trigger",
      expiresAt: Date.now() + input.timeoutMs,
    })),
  };
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  const tools = new GpuMachineTools(
    {
      id: "ws",
      path: "/tmp/ws",
      permissions: options.permissions ?? { read: true, write: true, network: true },
    } as Any,
    daemon as Any,
    options.taskId ?? "root",
    {
      run: run as Any,
      listMachines: () => options.machines ?? [a10],
      resolveAddress: async (machine) => ({ host: machine.host }),
      sleep: async (ms) => {
        clock += ms;
      },
    },
  );
  const answer = (stdout: string) =>
    run.mockResolvedValue({ exitCode: 0, stdout, stderr: "", truncated: false });
  const updates = () =>
    daemon.logEvent.mock.calls
      .filter(([, type]) => type === "gpu_job_updated")
      .map(([taskId, , payload]) => [taskId, payload.state]);
  return { tools, run, daemon, answer, updates };
}

beforeEach(() => {
  vi.restoreAllMocks();
  clearGpuMachineConsentsForTesting();
});

describe("GPU machine tools", () => {
  it("defines every tool, with a description the model providers accept", () => {
    const definitions = GpuMachineTools.getToolDefinitions();
    expect(definitions.map((tool) => tool.name).sort()).toEqual([...GPU_TOOL_NAMES].sort());
    for (const tool of definitions) {
      expect(tool.description.length, tool.name).toBeLessThanOrEqual(420);
      const properties = Object.keys(tool.input_schema.properties);
      // The agent names a machine; where and how to connect stays with the person.
      expect(properties).not.toEqual(expect.arrayContaining(["host"]));
      expect(properties).not.toEqual(expect.arrayContaining(["identity_file"]));
    }
  });

  it("lists machines without connecting, and without giving away their addresses", async () => {
    const { tools, run } = setup({ machines: [a10, h100] });
    const result = await tools.execute("gpu_machines", {});
    expect(result.machines).toEqual([{ name: "Lambda A10", usd_per_hour: 1.2 }, { name: "H100" }]);
    expect(JSON.stringify(result)).not.toContain("203.0.113");
    expect(run).not.toHaveBeenCalled();
  });

  it("asks which machine to use when there are several", async () => {
    const { tools, run } = setup({ machines: [a10, h100] });
    await expect(tools.execute("gpu_run_command", { command: "ls" })).rejects.toThrow(
      "Set machine to one of: Lambda A10, H100.",
    );
    await tools.execute("gpu_run_command", { command: "ls", machine: "h100" });
    expect(run.mock.calls[0][0]).toBe(h100);
  });

  it("does not connect when the workspace has no network access", async () => {
    const { tools, run } = setup({ permissions: { read: true, network: false } });
    await expect(tools.execute("gpu_run_command", { command: "ls" })).rejects.toThrow(
      "is not allowed",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("reaches a machine with a private address, which the person typed in Settings", async () => {
    const { tools } = setup({ machines: [{ ...a10, host: "10.0.0.7" }] });
    await expect(tools.execute("gpu_run_command", { command: "ls" })).resolves.toMatchObject({
      success: true,
    });
  });

  it("gives a sub-agent the folder and the permission of the task it works for", async () => {
    const { tools, run, daemon } = setup({ taskId: "child" });
    await tools.execute("gpu_run_command", { command: "ls" });
    expect(run.mock.calls[0][1]).toContain("cowork/root");
    expect(await tools.requestConsent({})).toBe(true);
    expect(daemon.requestApproval.mock.calls[0].slice(0, 2)).toEqual(["child", "external_service"]);
  });

  it("shows a sub-agent's job in its own task and in the person's, once per state", async () => {
    const { tools, answer, updates } = setup({ taskId: "child" });
    answer("started\n");
    const started = await tools.execute("gpu_job_start", {
      name: "render",
      command: "./render",
      max_hours: 2,
    });
    expect(started).toMatchObject({ state: "running", highest_cost_usd: 2.4 });
    answer(jobStatus("running"));
    await tools.execute("gpu_job_status", { job_id: started.job_id });
    answer(jobStatus("ended", "exit=0\n"));
    await tools.execute("gpu_job_status", { job_id: started.job_id });
    expect(updates()).toEqual([
      ["child", "running"],
      ["root", "running"],
      ["child", "finished"],
      ["root", "finished"],
    ]);
  });

  describe("when the connection breaks while a job starts", () => {
    const input = { name: "render", command: "./render", max_hours: 2 };
    const broken = new GpuMachineSshError("SSH to Lambda A10 failed.");

    it("carries on with a job that runs all the same", async () => {
      const { tools, run, answer, updates } = setup();
      answer(jobStatus("running"));
      run.mockRejectedValueOnce(broken);
      const started = await tools.execute("gpu_job_start", input);
      expect(started).toMatchObject({ success: true, state: "running" });
      expect(run.mock.calls[1][1]).toContain(`'${started.job_id}'`);
      expect(updates()).toEqual([["root", "running"]]);
    });

    it("ends that job when the person stopped the task", async () => {
      const { tools, run, answer, updates } = setup();
      const abort = new AbortController();
      answer(jobStatus("ended", "exit=143\nstopped=1\n"));
      run.mockImplementationOnce(async () => {
        abort.abort();
        throw broken;
      });
      run.mockResolvedValueOnce({
        exitCode: 0,
        stdout: jobStatus("running"),
        stderr: "",
        truncated: false,
      });
      await expect(tools.execute("gpu_job_start", input, abort.signal)).rejects.toThrow("failed");
      expect(updates()).toEqual([
        ["root", "running"],
        ["root", "stopped"],
      ]);
    });

    it("fails when nothing started, and names the job when that cannot be told", async () => {
      const { tools, run, answer, updates } = setup();
      answer("state=missing\n");
      run.mockRejectedValueOnce(broken);
      await expect(tools.execute("gpu_job_start", input)).rejects.toThrow(/failed\.$/);
      run.mockRejectedValue(broken);
      await expect(tools.execute("gpu_job_start", input)).rejects.toThrow(
        /check root-render-[a-f0-9]{6} with gpu_job_status/,
      );
      expect(updates()).toEqual([]);
    });
  });

  it("returns a short job's result directly", async () => {
    const { tools, run, daemon, answer } = setup();
    answer(jobStatus("ended", "exit=0\n"));
    run.mockResolvedValueOnce({
      exitCode: 0,
      stdout: jobStatus("running"),
      stderr: "",
      truncated: false,
    });
    await expect(tools.execute("gpu_job_wait", { job_id: JOB })).resolves.toMatchObject({
      state: "finished",
      log: "frame 1 of 9\n",
    });
    expect(daemon.beginEventWait).not.toHaveBeenCalled();
  });

  it("parks the task for a long job until a little after the job's own limit", async () => {
    const { tools, daemon, answer } = setup();
    answer(jobStatus("running"));
    await expect(tools.execute("gpu_job_wait", { job_id: JOB })).resolves.toMatchObject({
      status: "waiting",
    });
    const [taskId, wait] = daemon.beginEventWait.mock.calls[0];
    expect(taskId).toBe("root");
    expect(wait).toMatchObject({
      source: "gpu_job",
      reason: "GPU job render on Lambda A10",
      timeoutMs: (7_200 - 60) * 1_000 + 15 * 60_000,
      conditions: [
        { field: "machine_id", operator: "equals", value: "m1" },
        { field: "job_id", operator: "equals", value: JOB },
      ],
    });
  });

  it("asks to be called again where the task cannot be parked", async () => {
    const { tools, daemon, answer } = setup({ events: false });
    answer(jobStatus("running"));
    const result = await tools.execute("gpu_job_wait", { job_id: JOB });
    expect(result.message).toContain("Call gpu_job_wait again");
    expect(daemon.beginEventWait).not.toHaveBeenCalled();
  });

  it("gives the model the log of a failed job, and keeps the tools usable", async () => {
    const { tools, answer } = setup();
    answer(jobStatus("ended", "exit=127\n"));
    const result = await tools.execute("gpu_job_wait", { job_id: JOB });
    const seen = projectToolResult(result, normalizeToolOutcome(result)) as Any;
    const { toolResult } = buildNormalizedToolResult({
      toolName: "gpu_job_wait",
      toolUseId: "call",
      result: seen,
      rawResult: JSON.stringify(seen),
      sanitizeToolResult: (_name: string, text: string) => text,
      getToolFailureReason: () => seen.error,
    } as Any);
    const content = String(toolResult.content);
    expect(content).toContain("render: The job failed with exit code 127.");
    expect(content).toContain("frame 1 of 9");

    const tracker = new ToolFailureTracker();
    for (let count = 0; count < 12; count += 1) {
      expect(tracker.recordFailure("gpu_job_wait", result.error as string, {}, result)).toBe(false);
      expect(tracker.recordFailure("gpu_run_command", "x", {}, { exitCode: 1 })).toBe(false);
    }
    expect(tracker.isDisabled("gpu_run_command")).toBe(false);
  });

  it("reports a stopped job as a problem only when the agent did not ask for it", async () => {
    const { tools, answer } = setup();
    answer(jobStatus("ended", "exit=143\nstopped=1\n"));
    expect(await tools.execute("gpu_job_stop", { job_id: JOB })).toMatchObject({ success: true });
    expect(await tools.execute("gpu_job_status", { job_id: JOB })).toMatchObject({
      success: false,
      error: "render: The job was stopped.",
    });
  });

  it("refuses ids, limits and GPU numbers that make no sense", async () => {
    const { tools, run } = setup();
    for (const [name, input] of [
      ["gpu_job_status", { job_id: "../x" }],
      ["gpu_job_start", { name: "x", command: "x", max_hours: 1_000 }],
      ["gpu_run_command", { command: "x", gpus: ["0; id"] }],
      ["gpu_download", { path: "../../.ssh/id_ed25519" }],
      ["gpu_upload", { path: "scene", to: "/etc" }],
    ] as const) {
      await expect(tools.execute(name, input), name).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
  });
});

describe("offering the GPU tools", () => {
  it("does not make them compete with other optional tools for a place", () => {
    for (const name of GPU_TOOL_NAMES) {
      expect(getDefaultRuntimeToolMetadata(name).deferLoad, name).toBe(false);
    }
  });

  const decide = (tool: string, taskText: string, recentlyUsedTools: string[] = []) =>
    evaluateToolAvailability(tool, {
      taskText,
      recentlyUsedTools: new Set(recentlyUsedTools),
    } as Any).decision;

  it("waits for a task that needs a GPU, or for the agent to look at the machines", () => {
    expect(decide("gpu_job_start", "Render this scene on my Lambda GPU")).toBe("allow");
    expect(decide("gpu_job_start", "Write a birthday card")).toBe("defer");
    expect(decide("gpu_job_start", "Write a birthday card", ["gpu_machines"])).toBe("allow");
  });
});
