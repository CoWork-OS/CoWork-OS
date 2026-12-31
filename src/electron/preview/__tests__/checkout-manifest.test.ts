import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requirePreviewScript } from "../checkout-manifest";

describe("preview package selection", () => {
  let root: string, checkout: string;
  const host = { assertTaskWorkspaceFilesystemAccess: vi.fn() };
  const dev = JSON.stringify({ scripts: { dev: "node app.cjs" } });
  beforeEach(() => {
    host.assertTaskWorkspaceFilesystemAccess.mockReset();
    root = realpathSync(mkdtempSync(join(tmpdir(), "preview-manifest-")));
    checkout = join(root, "task");
    mkdirSync(checkout);
    writeFileSync(join(root, "package.json"), dev);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it("uses only the selected directory's own dev script", async () => {
    await expect(requirePreviewScript(host, "task", checkout)).rejects.toThrow("dev script");
    writeFileSync(join(checkout, "package.json"), dev);
    await expect(requirePreviewScript(host, "task", checkout)).resolves.toBeUndefined();
    expect(host.assertTaskWorkspaceFilesystemAccess).toHaveBeenCalledWith(
      "task",
      join(checkout, "package.json"),
      "read",
      "checkout manifest",
    );
  });
  it("does not treat a symlink to the base package as a checkout script", async () => {
    symlinkSync(join(root, "package.json"), join(checkout, "package.json"));
    await expect(requirePreviewScript(host, "task", checkout)).rejects.toThrow("dev script");
  });
  it("refuses a missing, blank or malformed script", async () => {
    for (const text of ["{", "{}", JSON.stringify({ scripts: { dev: " " } })]) {
      writeFileSync(join(checkout, "package.json"), text);
      await expect(requirePreviewScript(host, "task", checkout)).rejects.toThrow("dev script");
    }
  });
  it("observes the task's path policy first", async () => {
    host.assertTaskWorkspaceFilesystemAccess.mockImplementationOnce(() => {
      throw new Error("read denied");
    });
    await expect(requirePreviewScript(host, "task", root)).rejects.toThrow("read denied");
  });
});
