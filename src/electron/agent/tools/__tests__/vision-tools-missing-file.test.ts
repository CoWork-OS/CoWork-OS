import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { VisionTools } from "../vision-tools";

// Live 2026-12-26: a reviewer looked for a picture that was not made yet. The answer was that its
// path is outside the access profile, so the step ended with "User action required".
describe("a picture or PDF that is not there", () => {
  let root: string;
  let vision: VisionTools;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "vision-missing-"));
    const workspace: Workspace = {
      id: "w1",
      name: "Test",
      path: root,
      createdAt: Date.now(),
      permissions: { read: true, write: false, delete: false, network: true, shell: false },
      isTemp: true,
    };
    vision = new VisionTools(workspace, { logEvent: vi.fn() } as Any, "task-1");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const look = (file: string) =>
    file.endsWith(".pdf")
      ? vision.readPdfVisual({ path: file })
      : vision.analyzeImage({ path: file });

  it.each([
    ["frame.png", "Image not found: frame.png"],
    ["later/frame.png", "Image not found: later/frame.png"],
    ["report.pdf", "PDF not found: report.pdf"],
  ])("says that %s was not found", async (file, error) => {
    await expect(look(file)).resolves.toMatchObject({ success: false, error });
  });

  it("says that a folder is not a file", async () => {
    mkdirSync(path.join(root, "frames.png"));
    await expect(look("frames.png")).resolves.toMatchObject({ error: "Not a file: frames.png" });
  });

  it.each(["png", "pdf"])("does not say whether a %s outside the access exists", async (type) => {
    const outside = path.join(homedir(), ".ssh", `missing.${type}`);
    await expect(look(outside)).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("outside the active access profile boundary"),
    });
  });
});
