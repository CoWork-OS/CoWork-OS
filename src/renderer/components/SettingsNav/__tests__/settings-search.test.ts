import { describe, expect, it } from "vitest";

import { settingsTargetKey } from "../settings-pages";
import { buildSettingsSearchItems, searchSettings } from "../settings-search";

const items = buildSettingsSearchItems(true);
const find = (query: string) => searchSettings(items, query);
const first = (query: string) => {
  const [hit] = find(query);
  return hit && settingsTargetKey(hit.target);
};

describe("settings search", () => {
  it("finds iMessage only where it is offered", () => {
    const titles = (...args: Parameters<typeof buildSettingsSearchItems>) =>
      searchSettings(buildSettingsSearchItems(...args), "imessage").map((hit) => hit.title);
    expect(titles(true)).toContain("iMessage");
    expect(titles(false)).not.toContain("iMessage");
    // A channel that is already set up stays reachable, so it can be removed.
    expect(titles(false, true)).toContain("iMessage");
  });

  it("finds single settings by name and says where they are", () => {
    expect(find("alert sound")[0]).toMatchObject({
      title: "Alert sound",
      path: "Notifications",
      anchor: { text: "Alert sound" },
    });
    expect(find("dock icon")[0]).toMatchObject({ title: "Show Dock icon", path: "General" });
  });

  it("puts the page first, then the settings that match", () => {
    const titles = find("notification").map((hit) => hit.title);
    expect(titles[0]).toBe("Notifications");
    expect(titles).toEqual(expect.arrayContaining(["Banner notifications"]));
    expect(find("shortcut")[0].title).toBe("Keyboard shortcuts");
  });

  it("finds a setting by the words people use for it", () => {
    for (const [query, title] of [
      ["dark mode", "Color mode"],
      ["font size", "Interface font"],
      ["hotkeys", "Keyboard shortcuts"],
      ["prevent sleep", "Keep the computer awake while tasks run"],
      ["compact mode", "Interface density"],
    ]) {
      expect(find(query).map((hit) => hit.title)).toContain(title);
    }
  });

  it("finds installed programs by their display name or fixed command", () => {
    for (const query of [
      "installed programs",
      "Codex",
      "Codex ACP",
      "codex-acp",
      "Antigravity",
      "agy acp",
      "Muse Code",
      "muse acp",
    ]) {
      expect(first(query)).toBe("aimodels:agents");
    }
  });

  it("routes words to the part of the page they belong to", () => {
    expect(first("feature packs")).toBe("customize");
    expect(first("customize")).toBe("customize");
    expect(first("watchdog")).toBe("automations:queue");
    expect(first("event gate")).toBe("automations:triggers");
    expect(first("camofox")).toBe("browser");
    expect(first("lm studio")).toBe("aimodels:llm");
    expect(first("tavily")).toBe("aimodels:search");
    expect(first("openai image")).toBe("aimodels:image");
    expect(first("discord")).toBe("morechannels:discord");
  });

  it("still finds places by the names they had before, which messages in the app use", () => {
    for (const [query, target] of [
      ["System & Security", "system"],
      ["Privacy & Security", "system"],
      ["Guardrails", "guardrails"],
      ["Integrations", "addtools"],
      ["AI Models", "aimodels:llm"],
      ["More Channels", "morechannels:discord"],
      ["Voice", "voice"],
      ["Updates", "updates"],
    ]) {
      expect(first(query), query).toBe(target);
    }
  });

  it("needs every word to match", () => {
    expect(find("claude video")).toEqual([]);
    expect(find("zzzz")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });

  it("matches the start of words, and part of a word only from three letters", () => {
    expect(find("hub").map((hit) => hit.title)).toContain("Skill Store");
    expect(find("oo")).toEqual([]);
  });

  it("leaves out settings that exist only on a Mac elsewhere", () => {
    const other = buildSettingsSearchItems(false).map((item) => item.title);
    expect(other).not.toContain("Show Dock icon");
    expect(other).toContain("Alert sound");
  });

  it("gives every result its own id", () => {
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });
});
