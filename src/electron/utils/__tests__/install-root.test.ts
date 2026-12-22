import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repositoryRoot = path.resolve(__dirname, "..", "..", "..", "..");
let project: string;

beforeEach(() => {
  vi.resetModules();
  // A project with folders named like CoWork's own.
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-install-root-")));
  fs.mkdirSync(path.join(project, "resources", "skills"), { recursive: true });
  fs.mkdirSync(path.join(project, "connectors"), { recursive: true });
  vi.spyOn(process, "cwd").mockReturnValue(project);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(project, { recursive: true, force: true });
});

describe("getInstallRoot", () => {
  it("finds CoWork's folder when the working directory is a user's project", async () => {
    const { getInstallRoot } = await import("../install-root");
    expect(getInstallRoot()).toBe(repositoryRoot);
  });

  it("keeps bundled skills out of the user's project", async () => {
    const { CustomSkillLoader } = await import("../../agent/custom-skill-loader");
    expect(new CustomSkillLoader().getBundledSkillsDir()).toBe(
      path.join(repositoryRoot, "resources", "skills"),
    );
  });
});
