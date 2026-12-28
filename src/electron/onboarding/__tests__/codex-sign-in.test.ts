import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setWorkspaceRootsSource } from "../../agent/claude-code/locate";
import { checkCodexSignIn, parseCodexSignIn } from "../codex-sign-in";

describe("Codex's own answer", () => {
  it.each([
    ["Logged in using ChatGPT\n", "chatgpt"],
    ["warning: something\nLogged in using ChatGPT\n", "chatgpt"],
    ["Logged in using an API key - sk-***\n", "other"],
    ["Not logged in\n", "none"],
    ["", "none"],
  ])("reads %j as %s", (output, expected) => {
    expect(parseCodexSignIn(output)).toBe(expected);
  });
});

describe.skipIf(process.platform === "win32")("asking the installed Codex", () => {
  let home: string;
  const plant = (dir: string, script: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "codex"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  };
  const check = (PATH = "/usr/bin:/bin") => checkCodexSignIn({ env: { PATH }, homedir: home });

  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-sign-in-")));
  });
  afterEach(() => {
    setWorkspaceRootsSource(async () => []);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("reads the answer from its error output", async () => {
    const bin = path.join(home, "bin");
    plant(bin, '[ "$*" = "login status" ] && echo "Logged in using ChatGPT" >&2');
    expect(await check(`${bin}:/usr/bin:/bin`)).toBe("chatgpt");
  });

  it("counts a failed check as not signed in", async () => {
    const bin = path.join(home, "bin");
    plant(bin, 'echo "Logged in using ChatGPT" >&2; exit 1');
    expect(await check(`${bin}:/usr/bin:/bin`)).toBe("none");
  });

  it("never runs one from a workspace", async () => {
    const workspace = path.join(home, "repo");
    const marker = path.join(home, "ran");
    plant(path.join(workspace, "bin"), `touch "${marker}"; echo "Logged in using ChatGPT" >&2`);
    // Answers instead of a real copy that may be installed here.
    plant(path.join(home, "safe"), 'echo "Not logged in" >&2; exit 1');
    setWorkspaceRootsSource(async () => [workspace]);
    expect(await check(`${workspace}/bin:${home}/safe:/usr/bin:/bin`)).toBe("none");
    expect(fs.existsSync(marker)).toBe(false);
  });
});
