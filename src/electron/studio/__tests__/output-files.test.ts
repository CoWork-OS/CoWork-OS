import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioProject } from "../../../shared/studio";
import { inspectOutput } from "../projects/output-files";

describe("reading a submitted output", () => {
  let root: string;
  let file: string;
  const project: StudioProject = {
    kind: "writing",
    id: "p",
    workspaceId: "w",
    name: "Draft",
    brief: "",
    folder: "",
    paused: false,
    crewMachineIds: [],
    createdAt: 0,
    updatedAt: 0,
  };
  const inspect = () =>
    inspectOutput(
      { projectPath: async () => root, pathInProject: async () => file },
      project,
      "chapter.md",
      { preview: true },
    );
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "studio-read-")));
    file = path.join(root, "chapter.md");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Preserve the actual file descriptor and OS metadata. Change the timing of the read only.
  async function onRead(after: () => void, maxLength = Infinity) {
    const fileHandle = await fs.promises.open(file, "r");
    const prototype = Object.getPrototypeOf(fileHandle) as {
      read: (
        buffer: Buffer,
        offset: number,
        length: number,
        position: number,
      ) => Promise<{ bytesRead: number; buffer: Buffer }>;
    };
    await fileHandle.close();
    const read = prototype.read;
    vi.spyOn(prototype, "read").mockImplementation(async function (
      this: typeof prototype,
      buffer,
      offset,
      length,
      position,
    ) {
      const result = await read.call(this, buffer, offset, Math.min(length, maxLength), position);
      if (position === 0) after();
      return result;
    });
  }

  it("does not approve the old handle after the editor replaces the path", async () => {
    fs.writeFileSync(file, "old");
    const next = path.join(root, "next.md");
    fs.writeFileSync(next, "new");
    await onRead(() => fs.renameSync(next, file));
    await expect(inspect()).rejects.toThrow("changed");
    expect(fs.readFileSync(file, "utf8")).toBe("new");
  });

  it("collects a complete text preview across short reads", async () => {
    const text = "Göl kıyısında çay, öğle vakti.";
    fs.writeFileSync(file, text);
    await onRead(() => {}, 2);
    expect(await inspect()).toMatchObject({
      text,
      truncated: false,
      bytes: Buffer.byteLength(text),
    });
  });

  it("ends a truncated UTF-8 preview before a split character", async () => {
    const prefix = "a".repeat(48 * 1024 - 1);
    fs.writeFileSync(file, prefix + "şimdi");
    const view = await inspect();
    expect(view.truncated).toBe(true);
    expect(view.text?.slice(-4)).toBe("aaaa");
    expect(view.text?.length).toBe(prefix.length);
  });
});
