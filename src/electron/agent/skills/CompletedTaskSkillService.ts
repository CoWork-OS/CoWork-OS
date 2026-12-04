import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { canSaveCompletedTaskAsSkill } from "../../../shared/completed-task-skill";
import type {
  ApproveCompletedTaskSkill,
  ApprovedTaskSkillVersion,
  CompletedTaskSkillDraft,
  SkillDraftContent,
} from "../../../shared/completed-task-skill";
import type { CustomSkill, Task, TaskEvent, Workspace } from "../../../shared/types";
import { redactSecrets } from "../../memory/sensitive-content";
import { assertWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { WorkspaceArtifactEvidenceInspector } from "../../sessions/WorkspaceArtifactEvidenceInspector";
import { type CustomSkillLoader, skillIdFromName } from "../custom-skill-loader";

export const COMPLETED_TASK_SKILL_EVENTS = ["step_completed", "skill_applied", "tool_call"];
const SAFE_SKILL_ID = /^[a-z0-9][a-z0-9-]{0,95}$/;
const SAFE_TOOL_NAME = /^[a-z][a-z0-9_]{0,95}$/i;
const MAX_VERSIONS = 10;
const inspector = new WorkspaceArtifactEvidenceInspector({ maxBytes: 512 * 1024 });
const draftContentSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(400),
    prompt: z.string().trim().min(1).max(20_000),
  })
  .strict();

export const approveCompletedTaskSkillSchema = z
  .object({
    taskId: z.string().uuid(),
    id: z.string().regex(SAFE_SKILL_ID),
    currentDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    change: z.union([
      z.object({ content: draftContentSchema }).strict(),
      z.object({ restoreVersion: z.number().int().positive() }).strict(),
    ]),
  })
  .strict();

const historySchema = z.object({
  originTaskId: z.string(),
  versions: z
    .array(
      draftContentSchema.extend({
        version: z.number().int().positive(),
        sourceTaskId: z.string(),
        approvedAt: z.number().finite().nonnegative(),
        restoredFrom: z.number().int().positive().optional(),
      }),
    )
    .nonempty()
    .max(MAX_VERSIONS),
});

function summaryLine(value: unknown, limit: number): string {
  return typeof value === "string"
    ? redactSecrets(value).text.replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}

function approvedContent(content: SkillDraftContent): SkillDraftContent {
  const parsed = draftContentSchema.parse(content);
  for (const value of Object.values(parsed)) {
    if (redactSecrets(value).text !== value) {
      throw new Error("Remove credentials and sensitive tokens from the skill before approval.");
    }
  }
  return parsed;
}

export function draftSkillFromCompletedTask(task: Task, events: TaskEvent[]): SkillDraftContent {
  const title = summaryLine(task.title, 92) || "Completed task";
  const steps = new Map<string, string>();
  const tools = new Set<string>();
  for (const event of events) {
    const payload = event.payload as {
      step?: { id?: string; description?: string };
      tool?: string;
      toolName?: string;
    };
    const type = String(event.legacyType || event.type);
    if (type === "step_completed" && payload.step?.id && steps.size < 12) {
      const description = summaryLine(payload.step.description, 250);
      if (description) steps.set(payload.step.id, description);
    }
    const tool = payload.toolName || payload.tool;
    if (
      type === "tool_call" &&
      typeof tool === "string" &&
      SAFE_TOOL_NAME.test(tool) &&
      tools.size < 12
    ) {
      tools.add(tool);
    }
  }
  const verified = Array.from(
    new Set(
      task.agentConfig?.goalMode?.evidence
        ?.filter(({ passed }) => passed)
        .map(({ check }) => check.type) ?? [],
    ),
  );
  return {
    name: title,
    description: `Repeat the workflow from “${title}” with the current task’s inputs.`,
    prompt: [
      "Use the current request to identify inputs, output destinations, and the expected outcome.",
      "",
      "## Steps",
      ...(steps.size
        ? Array.from(steps.values(), (step, index) => `${index + 1}. ${step}`)
        : [`1. Review the current request and carry out the workflow for “${title}”.`]),
      "",
      "## Access and approvals",
      ...(tools.size
        ? [`Tools observed in the completed run: ${Array.from(tools).join(", ")}.`]
        : []),
      "Confirm the workspace and required connector access. Use the current permissions and obtain any required approvals.",
      "",
      "## Verification",
      ...(verified.length
        ? [
            `The source run passed these types of checks: ${verified.join(", ")}. Collect equivalent evidence using the current inputs.`,
          ]
        : []),
      "Inspect the actual output against the requested result. Collect current evidence for each completion criterion before reporting success.",
      "",
      "## Recovery",
      "If an input is missing or access is blocked, report the prerequisite. If an external effect is uncertain, check its state before attempting another change. Recheck any failed result after the correction.",
    ].join("\n"),
  };
}

export class CompletedTaskSkillService {
  constructor(private readonly loader: CustomSkillLoader) {}

  draft(workspace: Workspace, task: Task, events: TaskEvent[]): CompletedTaskSkillDraft {
    if (
      !canSaveCompletedTaskAsSkill(task) ||
      workspace.id !== task.workspaceId ||
      workspace.isTemp
    ) {
      throw new Error("Save as skill requires a completed task in a persistent workspace.");
    }
    this.skillDirectory(workspace, "read");
    const loader = this.loader.forWorkspace(workspace.path);
    const appliedIds = events
      .filter(({ type, legacyType }) => String(legacyType || type) === "skill_applied")
      .map(({ payload }) => (payload as { skillId?: string }).skillId)
      .filter((id): id is string => typeof id === "string" && SAFE_SKILL_ID.test(id));
    const related = [...new Set(appliedIds.reverse())];
    const authored = loader
      .listSkills()
      .find(
        (skill) =>
          skill.source === "workspace" &&
          skill.metadata?.completedTaskHistory?.originTaskId === task.id,
      );
    if (authored) related.unshift(authored.id);
    for (const id of related) {
      if (!SAFE_SKILL_ID.test(id)) continue;
      const latest = this.read(workspace, id);
      if (!latest?.history) continue;
      const { name, description, prompt } = latest.skill;
      const candidate = draftSkillFromCompletedTask(task, events);
      return {
        id,
        workspaceName: workspace.name,
        currentDigest: latest.digest,
        content: {
          name,
          description,
          prompt:
            latest.history.versions.at(-1)?.sourceTaskId === task.id
              ? prompt
              : `${prompt}\n\n## Notes from a later run\n\n${candidate.prompt}`.slice(0, 20_000),
        },
        versions: latest.history.versions,
      };
    }

    const content = draftSkillFromCompletedTask(task, events);
    const suffix = createHash("sha256").update(task.id).digest("hex").slice(0, 8);
    const base = `${skillIdFromName(content.name)}-${suffix}`;
    let id = base;
    for (let index = 2; loader.getSkill(id) || this.read(workspace, id); index++)
      id = `${base}-${index}`;
    return { id, workspaceName: workspace.name, currentDigest: null, versions: [], content };
  }

  approve(
    workspace: Workspace,
    task: Task,
    events: TaskEvent[],
    request: ApproveCompletedTaskSkill,
  ): CompletedTaskSkillDraft {
    const draft = this.draft(workspace, task, events);
    if (
      request.taskId !== task.id ||
      request.id !== draft.id ||
      request.currentDigest !== draft.currentDigest
    ) {
      throw new Error(
        "The skill changed since this review opened. Reopen the draft to review the current version.",
      );
    }
    const directory = this.skillDirectory(workspace, "write");
    const current = this.read(workspace, draft.id);
    if ((current?.digest ?? null) !== draft.currentDigest) {
      throw new Error("The skill changed during review. Reopen the draft to continue.");
    }
    let content: SkillDraftContent;
    let restoredFrom: number | undefined;
    if ("restoreVersion" in request.change) {
      const { restoreVersion } = request.change;
      const version = draft.versions.find((entry) => entry.version === restoreVersion);
      if (!version) throw new Error("This version is no longer available.");
      restoredFrom = version.version;
      content = { name: version.name, description: version.description, prompt: version.prompt };
    } else {
      content = approvedContent(request.change.content);
    }
    const version: ApprovedTaskSkillVersion = {
      ...content,
      version: (draft.versions.at(-1)?.version ?? 0) + 1,
      sourceTaskId: task.id,
      approvedAt: Date.now(),
      ...(restoredFrom === undefined ? {} : { restoredFrom }),
    };
    const versions = [...draft.versions, version].slice(-MAX_VERSIONS);
    const destination = assertWorkspaceFilesystemAccess(
      workspace,
      path.join(directory, `${draft.id}.json`),
      "write",
      "approved workspace skill",
    );
    const json = JSON.stringify(
      {
        icon: "📋",
        type: "task",
        enabled: true,
        invocation: { disableModelInvocation: true },
        ...current?.skill,
        ...content,
        id: draft.id,
        source: "workspace",
        filePath: destination,
        metadata: {
          ...current?.skill.metadata,
          version: String(version.version),
          completedTaskHistory: {
            originTaskId: current?.history?.originTaskId ?? task.id,
            versions,
          },
        },
      } satisfies CustomSkill,
      null,
      2,
    );
    fs.mkdirSync(directory, { recursive: true });
    const temporary = path.join(directory, `.${draft.id}.${randomUUID()}.tmp`);
    assertWorkspaceFilesystemAccess(workspace, temporary, "write", "approved workspace skill");
    try {
      fs.writeFileSync(temporary, json, { encoding: "utf8", mode: 0o600, flag: "wx" });
      if (current) fs.renameSync(temporary, destination);
      else fs.linkSync(temporary, destination);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return {
      ...draft,
      content,
      versions,
      currentDigest: createHash("sha256").update(json).digest("hex"),
    };
  }

  private skillDirectory(workspace: Workspace, action: "read" | "write"): string {
    const directory = path.join(fs.realpathSync(workspace.path), "skills");
    try {
      if (!fs.lstatSync(directory).isDirectory()) {
        throw new Error("The workspace skills path must be a directory in this workspace.");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return assertWorkspaceFilesystemAccess(workspace, directory, action, "workspace skills");
  }

  private read(workspace: Workspace, id: string) {
    const file = inspector.snapshot(workspace, `skills/${id}.json`);
    if (file.status === "missing") return undefined;
    if (file.status !== "present" || !file.data) {
      throw new Error("Unable to read the workspace skill safely.");
    }
    const skill = JSON.parse(file.data.toString("utf8")) as CustomSkill;
    if (skill.id !== id) throw new Error("The workspace skill has an invalid identity.");
    const history = historySchema.safeParse(skill.metadata?.completedTaskHistory);
    return { skill, digest: file.sha256, history: history.success ? history.data : undefined };
  }
}
