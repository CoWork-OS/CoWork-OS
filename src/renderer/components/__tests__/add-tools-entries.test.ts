import { describe, expect, it } from "vitest";
import type { SkillStatusEntry } from "../../../shared/types";
import {
  appEntries,
  channelEntries,
  groupTools,
  joinWords,
  mcpEntry,
  packEntry,
  registryMcpEntry,
  registryPackEntry,
  registrySkillEntry,
  searchTools,
  skillEntry,
  withoutCopies,
  type ToolEntry,
} from "../add-tools-entries";

const missing = (over: Partial<SkillStatusEntry["missing"]> = {}) => ({
  bins: [],
  anyBins: [],
  env: [],
  config: [],
  os: [],
  ...over,
});
const skill = (over: Partial<SkillStatusEntry> = {}) =>
  skillEntry({
    id: "mail",
    name: "Mail",
    description: "Read mail",
    source: "bundled",
    disabled: false,
    blockedByAllowlist: false,
    eligible: true,
    missing: missing(),
    ...over,
  } as SkillStatusEntry);
const pack = (over: Partial<Parameters<typeof packEntry>[0]> = {}) =>
  packEntry({
    name: "legal",
    displayName: "Legal",
    description: "Reviews contracts",
    state: "registered",
    enabled: true,
    ...over,
  });
const server = { id: "files", name: "Files", enabled: true };
const clawHub = (id: string, name: string, author?: string, description = "") =>
  registrySkillEntry({
    id,
    name,
    description,
    version: "1.0.0",
    source: "clawhub",
    author,
    ownerHandle: author?.replace("@", ""),
  });
const named = (entries: ToolEntry[], name: string) => entries.find((entry) => entry.name === name)!;

describe("what Add tools says about a tool", () => {
  it("never says that something is unknown", () => {
    const entries = [
      ...appEntries([], false),
      ...appEntries(null, null),
      ...channelEntries([], true),
      ...channelEntries(null, true),
      pack(),
      pack({ state: "error" }),
      pack({ enabled: false }),
      pack({ policyBlocked: true }),
      skill(),
      skill({ missing: missing({ bins: ["himalaya"] }) }),
      mcpEntry(server, []),
      mcpEntry(server, null),
      registryPackEntry({ id: "p", name: "p", displayName: "P", description: "" }),
      registryMcpEntry({ id: "m", name: "M" }),
      clawHub("c", "C"),
    ];
    for (const entry of entries) {
      expect(`${entry.state} ${entry.detail}`).not.toMatch(/unknown|readiness/i);
      expect(entry.action).toMatch(/^(Add|Connect|Fix|Open|Set up)$/);
    }
  });

  it("offers to connect an app without an account and names the saved one", () => {
    const entries = appEntries([{ id: "builtin:notion" }, { id: "builtin:gmail" }], true);
    expect(named(entries, "Notion")).toMatchObject({ state: "Account added", action: "Open" });
    expect(named(entries, "Gmail")).toMatchObject({ state: "Account added", added: true });
    expect(named(entries, "Teams meeting transcripts")).toMatchObject({ added: true });
    expect(named(entries, "Box")).toMatchObject({ action: "Connect", added: false });
    expect(named(entries, "Box").state).toBeUndefined();
  });

  it("only offers to open an app whose account it can't read", () => {
    expect(named(appEntries(null, null), "Notion")).toMatchObject({ action: "Open", added: false });
    expect(named(appEntries([], false), "Meeting recorder")).toMatchObject({ action: "Open" });
    expect(named(channelEntries(null, true), "Slack")).toMatchObject({
      action: "Open",
      added: false,
    });
  });

  it("offers iMessage only on a Mac, or where it is already set up", () => {
    const names = (...args: Parameters<typeof channelEntries>) =>
      channelEntries(...args).map((entry) => entry.name);
    const saved = { type: "imessage", enabled: false, status: "disconnected" } as const;
    expect(names([], true)).toContain("iMessage");
    expect(names([], false)).not.toContain("iMessage");
    expect(names(null, false)).not.toContain("iMessage");
    expect(names([saved], false)).toContain("iMessage");
    expect(names([], false)).toContain("BlueBubbles");
  });

  it("shows a channel's real connection, the failing one first", () => {
    const state = (...channels: Parameters<typeof channelEntries>[0] & object) =>
      named(channelEntries(channels, true), "Slack");
    const on = { type: "slack", enabled: true } as const;
    expect(state()).toMatchObject({ action: "Connect", added: false });
    expect(state({ ...on, status: "connected" })).toMatchObject({ state: "Connected" });
    expect(state({ ...on, status: "disconnected" })).toMatchObject({ state: "Not connected" });
    expect(state({ ...on, enabled: false, status: "error" })).toMatchObject({
      state: "Off",
      action: "Open",
      attention: false,
    });
    expect(state({ ...on, status: "connected" }, { ...on, status: "error" })).toMatchObject({
      state: "Could not connect",
      action: "Fix",
      attention: true,
    });
  });

  it("names what a skill needs", () => {
    const needs = (over: Partial<SkillStatusEntry["missing"]>) => skill({ missing: missing(over) });
    expect(needs({ bins: ["himalaya"] })).toMatchObject({
      state: "Needs himalaya",
      action: "Set up",
      attention: true,
    });
    expect(needs({ bins: ["ffmpeg"], env: ["API_KEY"], anyBins: ["npm", "pnpm"] }).state).toBe(
      "Needs ffmpeg, API_KEY and npm or pnpm",
    );
    // Nothing you install makes a macOS skill run on Windows.
    expect(needs({ os: ["darwin"], bins: ["memo"] })).toMatchObject({
      state: "Only for macOS",
      action: "Open",
      attention: false,
    });
    expect(skill().state).toBe("On");
    expect(skill({ disabled: true, missing: missing({ bins: ["x"] }) })).toMatchObject({
      state: "Off",
      attention: false,
    });
  });

  it("shows an MCP server's connection and its error", () => {
    const error = "spawn files ENOENT";
    expect(mcpEntry(server, [{ id: "files", status: "connected" }]).state).toBe("Connected");
    expect(mcpEntry(server, []).state).toBe("Not connected");
    expect(mcpEntry(server, null).state).toBeUndefined();
    expect(mcpEntry(server, [{ id: "files", status: "error", error }])).toMatchObject({
      state: "Could not connect",
      detail: error,
      action: "Fix",
      attention: true,
    });
    expect(
      mcpEntry({ ...server, enabled: false }, [{ id: "files", status: "error", error }]),
    ).toMatchObject({ state: "Off", attention: false });
    expect(
      mcpEntry(server, [{ id: "files", status: "error", blockedByPolicy: true }]),
    ).toMatchObject({ state: "Blocked by policy", attention: false });
  });

  it("keeps the source names that the opened pages look for", () => {
    expect(pack().source).toBe("Installed Feature Pack");
    expect(skill().source).toBe("bundled skill");
    expect(clawHub("c", "C").source).toBe("ClawHub");
    expect(registryMcpEntry({ id: "m", name: "M" }).source).toBe("MCP registry");
    expect(
      registryPackEntry({ id: "p", name: "p", displayName: "P", description: "" }).source,
    ).toBe("Feature Pack registry");
  });

  it("joins words like a sentence", () => {
    expect(joinWords([])).toBe("");
    expect(joinWords(["a"])).toBe("a");
    expect(joinWords(["a", "b"])).toBe("a and b");
    expect(joinWords(["a", "b", "c"], "or")).toBe("a, b or c");
  });
});

describe("the order of Add tools", () => {
  it("starts with what is broken, then what you can connect, then what you have", () => {
    const groups = groupTools([
      ...appEntries([{ id: "builtin:notion" }], false),
      ...channelEntries([{ type: "slack", enabled: true, status: "connected" }]),
      skill({ missing: missing({ bins: ["himalaya"] }) }),
      pack(),
      pack({ name: "broken", displayName: "Broken", state: "error" }),
      mcpEntry(server, [{ id: "files", status: "connected" }]),
    ]);
    expect(groups.map((group) => group.title)).toEqual([
      "Needs attention",
      "Apps",
      "Channels",
      "Added",
    ]);
    const names = groups.map((group) => group.entries.map((entry) => entry.name));
    expect(names[0]).toEqual(["Broken"]);
    expect(names[1]).not.toContain("Notion");
    expect(names[2]).not.toContain("Slack");
    expect(names[3]).toEqual(["Notion", "Slack", "Files"]);
  });

  it("leaves out empty groups", () => {
    expect(groupTools([])).toEqual([]);
    expect(groupTools(appEntries([], false)).map((group) => group.title)).toEqual(["Apps"]);
  });

  it("puts what is named like the search first, and ClawHub after your own", () => {
    const entries = [
      pack({ description: "Reviews contracts and posts to Slack" }),
      clawHub("a", "slack"),
      clawHub("b", "Better Slack"),
      skill({ id: "s1", name: "Slack Action Items" }),
      skill({ id: "s2", name: "Slack" }),
      registryMcpEntry({ id: "m", name: "Slack" }),
      ...channelEntries([], true),
    ];
    expect(searchTools(entries, " SLACK ").map((entry) => `${entry.label}: ${entry.name}`)).toEqual(
      [
        "Channel: Slack",
        "MCP server: Slack",
        "Skill: Slack",
        "Skill: Slack Action Items",
        "ClawHub skill: slack",
        "ClawHub skill: Better Slack",
        "Feature Pack: Legal",
      ],
    );
  });

  it("keeps a catalog's match on a field that the card doesn't show", () => {
    const entry = registryPackEntry({ id: "p", name: "p", displayName: "Ops", description: "" });
    expect(searchTools([entry, ...channelEntries([], true)], "retention")).toEqual([entry]);
  });

  it("shows one of an author's copies, and every author's skill with the same id", () => {
    const entries = [
      clawHub("1", "pdf", "@one", "Edit PDFs"),
      clawHub("2", "pdf", "@one", "Edit PDFs"),
      clawHub("3", "pdf", "@two", "Edit PDFs"),
      clawHub("1", "Pdf tools", "@three", "Merge PDFs"),
    ];
    expect(withoutCopies(entries).map((entry) => [entry.targetId, entry.detail])).toEqual([
      ["clawhub:one/1", "By @one"],
      ["clawhub:two/3", "By @two"],
      ["clawhub:three/1", "By @three"],
    ]);
  });
});
