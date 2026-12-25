import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { FileTools } from "../file-tools";

vi.mock("electron", () => ({}));

const PNG_START = Buffer.from("89504e470d0a1a0a0000000d49484452000004880000032408060000", "hex");

describe("read_file on binary files", () => {
  let dir: string;
  let tools: FileTools;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-binary-read-")));
    const workspace: Workspace = {
      id: "w1",
      name: "Test",
      path: dir,
      createdAt: Date.now(),
      permissions: { read: true, write: true, delete: true, network: false, shell: false },
    };
    tools = new FileTools(workspace, { logEvent: vi.fn() } as Any, "task-1");
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const save = (name: string, data: Buffer | string) =>
    fs.writeFileSync(path.join(dir, name), data);

  it("refuses an image instead of returning its bytes", async () => {
    save("code.png", Buffer.concat([PNG_START, Buffer.alloc(50_000, 0xab)]));
    await expect(tools.readFile("code.png")).rejects.toThrow(
      /"code\.png" is a binary file.*Use analyze_image if you have it/,
    );
  });

  it("refuses a later window too, and goes by content, not by the extension", async () => {
    save("blob.txt", Buffer.concat([PNG_START, Buffer.alloc(50_000, 0x61)]));
    await expect(tools.readFile("blob.txt", { startChar: 20_000 })).rejects.toThrow(
      /is a binary file/,
    );
  });

  it("still reads text, whatever the extension, encoding or size", async () => {
    save("notes.png", "really text\n");
    save("empty.txt", "");
    save("türkçe.txt", "çğış €\n");
    save("utf16.txt", Buffer.from("\ufeffhello", "utf16le"));
    expect((await tools.readFile("notes.png")).content).toContain("really text");
    expect((await tools.readFile("empty.txt")).size).toBe(0);
    expect((await tools.readFile("türkçe.txt")).content).toContain("çğış €");
    await expect(tools.readFile("utf16.txt")).resolves.toMatchObject({ truncated: false });
  });
});
