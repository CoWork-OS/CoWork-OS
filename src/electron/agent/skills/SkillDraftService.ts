import * as os from "os";
import * as path from "path";
import type {
  DeclineSkillDraftRequest,
  SaveSkillDraftRequest,
  SkillDraft,
  SkillDraftEventPayload,
  SkillDraftInput,
  SkillDraftReason,
  SkillDraftResult,
} from "../../../shared/skill-drafts";
import {
  type CustomSkill,
  isTempWorkspaceId,
  type Task,
  type Workspace,
} from "../../../shared/types";
import { MemoryService } from "../../memory/MemoryService";
import { PlaybookService } from "../../memory/PlaybookService";
import {
  memoryPolicyInputForTask,
  resolveMemoryInjection,
} from "../../memory/MemoryInjectionPolicy";
import {
  containsNoMemoryDirective,
  taskDisablesMemoryCapture,
  withoutPrivateBlocks,
} from "../../memory/no-memory-directive";
import { containsSecret, redactSecrets } from "../../memory/sensitive-content";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { createLogger } from "../../utils/logger";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { getCustomSkillLoader, skillIdFromName } from "../custom-skill-loader";
import type { AgentDaemon } from "../daemon";
import { initialUntrustedSourcesForTask } from "../security/untrusted-content-source";
import { isTaskPromptFromUser } from "../task-prompt-provenance";
import {
  skillDraftContentHash,
  type SkillProposalProvenance,
  type SkillProposalRecord,
  SkillProposalService,
} from "./SkillProposalService";
import { planSkillSave, type SkillSaveLoader, writePlannedSkill } from "./skill-materialization";
import {
  type PastSuccess,
  REPEATS_NEEDED,
  requestTopic,
  similarSuccesses,
  skipBecauseOfEarlierDrafts,
} from "./skill-draft-triggers";
import {
  askForWholeAnswer,
  buildSkillDraftPrompt,
  describeToolCall,
  type DraftToolCall,
  parseSkillDraftAnswer,
  renderSkillDraftTrace,
  renderSkillInstructions,
  SKILL_DRAFT_SYSTEM_PROMPT,
  type WorkPart,
} from "./skill-draft-writer";

const logger = createLogger("SkillDrafts");

const PROPOSALS_FOLDER = path.join(".cowork", "skills", "proposals");
const CORRECTION_ON_CARD_MAX = 160;
const REQUEST_KEPT_MAX = 600;
/** Skills most like this work, for the model to say that one already covers it. */
const EXISTING_SKILLS_SHOWN = 8;

/** What the service needs from the agent daemon. */
export type SkillDraftHost = Pick<
  AgentDaemon,
  "getTask" | "getProjectWorkspaceForTask" | "getEffectiveWorkspaceForTask" | "logEvent"
>;

export type SkillDraftLoader = SkillSaveLoader & {
  initialize: () => Promise<void>;
  rankModelInvocableSkillsForQuery: (
    query: string,
  ) => Array<{ skill: Pick<CustomSkill, "name" | "description" | "prompt" | "source"> }>;
};

export interface SkillDraftServiceOptions {
  now?: () => number;
  /** The skills of one project. */
  loaderFor?: (projectPath: string) => SkillDraftLoader;
  /** Whether "Suggest skills from my work" is on and a desktop window can show the card. */
  isEnabled?: () => boolean;
  successesOf?: (workspaceId: string) => Promise<PastSuccess[]>;
  /** The text memory would keep openly, or null when it would keep nothing or keep it private. */
  prepareText?: (workspaceId: string, text: string) => Promise<string | null>;
}

/** What the executor knows about the turn that just ended well. */
export interface SkillDraftOpportunity {
  taskId: string;
  /** What the person typed in this turn, when it corrected the agent. */
  correction?: string;
  /** What the person typed in this task, oldest first, without the correction. */
  messages: string[];
  /** The work of the whole session up to the end of this turn. Read only when it is needed. */
  readWork: () => Array<WorkPart<DraftToolCall>>;
  /** The task already ran with a skill. */
  usedSkill: boolean;
  /** Another program runs the session with its own model. */
  externalRuntime: boolean;
  /** Sends the task's own model one request. */
  askModel: (request: { system: string; prompt: string }) => Promise<string>;
  /** False once the task moved on, was stopped or was deleted. */
  stillCurrent: () => boolean;
}

export type SkillDraftOutcome =
  | { offered: true; record: SkillProposalRecord }
  | { offered: false; reason: string };

const NOT_ALLOWED = "This task is not allowed to save files in the project.";

/** Projects a draft is being written for. Two tasks that end together must not both offer one. */
const writing = new Set<string>();

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/**
 * Skill drafts in the conversation (docs/skill-suggestions.md): offers one after a repeated task
 * or a correction, and carries out Save and Not now from its card. Records are the skill
 * proposals of the project (SkillProposalService).
 *
 * `save` is reached only from the card's IPC handler. No tool, event or other route calls it.
 */
export class SkillDraftService {
  private readonly now: () => number;
  private readonly loaderFor: (projectPath: string) => SkillDraftLoader;
  private readonly isEnabled: () => boolean;
  private readonly successesOf: (workspaceId: string) => Promise<PastSuccess[]>;
  private readonly prepareText: (workspaceId: string, text: string) => Promise<string | null>;

  constructor(
    private readonly host: SkillDraftHost,
    options: SkillDraftServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.loaderFor =
      options.loaderFor ?? ((projectPath) => getCustomSkillLoader().forWorkspace(projectPath));
    this.isEnabled =
      options.isEnabled ??
      (() => !isHeadlessMode() && getCustomSkillLoader().suggestsSkillsFromWork());
    this.successesOf = options.successesOf ?? playbookSuccesses;
    this.prepareText =
      options.prepareText ??
      (async (workspaceId, text) => {
        const prepared = await MemoryService.prepareDerivedRecord(workspaceId, text);
        // A draft is a plain file in the project, so private text (strict privacy) makes none.
        return prepared && !prepared.isPrivate ? prepared.content : null;
      });
  }

  // ─── The card ──────────────────────────────────────────────────────

  /** The drafts of one task, newest first. */
  async list(taskId: string): Promise<SkillDraft[]> {
    const drafts = new Map<string, SkillDraft>();
    for (const { store } of this.storesOf(taskId)) {
      const records = await store.list("all").catch((error: unknown) => {
        logger.warn(`Could not read the skill drafts of task ${taskId}:`, error);
        return [];
      });
      for (const record of records) {
        const draft = record.taskId === taskId ? toSkillDraft(record) : null;
        if (draft && !drafts.has(draft.id)) drafts.set(draft.id, draft);
      }
    }
    return [...drafts.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  /** The person pressed Save. Writes a new skill, never over an existing one. */
  async save(request: SaveSkillDraftRequest): Promise<SkillDraftResult> {
    const { taskId, draftId, edits } = request;
    return this.decide(taskId, draftId, async (store, record, shown) => {
      // A second click, or a card in another window: it is saved, which is what was asked.
      if (record.status === "approved") return { ok: true, draft: shown };
      if (record.status === "rejected") {
        return { ok: false, error: "You already declined this draft.", draft: shown };
      }
      if (shown.contentHash !== request.contentHash) {
        return { ok: false, error: "The draft changed. Review it again.", draft: shown };
      }
      const project = this.projectOf(taskId);
      if (!project) {
        return { ok: false, error: "Skills are saved in a project folder. This task has none." };
      }
      const text = edits
        ? { name: edits.name, description: edits.whenToUse, prompt: edits.instructions }
        : {
            name: record.draftSkill.name,
            description: record.draftSkill.description,
            prompt: record.draftSkill.prompt,
          };
      if (containsSecret(`${text.name}\n${text.description}\n${text.prompt}`)) {
        return { ok: false, error: "Remove passwords, keys and tokens before you save." };
      }
      const renamed = text.name !== record.draftSkill.name;
      const draftSkill = {
        ...record.draftSkill,
        ...text,
        id: renamed ? skillIdFromName(text.name) : record.draftSkill.id,
      };
      const loader = await this.skillsOf(project);
      const planned = planSkillSave(loader, project.path, draftSkill, { replace: false });
      if ("refused" in planned) {
        return {
          ok: false,
          error:
            "The instructions have a {{placeholder}} that is not filled in. Edit the draft and describe it in words.",
        };
      }
      if (!mayAccess(project, planned.plan.path, "write")) {
        return { ok: false, error: NOT_ALLOWED };
      }
      const skill = await writePlannedSkill(loader, planned.plan, draftSkill);
      if (!skill) return { ok: false, error: "The skill could not be saved. Try again." };
      const approved = await store.approve(record.id, skill.id, text).catch((error: unknown) => {
        // The skill is there, so the answer is still yes.
        logger.warn(`Could not mark skill draft ${record.id} as saved:`, error);
        return null;
      });
      const draft = (approved && toSkillDraft(approved)) ?? {
        ...shown,
        name: text.name,
        whenToUse: text.description,
        instructions: text.prompt,
        status: "saved" as const,
      };
      this.emit(record, "skill_draft_updated");
      logger.info(`Saved skill draft ${record.id} as skill "${skill.id}"`);
      return { ok: true, draft };
    });
  }

  /** The person pressed Not now. A similar draft is not offered again for 30 days. */
  async decline(request: DeclineSkillDraftRequest): Promise<SkillDraftResult> {
    const { taskId, draftId } = request;
    return this.decide(taskId, draftId, async (store, record, shown) => {
      if (record.status === "rejected") return { ok: true, draft: shown };
      if (record.status === "approved") {
        return { ok: false, error: "This draft was already saved.", draft: shown };
      }
      const rejected = await store.reject(record.id, "Not now");
      const draft = rejected && toSkillDraft(rejected);
      if (!draft) return { ok: false, error: "This draft is no longer there." };
      this.emit(record, "skill_draft_updated");
      return { ok: true, draft };
    });
  }

  /** Shows the card for a proposal the agent made with the skill_proposal tool. */
  announce(record: SkillProposalRecord, change: "created" | "updated" = "created"): void {
    if (toSkillDraft(record)) this.emit(record, `skill_draft_${change}`);
  }

  /** The offer fields for a proposal the agent makes in this task. */
  agentOffer(taskId: string) {
    return {
      taskId,
      reason: { kind: "agent" } as const,
      readUntrusted: readsUntrusted(this.host.getTask(taskId)),
    };
  }

  private async decide(
    taskId: string,
    draftId: string,
    work: (
      store: SkillProposalService,
      record: SkillProposalRecord,
      shown: SkillDraft,
    ) => Promise<SkillDraftResult>,
  ): Promise<SkillDraftResult> {
    for (const { store, workspace } of this.storesOf(taskId)) {
      const known = await store.get(draftId);
      if (known?.taskId !== taskId) continue;
      if (!mayAccess(workspace, path.join(workspace.path, PROPOSALS_FOLDER), "write")) {
        return { ok: false, error: NOT_ALLOWED };
      }
      return store.exclusively(draftId, async () => {
        // Read again: another click may have decided it while this one waited.
        const record = await store.get(draftId);
        const shown = record?.taskId === taskId ? toSkillDraft(record) : null;
        if (!record || !shown) return { ok: false, error: "This draft is no longer there." };
        try {
          return await work(store, record, shown);
        } catch (error) {
          // The message may name a folder, so it stays in the log.
          logger.warn(`Could not decide skill draft ${draftId}:`, error);
          return { ok: false, error: "That did not work. The draft is still here; try again." };
        }
      });
    }
    return { ok: false, error: "This draft is no longer there." };
  }

  // ─── Offering a draft ──────────────────────────────────────────────

  /**
   * Offers a draft for a turn that ended well, when the rules allow it. It writes a proposal
   * and shows its card; it never writes a skill. Rejects when the model call fails, and the
   * caller only logs that.
   */
  async offer(opportunity: SkillDraftOpportunity): Promise<SkillDraftOutcome> {
    const skip = (reason: string): SkillDraftOutcome => ({ offered: false, reason });
    if (!this.isEnabled()) return skip("turned off, or no window to show it");
    const task = this.host.getTask(opportunity.taskId);
    if (!task) return skip("the task is gone");
    const notAllowed = whyTaskDoesNotCount(task);
    if (notAllowed) return skip(notAllowed);
    if (opportunity.externalRuntime) return skip("another program runs this session");
    if (opportunity.usedSkill) return skip("the task already used a skill");

    const project = this.projectOf(task.id);
    if (!project) return skip("the task has no project folder");
    const folder = path.join(project.path, PROPOSALS_FOLDER);
    if (!mayAccess(project, folder, "read") || !mayAccess(project, folder, "write")) {
      return skip("the task may not write in the project");
    }
    if (writing.has(project.id)) return skip("another draft is being written");
    writing.add(project.id);
    try {
      return await this.write(task, project, opportunity, skip);
    } finally {
      writing.delete(project.id);
    }
  }

  private async write(
    task: Task,
    project: Workspace,
    opportunity: SkillDraftOpportunity,
    skip: (reason: string) => SkillDraftOutcome,
  ): Promise<SkillDraftOutcome> {
    const turnEndedAt = task.completedAt ?? this.now();
    const checkout = this.host.getEffectiveWorkspaceForTask(task.id)?.path;
    // The checkout first: it can be inside the project, and both are inside the home folder.
    const folders = [checkout, project.path, os.homedir()].filter(
      (folder): folder is string => typeof folder === "string" && folder.length > 1,
    );
    const clean = (text: string): string => {
      let kept = withoutPrivateBlocks(text);
      for (const folder of folders) {
        kept = kept.split(folder).join(folder === os.homedir() ? "~" : ".");
      }
      return redactSecrets(kept).text.trim();
    };

    const correction = opportunity.correction ? clean(opportunity.correction) : "";
    const typed = [...opportunity.messages, opportunity.correction ?? ""];
    if (typed.some(containsNoMemoryDirective)) return skip("the person asked not to remember this");

    const kind = correction ? ("corrected" as const) : ("repeated" as const);
    let topic = requestTopic(clean(task.title), clean(opportunity.messages[0] ?? ""));
    let repeats: PastSuccess[] = [];
    let current: PastSuccess | undefined;
    if (kind === "corrected") {
      topic = `${topic}\n${correction}`;
    } else {
      const successes = await this.successesOf(task.workspaceId);
      current = successes.find((success) => success.taskId === task.id);
      if (!current) return skip("this success was not recorded");
      repeats = similarSuccesses(current, successes, (id) => {
        const other = this.host.getTask(id);
        return other ? isTaskPromptFromUser(other) : false;
      });
      if (repeats.length + 1 < REPEATS_NEEDED) return skip("not repeated often enough");
      topic = requestTopic(current.title, current.request);
    }

    const store = new SkillProposalService(project.path);
    const ruledOut = async (about: string) =>
      skipBecauseOfEarlierDrafts({
        taskId: task.id,
        kind,
        topic: about,
        records: await store.list("all"),
        now: this.now(),
      });
    const earlier = await ruledOut(topic);
    if (earlier) return skip(earlier);

    const trace = renderSkillDraftTrace({
      kind,
      correction,
      messages: opportunity.messages.map(clean),
      earlierRequests: repeats.map((repeat) => clean(repeat.request)),
      work: opportunity.readWork().map((part) => ({
        ...part,
        step: part.step && clean(part.step),
        calls: part.calls.map((call) => describeToolCall(call, clean)),
      })),
    });
    // The same gate as every other memory of this task: off, private or excluded means no draft.
    const record = await this.prepareText(task.workspaceId, trace);
    if (!record) return skip("memory settings do not allow it");

    // A bundled skill can't hold the person's own rule, so a correction isn't compared with those.
    // The others come with their text, or the model could only guess what they say.
    const existingSkills = (await this.skillsOf(project))
      .rankModelInvocableSkillsForQuery(topic)
      .filter(({ skill }) => kind === "repeated" || skill.source !== "bundled")
      .slice(0, EXISTING_SKILLS_SHOWN)
      .map(({ skill: { name, description, prompt, source } }) => ({
        name,
        text: clean(source === "bundled" ? description : `${description} ${prompt}`),
      }));
    const prompt = buildSkillDraftPrompt({ kind, record, existingSkills });
    // Nothing is awaited between this check and the request, so none is made for a new turn.
    if (!opportunity.stillCurrent()) return skip("the task moved on");
    const ask = async (text: string) =>
      parseSkillDraftAnswer(
        await opportunity.askModel({ system: SKILL_DRAFT_SYSTEM_PROMPT, prompt: text }),
        existingSkills,
      );
    let parsed = await ask(prompt);
    // A local model sometimes stops in the middle of its answer, so it gets a second try.
    if ("rejected" in parsed && parsed.incomplete && opportunity.stillCurrent()) {
      logger.info(`Asking again for the skill draft of task ${task.id}: ${parsed.rejected}`);
      parsed = await ask(askForWholeAnswer(prompt));
    }
    if ("rejected" in parsed) return skip(parsed.rejected);
    if (!opportunity.stillCurrent()) return skip("the task moved on");
    // The name may give away a duplicate that the request did not, and time has passed.
    const { draft } = parsed;
    const duplicate = await ruledOut(`${draft.name}\n${draft.whenToUse}`);
    if (duplicate) return skip(duplicate);

    const reason: SkillDraftReason =
      kind === "corrected"
        ? { kind, correction: clip(oneLine(correction), CORRECTION_ON_CARD_MAX) }
        : { kind, count: repeats.length + 1 };
    const evidence = current ? [current, ...repeats] : [];
    const provenance: SkillProposalProvenance | undefined =
      evidence.length > 0
        ? {
            source: "playbook_evidence",
            evidenceIds: evidence.map((success) => success.id),
            executionCount: evidence.length,
          }
        : undefined;
    const created = await store.create({
      problemStatement:
        reason.kind === "corrected"
          ? `The person corrected the agent: ${reason.correction}`
          : `The person asked for this ${evidence.length} times: ${clean(task.title)}`,
      evidence: evidence.map((success) => `Successful task ${success.taskId}`),
      riskNote: "Written by a model from the record of the task.",
      draftSkill: {
        id: skillIdFromName(draft.name),
        name: draft.name,
        description: draft.whenToUse,
        prompt: renderSkillInstructions(draft),
      },
      ...(provenance ? { provenance } : {}),
      taskId: task.id,
      reason,
      readUntrusted: readsUntrusted(this.host.getTask(task.id)),
      request: clip(topic, REQUEST_KEPT_MAX),
      turnEndedAt,
    });
    if (!created.proposal) return skip(created.blocked ?? "the same draft exists");
    this.announce(created.proposal);
    return { offered: true, record: created.proposal };
  }

  // ─── Folders ───────────────────────────────────────────────────────

  /** The loaded skills of a project, so an id that is taken anywhere is known. */
  private async skillsOf(project: Workspace): Promise<SkillDraftLoader> {
    const loader = this.loaderFor(project.path);
    await loader.initialize();
    return loader;
  }

  /** The project folder of a task, or null when it works in a temporary one. */
  private projectOf(taskId: string): Workspace | null {
    const project = this.host.getProjectWorkspaceForTask(taskId);
    return !project || project.isTemp || isTempWorkspaceId(project.id) ? null : project;
  }

  /**
   * Where this task's drafts can be: the project folder, and the task's own checkout, where the
   * skill_proposal tool writes. Folders the task may not read are left out.
   */
  private storesOf(taskId: string): Array<{ store: SkillProposalService; workspace: Workspace }> {
    const folders = new Map<string, Workspace>();
    for (const workspace of [
      this.host.getProjectWorkspaceForTask(taskId),
      this.host.getEffectiveWorkspaceForTask(taskId),
    ]) {
      if (!workspace || folders.has(workspace.path)) continue;
      const target = path.join(workspace.path, PROPOSALS_FOLDER);
      if (mayAccess(workspace, target, "read")) folders.set(workspace.path, workspace);
    }
    return [...folders.values()].map((workspace) => ({
      store: new SkillProposalService(workspace.path),
      workspace,
    }));
  }

  private emit(
    record: SkillProposalRecord,
    type: "skill_draft_created" | "skill_draft_updated",
  ): void {
    if (!record.taskId) return;
    const payload: SkillDraftEventPayload = {
      draftId: record.id,
      ...(record.turnEndedAt ? { turnEndedAt: record.turnEndedAt } : {}),
    };
    // "completed" describes the event itself, not the task.
    this.host.logEvent(record.taskId, type, { ...payload, status: "completed" });
  }
}

/** Why a task is not the person's own work that may be learned from, or null when it is. */
function whyTaskDoesNotCount(task: Task): string | null {
  if (!isTaskPromptFromUser(task)) return "the person did not type this task";
  const channel = task.agentConfig?.gatewayContext;
  if (channel === "group" || channel === "public") return "the task is in a shared channel";
  if (taskDisablesMemoryCapture(task)) return "memory is off for this task";
  if (!resolveMemoryInjection(memoryPolicyInputForTask(task)).memory) {
    return "memory is off for this task";
  }
  return null;
}

function readsUntrusted(task: Task | undefined): boolean {
  return initialUntrustedSourcesForTask(task?.agentConfig).length > 0;
}

function mayAccess(workspace: Workspace, target: string, operation: "read" | "write"): boolean {
  return evaluateWorkspaceFilesystemAccess(workspace, target, operation).decision === "allow";
}

async function playbookSuccesses(workspaceId: string): Promise<PastSuccess[]> {
  const store = PlaybookService.getEvidenceStore();
  if (!store) return [];
  return (await PlaybookService.eligibleSuccesses(store, workspaceId)).map((success) => ({
    id: success.record.id,
    taskId: success.record.taskId,
    title: success.title,
    request: success.request,
    toolsUsed: success.toolsUsed,
  }));
}

/** Everything a proposal's parameters save, so the card can show all of it. */
function draftInputs(
  parameters: SkillProposalRecord["draftSkill"]["parameters"],
): SkillDraftInput[] {
  return (parameters ?? []).map((parameter: Record<string, unknown>) => {
    const { name, type, description, required, default: value, options, ...rest } = parameter;
    const other = Object.entries(rest).map(([key, field]) => `${key}: ${shownValue(field)}`);
    return {
      name: shownValue(name),
      ...(isSet(type) ? { type: shownValue(type) } : {}),
      ...(isSet(description) ? { description: shownValue(description) } : {}),
      ...(isSet(required) && required !== false ? { required: true } : {}),
      ...(isSet(value) ? { defaultValue: shownValue(value) } : {}),
      ...(isSet(options)
        ? { options: (Array.isArray(options) ? options : [options]).map(shownValue) }
        : {}),
      ...(other.length > 0 ? { other } : {}),
    };
  });
}

const isSet = (value: unknown): boolean => value !== undefined && value !== null && value !== "";
const shownValue = (value: unknown): string =>
  typeof value === "string" ? value : (JSON.stringify(value) ?? "");

const STATUS_ON_CARD = { pending: "pending", approved: "saved", rejected: "declined" } as const;

/**
 * A proposal as the window sees it, or null when it has no card: it belongs to no task, or it is
 * one of the old automatic drafts nobody can approve.
 */
export function toSkillDraft(record: SkillProposalRecord): SkillDraft | null {
  if (!record.taskId || record.evidenceStatus === "unverified") return null;
  const inputs = draftInputs(record.draftSkill.parameters);
  return {
    id: record.id,
    taskId: record.taskId,
    name: record.draftSkill.name,
    whenToUse: record.draftSkill.description,
    instructions: record.draftSkill.prompt,
    ...(inputs.length > 0 ? { inputs } : {}),
    reason: record.reason ?? { kind: "agent" },
    readUntrusted: record.readUntrusted === true,
    status: STATUS_ON_CARD[record.status],
    contentHash: skillDraftContentHash(record.draftSkill),
    createdAt: record.createdAt,
  };
}
