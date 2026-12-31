/**
 * The Studio tools for CoWork's own agent. A session gets them only while it fills a seat in a
 * film's crew; the registry asks the Studio at the start of each turn. Every call looks the seat
 * up again, so an agent that was removed in the middle of a turn can do nothing more, and no
 * input can name another seat.
 */
import type { Workspace } from "../../../shared/types";
import { STUDIO_LIMITS, type StudioProjectKind } from "../../../shared/studio";
import { GPU_TRANSFER_TIMEOUT_MS, type GpuMachine } from "../../../shared/gpu-machines";
import { resolveSshAddress } from "../../gpu-machines/ssh";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import type { StudioToolLimits } from "../../studio/contracts";
import { getStudioBridge } from "../../studio/crew/bridge";
import {
  STUDIO_READ_TOOLS,
  STUDIO_TOOL_NAMES,
  studioToolsFor,
  type StudioToolName,
} from "../../studio/tools";
import type { AgentDaemon } from "../daemon";
import type { LLMTool } from "../llm/types";
import { recordUntrustedContentRead } from "../security/untrusted-content-source";
import { assertMachineAllowed } from "./gpu-machine-tools";

/** The tools that change something for the crew or on a machine, or hold up the turn. */
export const STUDIO_CHANGE_TOOLS: readonly StudioToolName[] = STUDIO_TOOL_NAMES.filter(
  (name) => !STUDIO_READ_TOOLS.includes(name),
);

/**
 * Tools that hand the words of others to the model, also of agents on a rented server: messages,
 * the titles and notes agents gave their shots and reservations, and the log of a job.
 */
const OUTSIDE_TEXT_TOOLS: ReadonlySet<StudioToolName> = new Set([
  "studio_inbox",
  "studio_wait",
  "studio_status",
  "studio_claim",
  "studio_shot_update",
  "studio_item_update",
  "studio_job_start",
  "studio_job_status",
  "studio_job_stop",
]);

const ANSWER_MARGIN_MS = 30_000;
/** Looks at files or a machine over ssh, but copies nothing. */
const SHORT_CALL_MS = 2 * 60_000;

/** How long the agent waits for a call before it gives up on it. */
export function studioToolTimeoutMs(name: StudioToolName, input: unknown): number {
  if (name === "studio_wait") {
    const asked = Number((input as { seconds?: unknown } | null)?.seconds);
    const seconds = asked > 0 ? Math.min(asked, STUDIO_LIMITS.waitSeconds) : null;
    return (seconds ?? STUDIO_LIMITS.waitSeconds) * 1_000 + ANSWER_MARGIN_MS;
  }
  // The named files are sent before the job starts.
  if (name === "studio_job_start") return GPU_TRANSFER_TIMEOUT_MS + SHORT_CALL_MS;
  return SHORT_CALL_MS;
}

export class StudioTools {
  constructor(
    private workspace: Workspace,
    private readonly daemon: AgentDaemon,
    private readonly taskId: string,
    private readonly resolveAddress: (
      machine: GpuMachine,
    ) => Promise<{ host: string }> = resolveSshAddress,
  ) {}

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  static getToolDefinitions(kind?: StudioProjectKind): LLMTool[] {
    return studioToolsFor(kind).map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as LLMTool["input_schema"],
    }));
  }

  /** Whether this session fills a seat now. */
  async projectKind(): Promise<StudioProjectKind | null> {
    const seat = await getStudioBridge()?.seatForTask(this.taskId);
    return seat ? (seat.kind ?? "film") : null;
  }

  async execute(
    name: StudioToolName,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<{ success: true; text: string }> {
    signal?.throwIfAborted();
    const bridge = getStudioBridge();
    if (!bridge) throw new Error("The Studio is not running, so its tools can't be used now.");
    const seat = await bridge.seatForTask(this.taskId);
    if (!seat) throw new Error("This session is not part of a project crew any more.");
    if (!studioToolsFor(seat.kind).some((tool) => tool.name === name))
      throw new Error("This tool is unavailable in this project.");
    if (name === "studio_job_start") this.assertNetworkAllowed();
    const result = await bridge.call(seat.seatId, name, input ?? {}, signal, this.limits(name));
    // A refusal can quote another agent's reservation note or the name it gave a job.
    if (OUTSIDE_TEXT_TOOLS.has(name)) {
      recordUntrustedContentRead(this.daemon, this.taskId, "channel", "studio://messages", name);
    }
    if (!result.ok) throw new Error(result.text);
    return { success: true, text: result.text };
  }

  /**
   * The rules for files and addresses that gpu_upload and the other GPU tools go by. Read at the
   * moment they are asked, because the person can change the session's access meanwhile.
   */
  private limits(toolName: StudioToolName): StudioToolLimits {
    const { daemon, taskId, resolveAddress } = this;
    return {
      mayUse: (file, operation) =>
        evaluateWorkspaceFilesystemAccess(this.workspace, file, operation).decision === "allow",
      reach: (machine) =>
        assertMachineAllowed({
          machine,
          toolName,
          workspace: this.workspace,
          daemon,
          taskId,
          resolveAddress,
        }),
    };
  }

  /**
   * The Studio checks that the person opened the machine to this film. That can't widen what
   * the session itself may do: one without network access sends nothing to another computer.
   */
  private assertNetworkAllowed(): void {
    const { network, accessNetworkMode } = this.workspace.permissions;
    if (network && accessNetworkMode !== "disabled") return;
    throw new Error(
      "This session has no network access, so it can't start a job on another machine. The user can change that in the session's access settings.",
    );
  }
}
