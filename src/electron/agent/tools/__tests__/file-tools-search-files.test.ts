/**
 * search_files stops content search after a fixed number of files; that stop must be reported so
 * an empty result is not mistaken for "the text does not exist".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import { readFile } from "fs/promises";
import os from "os";
import path from "path";
import type { Workspace } from "../../../../shared/types";
import { FileTools } from "../file-tools";

vi.mock("fs/promises", { spy: true });

describe("FileTools search_files truncation", () => {
  let tmpDir: string;
  let fileTools: FileTools;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-search-files-"));
    const workspace: Workspace = {
      id: "w1",
      name: "Test",
      path: tmpDir,
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: true, network: false, shell: false },
    };
    const daemon = {
      logEvent: vi.fn(),
      requestApproval: vi.fn().mockResolvedValue(true),
      captureTaskMutationBaseline: vi.fn(),
    } as Any;
    fileTools = new FileTools(workspace, daemon, "task-1");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const writeFiles = (count: number) => {
    for (let index = 0; index < count; index += 1) {
      const dir = path.join(tmpDir, `group-${Math.floor(index / 100)}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `file-${index}.txt`), `plain content ${index}\n`);
    }
  };

  it("flags the result as truncated when the file scan cap stops the search", async () => {
    writeFiles(620);

    const result = await fileTools.searchFiles("needle-not-present");

    expect(result.matches).toEqual([]);
    expect(result.truncated).toBe(true);
    expect(result.truncationReason).toMatch(/500 files/);
    expect(result.truncationReason).toMatch(/grep|glob/);
  });

  it("reports a complete search when every file was checked", async () => {
    writeFiles(40);

    const result = await fileTools.searchFiles("needle-not-present");

    expect(result.matches).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.truncationReason).toBeUndefined();
  });

  it("prefers name hits without opening those files and still searches inside matching directories", async () => {
    const dir = path.join(tmpDir, "Notes");
    fs.mkdirSync(dir);
    const nameHit = path.join(dir, "notes.txt");
    const contentHit = path.join(dir, "other.txt");
    fs.writeFileSync(nameHit, "NOTES");
    fs.writeFileSync(contentHit, "Notes");
    vi.mocked(readFile).mockClear();
    const result = await fileTools.searchFiles("nOtEs");
    expect(result.matches).toHaveLength(3);
    expect(result.matches).toEqual(
      expect.arrayContaining([
        { path: "Notes", type: "filename" },
        { path: path.relative(tmpDir, nameHit), type: "filename" },
        { path: path.relative(tmpDir, contentHit), type: "content" },
      ]),
    );
    expect(readFile).not.toHaveBeenCalledWith(nameHit, "utf-8");
    expect(readFile).toHaveBeenCalledWith(contentHit, "utf-8");
  });
});
