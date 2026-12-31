import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { projectInstructionsMessage, readProjectInstructions } from "../project-instructions";

describe("the project's instructions for Claude Code", () => {
  let base: string;
  let root: string;
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  const read = (permissions: Partial<Workspace["permissions"]> = {}) =>
    readProjectInstructions({
      path: root,
      permissions: {
        read: true,
        write: true,
        delete: false,
        network: true,
        shell: true,
        unrestrictedFileAccess: true,
        accessSandboxMode: "danger-full-access",
        ...permissions,
      },
    });

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-instructions-")));
    root = path.join(base, "project");
    fs.mkdirSync(root);
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("finds nothing in a project without them", () => {
    write("AGENTS.md", "  \n");
    fs.mkdirSync(path.join(root, "CLAUDE.md"));
    expect(read()).toBeNull();
  });

  it("takes every file once, also when one is a link to or a copy of another", () => {
    write("AGENTS.md", "Use tabs.");
    fs.symlinkSync("AGENTS.md", path.join(root, "CLAUDE.md"));
    write(".claude/CLAUDE.md", "Use tabs.\n");
    write("CLAUDE.local.md", "My port is 4000.");
    const found = read()!;
    expect(found.files).toEqual(["AGENTS.md", "CLAUDE.local.md"]);
    expect(found.text.match(/Use tabs\./g)).toHaveLength(1);
    expect(projectInstructionsMessage(found)).toBe(
      "Claude Code follows this project's AGENTS.md and CLAUDE.local.md.",
    );
  });

  it("does not follow a link out of the project, whatever the access", () => {
    fs.writeFileSync(path.join(base, "private.txt"), "private text");
    fs.symlinkSync(path.join(base, "private.txt"), path.join(root, "CLAUDE.md"));
    expect(read()).toBeNull();
  });

  it("follows the rules of an access profile", () => {
    write("AGENTS.md", "Use tabs.");
    write("CLAUDE.md", "Run the tests.");
    const rules = (...accessFilesystemRules: Array<{ path: string; access: "read" | "deny" }>) =>
      read({ accessFilesystemRules } as Partial<Workspace["permissions"]>)?.files;
    expect(rules({ path: root, access: "read" })).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(
      rules({ path: root, access: "read" }, { path: path.join(root, "CLAUDE.md"), access: "deny" }),
    ).toEqual(["AGENTS.md"]);
  });

  it("reads nothing in a folder it may not read", () => {
    write("AGENTS.md", "Use tabs.");
    expect(
      read({ read: false, unrestrictedFileAccess: false, accessSandboxMode: undefined }),
    ).toBeNull();
  });

  it("says when only the beginning fits", () => {
    write("AGENTS.md", `Start. ${"a ".repeat(30_000)}`);
    write("CLAUDE.md", "No room.");
    const found = read()!;
    expect(found.files).toEqual(["AGENTS.md"]);
    expect(found.text.length).toBeLessThan(41_000);
    expect(found.text).toContain("Only the beginning is shown");
    expect(found.text).toContain("There was no room for this file");
    expect(projectInstructionsMessage(found)).toBe(
      "Claude Code follows this project's AGENTS.md. Only the beginning of AGENTS.md fits. There was no room for CLAUDE.md.",
    );
  });
});
