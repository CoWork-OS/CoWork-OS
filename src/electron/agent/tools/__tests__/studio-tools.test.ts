import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolBoundaryClass } from "../../../../shared/tool-boundaries";
import { CONTEXT_TOOL_RESTRICTIONS, type Workspace } from "../../../../shared/types";
import { setStudioBridge, type StudioBridge } from "../../../studio/crew/bridge";
import { STUDIO_READ_TOOLS, STUDIO_TOOL_NAMES, STUDIO_TOOLS } from "../../../studio/tools";
import { PermissionEngine } from "../../runtime/PermissionEngine";
import { ToolFailureTracker } from "../../executor-helpers";
import { evaluateToolAvailability, evaluateToolPolicy } from "../../tool-policy-engine";
import { ToolRegistry } from "../registry";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { getDefaultRuntimeToolMetadata } from "../runtime-tool-definition";
import { StudioTools, studioToolTimeoutMs } from "../studio-tools";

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

const workspaceWith = (permissions: object = {}) =>
  ({
    id: "ws",
    name: "Film",
    path: "/mock/film",
    createdAt: 0,
    permissions: {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
      ...permissions,
    },
  }) as Workspace;

let seats: Map<string, string>;
let call: ReturnType<typeof vi.fn<StudioBridge["call"]>>;
let seatForTask: ReturnType<typeof vi.fn<StudioBridge["seatForTask"]>>;

beforeEach(() => {
  seats = new Map([["t1", "seat-1"]]);
  call = vi.fn<StudioBridge["call"]>(async (_seat, tool) => ({ ok: true, text: `did ${tool}` }));
  seatForTask = vi.fn(async (taskId: string) => {
    const seatId = seats.get(taskId);
    return seatId ? { seatId } : null;
  });
  setStudioBridge({
    seatForTask,
    tools: STUDIO_TOOLS,
    call,
    mcpFor: async () => {
      throw new Error("not used here");
    },
    openMcpTurn: () => () => undefined,
  });
});
afterEach(() => setStudioBridge(null));

describe("what each list says about the Studio tools", () => {
  it.each(["group", "public"] as const)("keeps them out of a %s chat", (context) => {
    expect(CONTEXT_TOOL_RESTRICTIONS[context].deniedTools).toEqual(
      expect.arrayContaining([...STUDIO_TOOL_NAMES]),
    );
  });

  it("counts only what runs on a rented machine as a remote machine", () => {
    const remote = STUDIO_TOOL_NAMES.filter((name) => toolBoundaryClass(name) === "remote_machine");
    expect(remote).toEqual(["studio_job_start", "studio_job_stop"]);
    expect(STUDIO_TOOL_NAMES.every((name) => toolBoundaryClass(name))).toBe(true);
  });

  it("always shows them, lets them be stopped, and runs only lookups side by side", () => {
    for (const name of STUDIO_TOOL_NAMES) {
      const metadata = getDefaultRuntimeToolMetadata(name);
      const reads = STUDIO_READ_TOOLS.includes(name);
      expect(metadata, name).toMatchObject({
        readOnly: reads,
        concurrencyClass: reads ? "read_parallel" : "serial_only",
        interruptBehavior: "cancel",
        exposure: "always",
        deferLoad: false,
      });
      expect(evaluateToolAvailability(name, { taskText: "Fix it" } as Any).decision).toBe("allow");
    }
  });

  it("lets a planning agent look and listen, but not act for the crew", () => {
    const allowed = STUDIO_TOOL_NAMES.filter(
      (name) => evaluateToolPolicy(name, { executionMode: "plan" }).decision === "allow",
    );
    expect(allowed).toEqual(["studio_status", "studio_inbox", "studio_wait", "studio_job_status"]);
  });

  it("turns the render jobs off together with the other tools for GPU machines", () => {
    for (const name of ["studio_job_start", "studio_job_status", "studio_job_stop"]) {
      expect(BuiltinToolsSettingsManager.getToolCategory(name), name).toBe("webfetch");
    }
  });

  it("keeps a tool that the Studio refused, because the refusal is its answer", () => {
    const tracker = new ToolFailureTracker();
    for (let i = 0; i < 12; i++) {
      const held = "Not reserved, someone else has it. @light holds shot:s3.";
      expect(tracker.recordFailure("studio_claim", held, { target: "shot:s3" })).toBe(false);
    }
    expect(tracker.isDisabled("studio_claim")).toBe(false);
  });

  it("waits longer than the longest answer takes", () => {
    expect(studioToolTimeoutMs("studio_wait", { seconds: 60 })).toBe(90_000);
    for (const seconds of [undefined, "x", -5, 9_999]) {
      expect(studioToolTimeoutMs("studio_wait", { seconds })).toBe(330_000);
    }
    // Files are uploaded first.
    expect(studioToolTimeoutMs("studio_job_start", {})).toBeGreaterThan(40 * 60_000);
  });
});

describe("StudioTools", () => {
  const recordSensitiveSourceRead = vi.fn();
  const logEvent = vi.fn();
  const tools = (taskId = "t1", permissions = {}) =>
    new StudioTools(
      workspaceWith(permissions),
      { recordSensitiveSourceRead, logEvent } as Any,
      taskId,
      async ({ host }) => ({ host }),
    );
  beforeEach(() => recordSensitiveSourceRead.mockClear());

  it("acts for the seat of its own session, whatever the input names", async () => {
    const { signal } = new AbortController();
    const input = { to: ["light"], body: "Ready", seatId: "seat-9" };
    expect(await tools().execute("studio_send", input, signal)).toEqual({
      success: true,
      text: "did studio_send",
    });
    expect(call).toHaveBeenCalledWith("seat-1", "studio_send", input, signal, expect.anything());
  });

  it("stops working as soon as the agent is removed or the Studio is gone", async () => {
    const own = tools();
    await own.execute("studio_status", {});
    seats.clear();
    await expect(own.execute("studio_status", {})).rejects.toThrow("not part of a project crew");
    setStudioBridge(null);
    await expect(own.execute("studio_status", {})).rejects.toThrow("not running");
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("reports a refusal of the Studio as a failed call", async () => {
    call.mockResolvedValue({ ok: false, text: "@light holds shot s3." });
    await expect(tools().execute("studio_claim", { target: "shot:s3" })).rejects.toThrow(
      "@light holds shot s3.",
    );
    expect(recordSensitiveSourceRead).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ trustLevel: "untrusted", path: "studio://messages" }),
    );
  });

  it("marks what other agents wrote as outside text, and nothing else", async () => {
    await tools().execute("studio_send", {});
    expect(recordSensitiveSourceRead).not.toHaveBeenCalled();
    for (const tool of [
      "studio_inbox",
      "studio_wait",
      "studio_status",
      "studio_shot_update",
      "studio_claim",
      "studio_job_start",
      "studio_job_status",
      "studio_job_stop",
    ] as const) {
      recordSensitiveSourceRead.mockClear();
      await tools().execute(tool, {});
      expect(recordSensitiveSourceRead, tool).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ trustLevel: "untrusted", path: "studio://messages" }),
      );
    }
  });

  it("tells the Studio what the session itself may read and reach", async () => {
    const limitsFor = async (permissions: object) => {
      await tools("t1", permissions).execute("studio_job_status", {});
      return call.mock.calls.at(-1)![4]!;
    };
    const box = { id: "m1", name: "Box", host: "gpu.example.com" };
    const open = await limitsFor({});
    expect(open.mayUse("/mock/film/src/scene.py", "read")).toBe(true);
    await expect(open.reach(box)).resolves.toBeUndefined();

    const narrow = await limitsFor({
      accessNetworkMode: "enabled",
      accessDomainRules: [{ pattern: "gpu.example.com", access: "deny" }],
      accessFilesystemRules: [{ path: "/mock/film/private", access: "deny" }],
    });
    expect(narrow.mayUse("/mock/film/private/plan.md", "read")).toBe(false);
    expect(narrow.mayUse("/mock/film/src/scene.py", "read")).toBe(true);
    await expect(narrow.reach(box)).rejects.toThrow("Network access to Box is not allowed");
  });

  it.each([{ network: false }, { accessNetworkMode: "disabled" }])(
    "starts no job on another machine in a session with %o",
    async (permissions) => {
      const offline = tools("t1", permissions);
      await expect(offline.execute("studio_job_start", {})).rejects.toThrow("no network access");
      await offline.execute("studio_job_status", {});
      expect(call.mock.calls.map(([, tool]) => tool)).toEqual(["studio_job_status"]);
    },
  );

  it("does nothing for a call that was stopped before it began", async () => {
    const stopped = AbortSignal.abort();
    await expect(tools().execute("studio_send", {}, stopped)).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("the registry", () => {
  const requestApproval = vi.fn();
  const registryFor = (taskId: string, permissions = {}) => {
    const workspace = workspaceWith(permissions);
    const daemon = {
      logEvent: vi.fn(),
      registerArtifact: vi.fn(),
      getTaskById: async () => ({ id: taskId, status: "executing", workspaceId: "ws" }),
      recordSensitiveSourceRead: vi.fn(),
      requestApproval,
      evaluateToolPermission: async (_taskId: string, request: Any) =>
        PermissionEngine.evaluate({ workspace, mode: "default", rules: [], ...request }),
    };
    return new ToolRegistry(workspace, daemon as Any, taskId);
  };
  const offered = (registry: ToolRegistry) =>
    registry
      .getTools()
      .map((tool) => tool.name)
      .filter((name) => name.startsWith("studio_"));

  it("switches the provider catalog with the current project, without film-only tools on general work", async () => {
    const crew = registryFor("t1");
    await crew.refreshStudioSeat();
    expect(crew.hasFilmSeat()).toBe(true);
    seatForTask.mockResolvedValueOnce({ seatId: "seat-1", kind: "writing" });
    await crew.refreshStudioSeat();
    expect(crew.hasFilmSeat()).toBe(false);
    expect(crew.hasStudioSeat()).toBe(true);
    expect(offered(crew)).toContain("studio_item_update");
    expect(offered(crew)).not.toContain("studio_shot_update");
    expect(crew.getToolDescriptions()).not.toContain("studio_shot_update");
    await crew.refreshStudioSeat();
    expect(offered(crew)).toContain("studio_shot_update");
  });

  it("offers them only while the session fills a seat", async () => {
    const [crew, other] = [registryFor("t1"), registryFor("t2")];
    expect(offered(crew)).toEqual([]);
    await crew.refreshStudioSeat();
    await other.refreshStudioSeat();
    expect(offered(crew).sort()).toEqual([...STUDIO_TOOL_NAMES].sort());
    expect(crew.hasStudioSeat()).toBe(true);
    expect(offered(other)).toEqual([]);
    expect(crew.getTools().some((t) => t.name === "gemini_create_media")).toBe(true);
    expect(other.getTools().some((t) => t.name === "gemini_create_media")).toBe(false);
    expect(getDefaultRuntimeToolMetadata("gemini_create_media")).toMatchObject({
      readOnly: false,
      interruptBehavior: "cancel",
      exposure: "always",
      deferLoad: false,
    });
    expect(crew.getToolDescriptions()).toContain("studio_status");
    expect(other.getToolDescriptions()).not.toContain("studio_");

    // A failing lookup says nothing, so the last answer stays.
    seatForTask.mockRejectedValueOnce(new Error("busy"));
    await crew.refreshStudioSeat();
    expect(offered(crew)).toHaveLength(STUDIO_TOOL_NAMES.length);
    seats.clear();
    await crew.refreshStudioSeat();
    expect(offered(crew)).toEqual([]);
  });

  it("keeps offering them when a message in the middle of a step rebuilds the registry", async () => {
    const [crew, other] = [registryFor("t1"), registryFor("t2")];
    await crew.refreshStudioSeat();
    await other.refreshStudioSeat();

    const rebuilt = registryFor("t1");
    rebuilt.adoptMembershipsFrom(crew);
    expect(offered(rebuilt).sort()).toEqual([...STUDIO_TOOL_NAMES].sort());
    expect(rebuilt.getTools().some((t) => t.name === "gemini_create_media")).toBe(true);

    const outsider = registryFor("t2");
    outsider.adoptMembershipsFrom(other);
    expect(offered(outsider)).toEqual([]);

    // The next look still decides, so a seat that was given up does not stay.
    seats.clear();
    await rebuilt.refreshStudioSeat();
    expect(offered(rebuilt)).toEqual([]);
  });

  it("asks no second time for a job, because the person opened the machine in the Studio", async () => {
    const profile = {
      accessProfileId: "workspace",
      accessSandboxMode: "workspace-write",
      accessApprovalPolicy: "on-request",
      accessNetworkMode: "on-request",
    };
    for (const permissions of [{}, profile]) {
      const registry = registryFor("t1", permissions);
      await registry.refreshStudioSeat();
      const input = { machine: "box", name: "render s3", command: "python3 render.py" };
      const result = await registry.executeTool("studio_job_start", input);
      expect(result).toMatchObject({ text: "did studio_job_start" });
    }
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it("refuses a call of a session without a seat", async () => {
    await expect(registryFor("t2").executeTool("studio_status", {})).rejects.toThrow("crew");
    expect(call).not.toHaveBeenCalled();
  });
});
