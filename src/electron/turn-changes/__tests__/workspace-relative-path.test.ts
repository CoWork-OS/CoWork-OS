import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { toWorkspaceRelativePath } from "../workspace-relative-path";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("toWorkspaceRelativePath", () => {
  it("gives a workspace file's path relative to the workspace", () => {
    expect(toWorkspaceRelativePath("/work/site", "/work/site/docs/notes.md")).toBe(
      path.join("docs", "notes.md"),
    );
  });

  it("matches the workspace's real path when the workspace is reached through a symlink", () => {
    const real = fs.mkdtempSync(path.join(os.tmpdir(), "ws-real-"));
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ws-link-"));
    made.push(real, parent);
    const link = path.join(parent, "site");
    fs.symlinkSync(real, link);
    const realFile = path.join(fs.realpathSync(real), "release-notes.md");

    expect(toWorkspaceRelativePath(link, realFile)).toBe("release-notes.md");
  });

  it("keeps the path of a file outside the workspace, or with no workspace", () => {
    expect(toWorkspaceRelativePath("/work/site", "/elsewhere/a.md")).toBe("/elsewhere/a.md");
    expect(toWorkspaceRelativePath("/work/site", "/work/site/..notes.md")).toBe("..notes.md");
    expect(toWorkspaceRelativePath(undefined, "/work/site/a.md")).toBe("/work/site/a.md");
  });
});
