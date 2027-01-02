import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { describeExistingFileLoss } from "../existing-file-guard";
import { FileTools } from "../file-tools";
import { TaskExecutor } from "../../executor";
import { ToolFailureTracker } from "../../executor-helpers";
import { FileMutationVerifier } from "../../file-mutation-verifier";

const NOTES = "Meeting notes\n- Ship on Friday\n- Ask Ana about pricing\n";
const SUMMARY = "Ship Friday; ask Ana about pricing.\n";
const AGENT = { protectExisting: true };

describe("writing over a file the task did not make", () => {
  let dir: string;
  let tools: FileTools;
  let events: Array<{ type: string; payload: Any }>;
  const notes = () => fs.readFileSync(path.join(dir, "notes.txt"), "utf8");

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-existing-file-")));
    events = [];
    const workspace = {
      id: "w1",
      name: "Test",
      path: dir,
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: true, network: false, shell: false },
    } as Workspace;
    const daemon = {
      logEvent: (_task: string, type: string, payload: Any) => events.push({ type, payload }),
      getTaskEvents: (_task: string, query: { types: string[] }) =>
        events.filter((event) => query.types.includes(event.type)),
      requestApproval: vi.fn().mockResolvedValue(true),
      captureTaskMutationBaseline: vi.fn(),
    } as Any;
    tools = new FileTools(workspace, daemon, "task-1");
    fs.writeFileSync(path.join(dir, "notes.txt"), NOTES);
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("keeps the user's notes when a summary is written over them", async () => {
    await expect(tools.writeFile("notes.txt", SUMMARY, AGENT)).rejects.toThrow(
      /did not create it.*3 of its 3 lines.*replace_existing: true/s,
    );
    expect(notes()).toBe(NOTES);
  });

  it("still refuses after an earlier small edit of the same file", async () => {
    await tools.writeFile("notes.txt", `${NOTES}- Book a room\n`, AGENT);
    await expect(tools.writeFile("notes.txt", SUMMARY, AGENT)).rejects.toThrow(/did not create/);
  });

  it("rewrites it when the agent says the user asked for that", async () => {
    await tools.writeFile("notes.txt", SUMMARY, { protectExisting: false });
    expect(notes()).toBe(SUMMARY);
  });

  it("lets a task replace its own file", async () => {
    await tools.writeFile("report.md", "one\ntwo\nthree\n", AGENT);
    await tools.writeFile("report.md", SUMMARY, AGENT);
    expect(fs.readFileSync(path.join(dir, "report.md"), "utf8")).toBe(SUMMARY);
  });
});

describe("what counts as losing a file", () => {
  const loss = (previousContent: string | null, content: string, previousSize = 0) =>
    describeExistingFileLoss({ path: "a.txt", previousContent, previousSize, content });

  it("allows edits that keep at least half of the lines, and short value files", () => {
    expect(loss("a\nb\nc\nd\n", "a\nb\nx\ny\n")).toBeNull();
    expect(loss("1.2.3\n", "1.2.4\n")).toBeNull();
  });

  it("catches an emptied file and a large file cut short", () => {
    expect(loss("a\nb\nc\n", "")).toContain("3 of its 3 lines");
    expect(loss(null, "short", 2_000_000)).toContain("2000000 bytes");
    expect(loss(null, "x".repeat(1_500_000), 2_000_000)).toBeNull();
  });
});

describe("what a refused write leaves behind", () => {
  const refusal = describeExistingFileLoss({
    path: "notes.txt",
    previousContent: NOTES,
    previousSize: NOTES.length,
    content: SUMMARY,
  })!;

  it("does not disable write_file, however many files it concerns", () => {
    const tracker = new ToolFailureTracker();
    for (let file = 0; file < 20; file += 1)
      expect(tracker.recordFailure("write_file", refusal, { path: `${file}.txt` })).toBe(false);
  });

  it("does not put a failed change in the final answer", () => {
    const executor: Any = Object.create(TaskExecutor.prototype);
    executor.fileMutationVerifier = new FileMutationVerifier();
    const record = (error: string) =>
      executor.recordFileOperation(
        "write_file",
        { path: "notes.txt", content: SUMMARY },
        { success: false, error },
      );

    record(refusal);
    expect(executor.fileMutationVerifier.buildAdvisoryFooter()).toBeNull();
    record("Failed to write file: disk is full");
    expect(executor.fileMutationVerifier.buildAdvisoryFooter()).toContain("disk is full");
  });
});
