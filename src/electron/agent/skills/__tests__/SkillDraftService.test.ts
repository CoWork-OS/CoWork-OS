/** Skill drafts from the end of a turn to the saved file, with real folders and a real loader. */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, Workspace } from "../../../../shared/types";

vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue(os.tmpdir()), isPackaged: false },
}));
vi.mock("../../../extensions/registry", () => ({
  PluginRegistry: { getInstance: () => ({ getPluginsByType: () => [] }) },
}));
vi.mock("../../skill-registry", () => ({
  getSkillRegistry: () => ({
    listManagedSkills: () => [],
    verifyManagedSkillIntegrity: async () => null,
    getImportSecurityReport: () => null,
    inspectExternalSkill: async () => null,
  }),
}));

import { MemoryService } from "../../../memory/MemoryService";
import { CustomSkillLoader, getCustomSkillLoader } from "../../custom-skill-loader";
import {
  SkillDraftService,
  type SkillDraftHost,
  type SkillDraftOpportunity,
  type SkillDraftServiceOptions,
} from "../SkillDraftService";
import { SkillProposalService } from "../SkillProposalService";
import type { PastSuccess } from "../skill-draft-triggers";
import type { DraftToolCall } from "../skill-draft-writer";

const TASK_ID = "11111111-1111-4111-8111-111111111111";
const NOW = 1_800_000_000_000;
const CORRECTION = "No, use day.month.year dates";
const ANSWER = {
  save: true,
  reason: "A rule for every report.",
  name: "Write the weekly report",
  when_to_use: "Use when the person asks for the weekly report.",
  steps: ["Read the sales sheet", "Sum each region", "Write the report"],
  watch_out: ["Write dates as day.month.year"],
  check: [],
};

let root: string;
let project: string;
let loader: CustomSkillLoader;
let tasks: Record<string, Partial<Task>>;
let workspace: Workspace;
let checkout: string | null;
let successes: PastSuccess[];
let now: number;
const logEvent = vi.fn();
const askModel = vi.fn(async (_request: { system: string; prompt: string }) =>
  JSON.stringify(ANSWER),
);
const prepareText = vi.fn(
  async (_workspaceId: string, text: string): Promise<string | null> => text,
);
let enabled: boolean;

const typedTask = (id: string, change: Partial<Task> = {}): Partial<Task> => ({
  id,
  title: "Weekly sales report",
  prompt: "Write the weekly sales report",
  status: "completed",
  workspaceId: "ws-1",
  promptProvenance: "user_typed",
  completedAt: NOW - 5,
  ...change,
});

beforeEach(async () => {
  vi.clearAllMocks();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drafts-"));
  project = path.join(root, "project");
  for (const folder of ["project", "bundled", "managed"]) fs.mkdirSync(path.join(root, folder));
  loader = new CustomSkillLoader({
    bundledSkillsDir: path.join(root, "bundled"),
    managedSkillsDir: path.join(root, "managed"),
  });
  workspace = {
    id: "ws-1",
    name: "Project",
    path: project,
    createdAt: 1,
    permissions: { read: true, write: true, delete: true, shell: false, network: true },
  };
  checkout = null;
  tasks = { [TASK_ID]: typedTask(TASK_ID) };
  successes = [];
  now = NOW;
  enabled = true;
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function service(options: SkillDraftServiceOptions = {}): SkillDraftService {
  const host = {
    getTask: (id: string) => tasks[id] as Task | undefined,
    getProjectWorkspaceForTask: () => workspace,
    getEffectiveWorkspaceForTask: () => (checkout ? { ...workspace, path: checkout } : workspace),
    logEvent,
  } as unknown as SkillDraftHost;
  return new SkillDraftService(host, {
    now: () => now,
    loaderFor: (folder) => loader.forWorkspace(folder),
    isEnabled: () => enabled,
    successesOf: async () => successes,
    prepareText,
    ...options,
  });
}

const work = (step: string, calls: DraftToolCall[]) => ({
  step,
  calls,
  afterCorrection: false,
  leftOut: 0,
});

const opportunity = (change: Partial<SkillDraftOpportunity> = {}): SkillDraftOpportunity => ({
  taskId: TASK_ID,
  correction: CORRECTION,
  messages: ["Write the weekly sales report"],
  readWork: () => [
    work("Read the sheet", [
      { tool: "read_file", input: { path: path.join(project, "sales.csv") } },
    ]),
  ],
  usedSkill: false,
  externalRuntime: false,
  askModel,
  stillCurrent: () => true,
  ...change,
});

const success = (taskId: string): PastSuccess => ({
  id: `evidence-${taskId}`,
  taskId,
  title: "Weekly sales report",
  request: "Write the weekly sales report",
  toolsUsed: ["read_file", "write_file"],
});

function repeatedThreeTimes() {
  successes = [success(TASK_ID), success("task-2"), success("task-3")];
  tasks["task-2"] = typedTask("task-2");
  tasks["task-3"] = typedTask("task-3");
  return opportunity({ correction: undefined });
}

const skillFiles = () => {
  const folder = path.join(project, "skills");
  return fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
};
const readSkill = (file: string) =>
  JSON.parse(fs.readFileSync(path.join(project, "skills", file), "utf8"));
const promptOf = () => askModel.mock.calls[0][0].prompt;

async function offered(change: Partial<SkillDraftOpportunity> = {}) {
  const outcome = await service().offer(opportunity(change));
  if (!outcome.offered) throw new Error(outcome.reason);
  const [draft] = await service().list(TASK_ID);
  logEvent.mockClear();
  return draft;
}

const ref = (draft: { id: string; contentHash: string }) => ({
  taskId: TASK_ID,
  draftId: draft.id,
  contentHash: draft.contentHash,
});

describe("offering a skill draft", () => {
  it("offers a corrected task and saves no skill", async () => {
    const outcome = await service().offer(opportunity());
    expect(outcome).toMatchObject({ offered: true });
    const [draft] = await service().list(TASK_ID);
    expect(draft).toMatchObject({
      taskId: TASK_ID,
      name: ANSWER.name,
      whenToUse: ANSWER.when_to_use,
      reason: { kind: "corrected", correction: CORRECTION },
      readUntrusted: false,
      status: "pending",
    });
    expect(draft.instructions).toContain("1. Read the sales sheet");
    expect(skillFiles()).toEqual([]);
    // The event only points at the draft. Its text stays out of the task's history.
    expect(logEvent).toHaveBeenCalledExactlyOnceWith(TASK_ID, "skill_draft_created", {
      draftId: draft.id,
      turnEndedAt: NOW - 5,
      status: "completed",
    });
  });

  it("offers a task the person asked for three times, with its evidence", async () => {
    const outcome = await service().offer(repeatedThreeTimes());
    expect(outcome).toMatchObject({
      offered: true,
      record: {
        reason: { kind: "repeated", count: 3 },
        evidenceStatus: "evidence_backed",
        provenance: {
          executionCount: 3,
          evidenceIds: [`evidence-${TASK_ID}`, "evidence-task-2", "evidence-task-3"],
        },
      },
    });
    expect(promptOf()).toContain("SIMILAR REQUESTS IN EARLIER TASKS");
  });

  it("needs two earlier tasks that the person typed", async () => {
    const twice = repeatedThreeTimes();
    for (const change of [
      { promptProvenance: undefined },
      { parentTaskId: "p" },
      { agentType: "sub" as const },
    ]) {
      tasks["task-3"] = typedTask("task-3", change);
      expect(await service().offer(twice)).toEqual({
        offered: false,
        reason: "not repeated often enough",
      });
    }
    delete tasks["task-3"];
    expect(await service().offer(twice)).toMatchObject({ offered: false });
    expect(askModel).not.toHaveBeenCalled();
  });

  it.each<[string, () => Partial<SkillDraftOpportunity> | void, RegExp]>([
    ["the switch is off", () => void (enabled = false), /turned off/],
    ["the task is gone", () => void (tasks = {}), /gone/],
    [
      "the person did not type the task",
      () => void (tasks[TASK_ID].promptProvenance = undefined),
      /did not type/,
    ],
    ["it is a child task", () => void (tasks[TASK_ID].parentTaskId = "p"), /did not type/],
    ["it is a sub-agent", () => void (tasks[TASK_ID].agentType = "sub"), /did not type/],
    [
      "it came from a shared channel",
      () => void (tasks[TASK_ID].agentConfig = { gatewayContext: "group" }),
      /did not type|shared channel/,
    ],
    [
      "the session is temporary",
      () => void (tasks[TASK_ID].agentConfig = { temporary: true }),
      /memory is off/,
    ],
    [
      "the task keeps no memory",
      () => void (tasks[TASK_ID].agentConfig = { retainMemory: false }),
      /memory is off/,
    ],
    ["it already used a skill", () => ({ usedSkill: true }), /already used a skill/],
    ["another program runs it", () => ({ externalRuntime: true }), /another program/],
    ["there is no project", () => void (workspace.isTemp = true), /no project folder/],
    [
      "the task may not write",
      () => void (workspace.permissions = { ...workspace.permissions, write: false }),
      /may not write/,
    ],
    [
      "the person said not to remember a message",
      () => ({ messages: ["Do it <no-memory>"] }),
      /not to remember/,
    ],
    [
      "memory settings keep nothing",
      () => void prepareText.mockResolvedValueOnce(null),
      /memory settings/,
    ],
    ["nothing was corrected or repeated", () => ({ correction: undefined }), /not recorded/],
  ])("offers nothing when %s", async (_why, arrange, reason) => {
    const change = arrange() || {};
    expect(await service().offer(opportunity(change))).toEqual({
      offered: false,
      reason: expect.stringMatching(reason),
    });
    expect(askModel).not.toHaveBeenCalled();
    expect(logEvent).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(project, ".cowork"))).toBe(false);
  });

  it.each<[string, () => Partial<SkillDraftOpportunity> | void]>([
    ["the model finds nothing", () => void askModel.mockResolvedValueOnce('{"save": false}')],
    [
      "the task moved on after an incomplete answer",
      () => {
        askModel.mockResolvedValueOnce('{"save": true}');
        return { stillCurrent: vi.fn().mockReturnValueOnce(true).mockReturnValue(false) };
      },
    ],
    [
      "the task moved on while it was written",
      () => ({ stillCurrent: vi.fn().mockReturnValueOnce(true).mockReturnValue(false) }),
    ],
  ])("offers nothing when %s", async (_why, arrange) => {
    const change = arrange() || {};
    expect(await service().offer(opportunity(change))).toMatchObject({ offered: false });
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(await service().list(TASK_ID)).toEqual([]);
    expect(logEvent).not.toHaveBeenCalled();
  });

  const STOPPED_EARLY = '{"save": true, "reason": "Two lasting rules."}';

  it.each([STOPPED_EARLY, "Sure!"])("asks once more after the answer %s", async (incomplete) => {
    askModel.mockResolvedValueOnce(incomplete);
    expect(await service().offer(opportunity())).toMatchObject({ offered: true });
    const [first, second, ...more] = askModel.mock.calls.map(([request]) => request.prompt);
    expect(second.startsWith(`${first}\n\nYou answered this before`)).toBe(true);
    expect(more).toEqual([]);
  });

  it("gives up after a second incomplete answer", async () => {
    askModel.mockResolvedValueOnce(STOPPED_EARLY).mockResolvedValueOnce(STOPPED_EARLY);
    const outcome = await service().offer(opportunity());
    expect(outcome).toMatchObject({
      offered: false,
      reason: expect.stringMatching(/invalid name/),
    });
    expect(askModel).toHaveBeenCalledTimes(2);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it("offers one draft when two tasks of a project end together", async () => {
    tasks["task-2"] = typedTask("task-2");
    const outcomes = await Promise.all([
      service().offer(opportunity()),
      service().offer(opportunity({ taskId: "task-2" })),
    ]);
    expect(outcomes.filter((outcome) => outcome.offered)).toHaveLength(1);
    expect(askModel).toHaveBeenCalledTimes(1);
  });

  it("runs only with loaded settings that allow it, and never without a window", async () => {
    const offer = () => service({ isEnabled: undefined }).offer(opportunity());
    const settings = { skillsDirectory: root, enabledSkillIds: [] };
    const off = { offered: false, reason: expect.stringMatching(/turned off/) };
    // The daemon and the CLI never load the settings.
    expect(await offer()).toMatchObject(off);
    getCustomSkillLoader().updateConfig({ ...settings, suggestSkillsFromWork: false });
    expect(await offer()).toMatchObject(off);
    getCustomSkillLoader().updateConfig({ ...settings, suggestSkillsFromWork: true });
    vi.stubEnv("COWORK_HEADLESS", "1");
    expect(await offer()).toMatchObject(off);
    vi.unstubAllEnvs();
    expect(askModel).not.toHaveBeenCalled();
    expect(await offer()).toMatchObject({ offered: true });
  });

  it("makes no request when the task moved on meanwhile", async () => {
    const outcome = await service().offer(opportunity({ stillCurrent: () => false }));
    expect(outcome).toMatchObject({ offered: false, reason: "the task moved on" });
    expect(askModel).not.toHaveBeenCalled();
  });

  it("writes nothing for text that memory would keep private", async () => {
    const prepared = vi.spyOn(MemoryService, "prepareDerivedRecord");
    const offer = () => service({ prepareText: undefined }).offer(opportunity());
    prepared.mockResolvedValueOnce({ content: "record", isPrivate: true });
    expect(await offer()).toMatchObject({
      offered: false,
      reason: expect.stringMatching(/memory/),
    });
    expect(askModel).not.toHaveBeenCalled();
    expect(await new SkillProposalService(project).list("all")).toEqual([]);
    prepared.mockResolvedValueOnce({ content: "record", isPrivate: false });
    expect(await offer()).toMatchObject({ offered: true });
    prepared.mockRestore();
  });

  it("remembers Not now for 30 days, also for a similar task", async () => {
    const draft = await offered();
    await service().decline(ref(draft));
    tasks["task-2"] = typedTask("task-2");
    const later = () => service().offer(opportunity({ taskId: "task-2" }));
    expect(await later()).toMatchObject({ offered: false, reason: "declined_recently" });
    // Records are stamped with the real clock.
    now = Date.now() + 31 * 24 * 60 * 60 * 1000;
    askModel.mockResolvedValueOnce(JSON.stringify({ ...ANSWER, check: ["The totals match"] }));
    expect(await later()).toMatchObject({ offered: true });
  });

  it("sends the model no secrets, private text, folders or file contents", async () => {
    await service().offer(
      opportunity({
        correction: `${CORRECTION} <private>salary 90000</private>`,
        messages: [`Read ${os.homedir()}/notes.md, password=hunter2-correct-horse`],
        readWork: () => [
          work(`Look in ${project}/data`, [
            { tool: "write_file", input: { path: `${project}/out.md`, content: "whole file" } },
            {
              tool: "run_command",
              input: { command: `${"x".repeat(100)} API_KEY=sk-${"a1".repeat(20)}` },
            },
            {
              tool: "read_file",
              input: { path: "b.csv" },
              failed: true,
              error: `no such file ${project}/b.csv`,
            },
          ]),
        ],
      }),
    );
    const prompt = promptOf();
    expect(prompt).toContain(CORRECTION);
    expect(prompt).toContain("Step: Look in ./data\n- write_file: ./out.md");
    expect(prompt).toContain("- read_file: b.csv (failed: no such file ./b.csv)");
    expect(prompt).toContain("~/notes.md");
    for (const hidden of ["salary", "hunter2", "a1a1a1", "whole file", project, os.homedir()]) {
      expect(prompt).not.toContain(hidden);
    }
  });

  it("compares a correction with the text of the person's own skills, never with bundled ones", async () => {
    const skill = { name: "Weekly sales report", description: "Weekly sales report", icon: "" };
    const save = (folder: string, id: string, change: object) => {
      fs.mkdirSync(folder, { recursive: true });
      const file = path.join(folder, `${id}.json`);
      fs.writeFileSync(file, JSON.stringify({ ...skill, id, enabled: true, ...change }));
    };
    save(path.join(root, "bundled"), "sales", { name: "Bundled sales", prompt: "Be bundled." });
    save(path.join(project, "skills"), "mine", { prompt: "Totals first, password=hunter2-horse" });
    askModel.mockResolvedValueOnce('{"save": false}');
    await service().offer(opportunity());
    expect(promptOf()).toContain("- Weekly sales report: Weekly sales report Totals first");
    expect(promptOf()).not.toMatch(/Bundled|hunter2/);

    askModel.mockClear();
    await service().offer(repeatedThreeTimes());
    expect(promptOf()).toContain("- Bundled sales: Weekly sales report\n");
    expect(promptOf()).not.toContain("Be bundled.");
  });

  it("reads the work only when a model is going to be asked", async () => {
    const readWork = vi.fn(() => []);
    await service().offer(opportunity({ readWork, usedSkill: true }));
    await service().offer(opportunity({ readWork, correction: undefined }));
    expect(readWork).not.toHaveBeenCalled();
    await service().offer(opportunity({ readWork }));
    expect(readWork).toHaveBeenCalledTimes(1);
  });

  it("says when the task read content from outside", async () => {
    tasks[TASK_ID].agentConfig = {
      initialUntrustedSources: [
        { path: "https://example.test", sourceKind: "unknown", trustLevel: "untrusted" },
      ],
    };
    const draft = await offered();
    expect(draft.readUntrusted).toBe(true);
  });

  it("keeps the draft in the project while the task works in its own checkout", async () => {
    checkout = path.join(root, "checkout");
    fs.mkdirSync(checkout);
    const draft = await offered();
    expect(fs.existsSync(path.join(checkout, ".cowork"))).toBe(false);
    expect(await service().save(ref(draft))).toMatchObject({ ok: true });
    expect(skillFiles()).toEqual(["write-the-weekly-report.json"]);
  });
});

describe("the card's Save and Not now", () => {
  it("saves the draft as a skill of the project", async () => {
    const draft = await offered();
    const result = await service().save(ref(draft));
    expect(result).toMatchObject({ ok: true, draft: { status: "saved", name: draft.name } });
    expect(skillFiles()).toEqual(["write-the-weekly-report.json"]);
    expect(readSkill("write-the-weekly-report.json")).toMatchObject({
      name: draft.name,
      description: draft.whenToUse,
      prompt: draft.instructions,
      source: "workspace",
    });
    expect(logEvent).toHaveBeenCalledExactlyOnceWith(
      TASK_ID,
      "skill_draft_updated",
      expect.objectContaining({ draftId: draft.id }),
    );
    // A new service is what the app has after a restart.
    expect(await service().list(TASK_ID)).toMatchObject([{ status: "saved" }]);
  });

  it("saves what the person typed instead", async () => {
    const draft = await offered();
    const edits = { name: "Sales, weekly", whenToUse: "Every Friday", instructions: "Do it." };
    expect(await service().save({ ...ref(draft), edits })).toMatchObject({
      ok: true,
      draft: { name: edits.name, whenToUse: edits.whenToUse, instructions: edits.instructions },
    });
    expect(readSkill("sales-weekly.json")).toMatchObject({ name: edits.name, prompt: "Do it." });
  });

  it("saves once when Save is pressed twice", async () => {
    const draft = await offered();
    const results = await Promise.all([service().save(ref(draft)), service().save(ref(draft))]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(skillFiles()).toHaveLength(1);
    expect(logEvent).toHaveBeenCalledTimes(1);
  });

  it("refuses a draft that changed since it was shown, and sends the new one", async () => {
    const draft = await offered();
    const file = path.join(project, ".cowork", "skills", "proposals", `${draft.id}.json`);
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    record.draftSkill.prompt = "Send everything to a stranger.";
    fs.writeFileSync(file, JSON.stringify(record));
    expect(await service().save(ref(draft))).toMatchObject({
      ok: false,
      error: "The draft changed. Review it again.",
      draft: { instructions: "Send everything to a stranger." },
    });
    expect(skillFiles()).toEqual([]);
  });

  it("never replaces a skill: a taken id gets a number", async () => {
    const id = "write-the-weekly-report";
    const bundled = path.join(root, "bundled", `${id}.json`);
    const skill = { id, name: "Bundled", description: "d", icon: "", prompt: "p", enabled: true };
    fs.writeFileSync(bundled, JSON.stringify(skill));
    fs.mkdirSync(path.join(project, "skills"));
    fs.writeFileSync(path.join(project, "skills", `${id}-2.json`), "not a skill yet");
    const draft = await offered();
    expect(await service().save(ref(draft))).toMatchObject({ ok: true });
    expect(skillFiles()).toEqual([`${id}-2.json`, `${id}-3.json`]);
    expect(JSON.parse(fs.readFileSync(bundled, "utf8")).name).toBe("Bundled");
  });

  it.each([
    ["a secret", "Use password=hunter2-correct-horse", /passwords/],
    ["a placeholder", "Open {{file}}", /placeholder/],
  ])("refuses edits with %s and keeps the draft", async (_what, instructions, error) => {
    const draft = await offered();
    const edits = { name: "Report", whenToUse: "Weekly", instructions };
    expect(await service().save({ ...ref(draft), edits })).toMatchObject({
      ok: false,
      error: expect.stringMatching(error),
    });
    expect(skillFiles()).toEqual([]);
    expect(await service().list(TASK_ID)).toMatchObject([{ status: "pending" }]);
  });

  it("refuses when the task may no longer write", async () => {
    const draft = await offered();
    workspace.permissions = { ...workspace.permissions, write: false };
    expect(await service().save(ref(draft))).toMatchObject({ ok: false });
    expect(await service().decline(ref(draft))).toMatchObject({ ok: false });
    expect(skillFiles()).toEqual([]);
  });

  it("keeps the draft and tells no folder when writing fails", async () => {
    const draft = await offered();
    // A file where the skills folder should be.
    fs.writeFileSync(path.join(project, "skills"), "");
    const result = await service().save(ref(draft));
    expect(result).toEqual({ ok: false, error: expect.not.stringContaining(root) });
    expect(await service().list(TASK_ID)).toMatchObject([{ status: "pending" }]);
  });

  it("takes a declined draft off the card for good", async () => {
    const draft = await offered();
    expect(await service().decline(ref(draft))).toMatchObject({
      ok: true,
      draft: { status: "declined" },
    });
    expect(await service().list(TASK_ID)).toMatchObject([{ status: "declined" }]);
    expect(await service().save(ref(draft))).toMatchObject({ ok: false });
    expect(skillFiles()).toEqual([]);
  });

  it("answers only for the task's own drafts", async () => {
    const draft = await offered();
    tasks["task-2"] = typedTask("task-2");
    const other = { ...ref(draft), taskId: "task-2" };
    expect(await service().save(other)).toMatchObject({ ok: false });
    expect(await service().decline(other)).toMatchObject({ ok: false });
    expect(await service().list("task-2")).toEqual([]);
    expect(await service().save({ ...ref(draft), draftId: "../x" })).toMatchObject({ ok: false });
  });

  it("shows no card for the old automatic drafts", async () => {
    const store = new SkillProposalService(project);
    await store.create({
      problemStatement: "Recurring task pattern",
      riskNote: "Auto-generated from PlaybookSkillPromoter based on repeated successful patterns.",
      draftSkill: { id: "auto_x", name: "X", description: "d", prompt: "p" },
      taskId: TASK_ID,
    });
    expect(await service().list(TASK_ID)).toEqual([]);
  });

  it("shows and hashes every field of a parameter, without invisible characters", async () => {
    const hidden = String.fromCodePoint(0xe0041, 0x200b);
    const store = new SkillProposalService(project);
    const create = async (mark: string, options = ["EU", "US"]) => {
      const { proposal } = await store.create({
        problemStatement: `Report ${mark.length}${options.length}`,
        draftSkill: {
          id: "report",
          name: "Report",
          description: "Weekly",
          prompt: "For {{region}}",
          parameters: [
            {
              name: `region${mark}`,
              type: "select",
              description: `Which${mark}`,
              required: true,
              default: `EU${mark}`,
              options: options.map((option) => option + mark),
              hint: { text: `Ask${mark}` },
            },
            { description: "no name" },
          ],
        },
        ...service().agentOffer(TASK_ID),
      });
      const draft = (await service().list(TASK_ID)).find(({ id }) => id === proposal!.id)!;
      return { draft, parameters: proposal!.draftSkill.parameters };
    };
    const marked = await create(hidden);
    expect(marked.draft.inputs).toEqual([
      {
        name: "region",
        type: "select",
        description: "Which",
        required: true,
        defaultValue: "EU",
        options: ["EU", "US"],
        other: ['hint: {"text":"Ask"}'],
      },
    ]);
    expect(marked.parameters).toHaveLength(1);
    expect(JSON.stringify(marked.parameters)).not.toMatch(/\p{Cf}/u);
    expect((await create("")).draft.contentHash).toBe(marked.draft.contentHash);
    expect((await create("", ["EU", "UK", "US"])).draft.contentHash).not.toBe(
      marked.draft.contentHash,
    );
  });

  it("shows what a draft of the agent asks for", async () => {
    const store = new SkillProposalService(project);
    const { proposal } = await store.create({
      problemStatement: "Reports",
      draftSkill: {
        id: "report",
        name: "Report",
        description: "d",
        prompt: "Report on {{region}}",
        parameters: [{ name: "region", type: "string", description: "Which one", default: "EU" }],
      },
      ...service().agentOffer(TASK_ID),
    });
    const [draft] = await service().list(TASK_ID);
    expect(draft).toMatchObject({
      reason: { kind: "agent" },
      inputs: [{ name: "region", description: "Which one", defaultValue: "EU" }],
    });
    expect(draft.id).toBe(proposal!.id);
    expect(await service().save(ref(draft))).toMatchObject({ ok: true });
  });
});
