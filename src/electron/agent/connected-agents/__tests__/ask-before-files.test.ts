import { describe, expect, it } from "vitest";
import { fileRulesThatAsk, settingsThatAskBeforeFiles } from "../ask-before-files";

describe("the file rules OpenCode gets with Full access", () => {
  it.each([
    ["nothing set", [undefined], { "*": "ask" }],
    ["everything allowed", ["allow"], { "*": "ask" }],
    ["a question already", [{ edit: "ask" }], undefined],
    ["files forbidden", [{ "*": "allow", edit: "deny" }], undefined],
    ["everything forbidden", ["deny"], undefined],
    [
      "one kind of file forbidden",
      [{ edit: { "*": "allow", "*.env": "deny" } }],
      { "*": "ask", "*.env": "deny" },
    ],
    [
      "the agent's own rules last",
      [{ edit: { "*.env": "deny" } }, { edit: { "*": "deny", "docs/*": "allow" } }],
      { "*.env": "deny", "*": "deny", "docs/*": "ask" },
    ],
    ["rules for other tools", [{ bash: "deny" }], { "*": "ask" }],
  ])("%s", (_name, layers, rules) => {
    const result = fileRulesThatAsk(layers);
    expect(result).toEqual(rules);
    // The last rule that matches counts.
    if (rules) expect(Object.keys(result!)).toEqual(Object.keys(rules));
  });

  it("goes to the agents a person talks to, never to a helper or the general rules", () => {
    const added = settingsThatAskBeforeFiles({
      permission: { "*": "allow" },
      agent: {
        mine: { mode: "primary" },
        helper: { mode: "subagent" },
        both: { mode: "all" },
        plan: { mode: "primary", permission: { edit: "deny" } },
      },
    });
    const change = { permission: { edit: { "*": "ask" } } };
    expect(added).toEqual({ agent: { build: change, mine: change } });
  });

  it("adds nothing after a list that is there, so what it forbids still wins", () => {
    const own = { edit: { "docs/*": "allow", "*.md": "deny" } };
    expect(settingsThatAskBeforeFiles({ agent: { build: { permission: own } } })).toEqual({
      agent: { build: { permission: { edit: { "docs/*": "ask", "*.md": "deny" } } } },
    });
  });

  it("uses the older key where the settings do, because that one wins", () => {
    const build = { permission: { edit: "allow" } };
    expect(settingsThatAskBeforeFiles({ mode: { build }, agent: { build } })).toEqual({
      mode: { build: { permission: { edit: { "*": "ask" } } } },
    });
  });
});
