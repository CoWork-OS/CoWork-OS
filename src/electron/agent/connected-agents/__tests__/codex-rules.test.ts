import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowsWithoutAsking, findAllowingRules, ruleFolders } from "../codex-rules";

describe("Codex's saved rules", () => {
  it.each([
    ["an allowed command", 'prefix_rule(pattern=["git", "push"], decision="allow")'],
    ["a rule without a decision, which allows", 'prefix_rule(pattern=["ls"])'],
    ["an allowed host", 'network_rule(host="example.com", protocol="https", decision="allow")'],
    ["a decision worked out by the file", 'prefix_rule(pattern=["ls"], decision=D)'],
    ["a decision put together", 'prefix_rule(pattern=["ls"], decision="forbidden" and "allow")'],
    ["one among others", 'prefix_rule(pattern=["a"], decision="prompt")\nprefix_rule(["b"])'],
    ["a word that only names a decision", 'prefix_rule(pattern=["decision", "=", "prompt"])'],
    ["one in a nested list", 'prefix_rule(pattern=[f(decision="prompt")])'],
    ["code", 'D = "allow"'],
    ["an unknown call", 'load("//more.rules", "x")'],
    ["an unfinished rule", 'prefix_rule(pattern=["ls"], decision="prompt"'],
  ])("finds %s", (_what, source) => {
    expect(allowsWithoutAsking(source)).toBe(true);
  });

  it("reads a file made to take forever at once", () => {
    const started = performance.now();
    expect(allowsWithoutAsking(`"""${"\\\\a".repeat(5_000)}`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it.each([
    ["an empty file", "\n"],
    ["comments", '# prefix_rule(pattern=["ls"], decision="allow")\n'],
    [
      "what only asks or forbids",
      `prefix_rule(
      pattern = ["rm", ["-r", "-rf"]],  # decision="allow"
      decision = "forbidden",
      justification = "It said decision=\\"allow\\" (once).",
    )
    prefix_rule(pattern=["git"], decision='prompt')
    network_rule(host="example.com", protocol="https", decision="deny")`,
    ],
    ["where a program is", 'host_executable(name="git", paths=["/usr/bin/git"])'],
  ])("lets %s pass", (_what, source) => {
    expect(allowsWithoutAsking(source)).toBe(false);
  });

  it("looks beside every settings file that counts", () => {
    const config = {
      layers: [
        { name: { type: "user", file: "/home/me/.codex/config.toml" } },
        { name: { type: "project", dotCodexFolder: "/work/.codex" } },
        { name: { type: "project", dotCodexFolder: "/other/.codex" }, disabledReason: "untrusted" },
        { name: { type: "system", file: "/etc/codex/config.toml" } },
        { name: { type: "sessionFlags" } },
      ],
    };
    expect(ruleFolders(config, "/home/me/.codex")).toEqual([
      "/home/me/.codex/rules",
      "/work/.codex/rules",
      "/etc/codex/rules",
    ]);
    expect(ruleFolders(undefined, "")).toEqual([]);
  });

  describe("on disk", () => {
    let base: string;
    beforeEach(() => {
      base = fs.mkdtempSync(path.join(os.tmpdir(), "codex-rules-"));
    });
    afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

    it("names the first file that lets something through", async () => {
      const missing = path.join(base, "missing");
      const rules = path.join(base, "rules");
      fs.mkdirSync(rules);
      fs.writeFileSync(
        path.join(rules, "a.rules"),
        'prefix_rule(pattern=["a"], decision="prompt")',
      );
      fs.writeFileSync(path.join(rules, "notes.txt"), "prefix_rule");
      expect(await findAllowingRules([missing, rules])).toBeUndefined();
      fs.writeFileSync(path.join(rules, "b.rules"), 'prefix_rule(pattern=["b"], decision="allow")');
      expect(await findAllowingRules([missing, rules])).toBe(path.join(rules, "b.rules"));
    });

    it("takes what it can't read for one that allows", async () => {
      const rules = path.join(base, "rules");
      fs.mkdirSync(path.join(rules, "folder.rules"), { recursive: true });
      expect(await findAllowingRules([rules])).toBe(path.join(rules, "folder.rules"));
    });
  });
});
