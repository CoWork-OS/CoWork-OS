import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskEvent, Workspace } from "../../../shared/types";
import { CustomSkillLoader } from "../custom-skill-loader";
import { CompletedTaskSkillService } from "../skills/CompletedTaskSkillService";

vi.mock("electron", () => ({
  app: { getPath: () => tmpdir(), isPackaged: false },
}));

let home: string;
let workspace: Workspace;
let loader: CustomSkillLoader;
let service: CompletedTaskSkillService;
const task: Task = {
  id: "00000000-0000-4000-8000-000000000001",
  workspaceId: "workspace",
  title: "Normalize invoice dates",
  prompt: "private raw prompt",
  resultSummary: "private result data",
  status: "completed",
  terminalStatus: "ok",
  createdAt: 10,
  updatedAt: 20,
  completedAt: 20,
};
const timeline = [
  {
    type: "timeline_step",
    legacyType: "step_completed",
    payload: { step: { id: "read", description: "Read invoice dates" } },
  },
  {
    type: "timeline_step",
    legacyType: "step_completed",
    payload: { step: { id: "write", description: "Convert dates to ISO format" } },
  },
  { type: "tool_call", payload: { tool: "read_file", input: { path: "private-ledger.csv" } } },
] as TaskEvent[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), "cowork-task-skill-"));
  workspace = {
    id: "workspace",
    name: "Invoices",
    path: home,
    createdAt: 1,
    lastUsedAt: 1,
    permissions: { read: true, write: true, delete: false, shell: false },
  };
  loader = new CustomSkillLoader();
  await loader.initialize({
    skillsDir: path.join(home, "bundled"),
    managedSkillsDir: path.join(home, "managed"),
  });
  service = new CompletedTaskSkillService(loader);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("save a completed task as a skill", () => {
  it("requires approval, saves exact reviewed content, and makes the skill available only in its workspace", () => {
    const draft = service.draft(workspace, task, timeline);
    expect(draft.content.prompt).toContain("1. Read invoice dates\n2. Convert dates to ISO format");
    expect(draft.content.prompt).toContain("read_file");
    expect(JSON.stringify(draft)).not.toMatch(
      /private raw prompt|private result data|private-ledger/,
    );
    expect(loader.forWorkspace(home).getSkill(draft.id)).toBeUndefined();

    const content = {
      ...draft.content,
      prompt:
        "Normalize the current request’s date fields to YYYY-MM-DD and verify every output row.",
    };
    const saved = service.approve(workspace, task, timeline, {
      taskId: task.id,
      id: draft.id,
      currentDigest: null,
      change: { content },
    });
    expect(saved.versions[0]).toMatchObject({ ...content, version: 1, sourceTaskId: task.id });
    expect(loader.forWorkspace(home).getSkill(draft.id)?.prompt).toBe(content.prompt);
    expect(loader.forWorkspace(path.join(home, "other")).getSkill(draft.id)).toBeUndefined();
    expect(loader.forWorkspace(home).getSkill(draft.id)?.invocation?.disableModelInvocation).toBe(
      true,
    );
  });

  it("revises a skill from a later completed run and restores a reviewed version without erasing history", () => {
    const first = service.draft(workspace, task, timeline);
    const v1 = service.approve(workspace, task, timeline, {
      taskId: task.id,
      id: first.id,
      currentDigest: null,
      change: { content: first.content },
    });
    const revisedTask = { ...task, id: "00000000-0000-4000-8000-000000000002" };
    const revisedEvents = [
      ...timeline,
      { type: "log", legacyType: "skill_applied", payload: { skillId: first.id } } as TaskEvent,
    ];
    const revised = service.draft(workspace, revisedTask, revisedEvents);
    expect(revised.id).toBe(first.id);
    expect(revised.content.prompt).toContain("Notes from a later run");
    const updated = service.approve(workspace, revisedTask, revisedEvents, {
      taskId: revisedTask.id,
      id: revised.id,
      currentDigest: revised.currentDigest,
      change: { content: { ...revised.content, prompt: "Corrected workflow" } },
    });
    expect(() =>
      service.approve(workspace, task, timeline, {
        taskId: task.id,
        id: first.id,
        currentDigest: v1.currentDigest,
        change: { restoreVersion: 1 },
      }),
    ).toThrow(/changed since this review/);
    const restored = service.approve(workspace, task, timeline, {
      taskId: task.id,
      id: first.id,
      currentDigest: updated.currentDigest,
      change: { restoreVersion: 1 },
    });
    expect(restored.versions.map(({ version }) => version)).toEqual([1, 2, 3]);
    expect(restored.versions[2]).toMatchObject({ restoredFrom: 1, prompt: first.content.prompt });
    expect(
      JSON.parse(readFileSync(path.join(home, "skills", first.id + ".json"), "utf8")).prompt,
    ).toBe(first.content.prompt);
  });

  it("rejects partial tasks, restricted workspaces, and symlinked skill folders", () => {
    expect(() =>
      service.draft(workspace, { ...task, terminalStatus: "partial_success" }, timeline),
    ).toThrow(/completed task/);
    const draft = service.draft(workspace, task, timeline);
    expect(() =>
      service.approve(
        { ...workspace, permissions: { ...workspace.permissions, write: false } },
        task,
        timeline,
        { taskId: task.id, id: draft.id, currentDigest: null, change: { content: draft.content } },
      ),
    ).toThrow(/Access denied/);
    symlinkSync(home, path.join(home, "skills"), "dir");
    expect(() => service.draft(workspace, task, timeline)).toThrow(/must be a directory/);
  });
});
