import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "../../../../shared/types";
import { VerificationRuntime } from "../VerificationRuntime";
import { withoutRemovedScratchFiles } from "../verification-scope";

describe("files listed for the independent check", () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(path.join(os.tmpdir(), "verification-scope-"));
    mkdirSync(path.join(workspace, ".cowork", "tmp"), { recursive: true });
    writeFileSync(path.join(workspace, "movie.py"), "print(1)");
    writeFileSync(path.join(workspace, ".cowork", "tmp", "probe.py"), "print(2)");
  });
  afterEach(() => rmSync(workspace, { recursive: true, force: true }));

  const summary = () => ({
    created: [".cowork/tmp/movie.py", "film.mp4", "movie.py", ".cowork/tmp/probe.py"],
    modifiedFallback: ["movie.py", ".cowork/tmp/movie.py"],
    primaryOutputPath: ".cowork/tmp/movie.py",
    outputCount: 4,
    folders: [".cowork/tmp", "."],
  });

  it("drops a scratch file that was moved, and keeps a missing deliverable", () => {
    expect(withoutRemovedScratchFiles(summary(), workspace)).toEqual({
      created: ["film.mp4", "movie.py", ".cowork/tmp/probe.py"],
      modifiedFallback: ["movie.py"],
      primaryOutputPath: "film.mp4",
      outputCount: 3,
      folders: [".", ".cowork/tmp"],
    });
  });

  it("leaves the list alone when nothing was removed or the folder is unknown", () => {
    const kept = { ...summary(), created: ["movie.py"], modifiedFallback: undefined };
    expect(withoutRemovedScratchFiles(kept, workspace)).toBe(kept);
    const unknown = summary();
    expect(withoutRemovedScratchFiles(unknown, undefined)).toBe(unknown);
  });

  it("returns nothing when only removed scratch files were listed", () => {
    const only = { created: [".cowork/tmp/a.py"], outputCount: 1, folders: [".cowork/tmp"] };
    expect(withoutRemovedScratchFiles(only, workspace)).toBeUndefined();
  });

  it("keeps the removed file out of the prompt but not out of the risk decision", async () => {
    const runReadOnlyChildTaskAndWait = vi.fn().mockResolvedValue({
      childTaskId: "child",
      status: "completed",
      summary: "VERDICT: PARTIAL\nCould not confirm.",
    });
    const result = await new VerificationRuntime({ runReadOnlyChildTaskAndWait }).run({
      parentTask: { id: "t", title: "Film", prompt: "Make it", workspaceId: "w" } as Task,
      explicit: true,
      workspacePath: workspace,
      outputSummary: {
        created: [".cowork/tmp/movie.py", "film.mp4", "movie.py"],
        outputCount: 3,
        folders: ["."],
      },
    });
    const { prompt } = runReadOnlyChildTaskAndWait.mock.calls[0][0];
    expect(prompt).toContain("film.mp4");
    expect(prompt).not.toContain(".cowork/tmp/movie.py");
    expect(result.shouldBlock).toBe(true);
  });
});
