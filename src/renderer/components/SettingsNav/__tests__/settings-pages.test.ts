import { describe, expect, it } from "vitest";

import {
  SETTINGS_PAGES,
  findSettingsPage,
  resolveSettingsTarget,
  settingsTargetKey,
} from "../settings-pages";
import { FOCUSED_CARD_POOL } from "../../MainContent/focused-cards";
import { availableSettingsTarget, isSettingsTargetAvailable } from "../settings-host-availability";

describe("settings pages", () => {
  it("lists every group once, so each header is followed by its own pages", () => {
    const headers = SETTINGS_PAGES.map((page) => page.group).filter(
      (group, index, groups) => group !== groups[index - 1],
    );
    expect(new Set(headers).size).toBe(headers.length);
  });

  it("puts each place on one page only", () => {
    const keys = SETTINGS_PAGES.flatMap((page) =>
      page.tabs.map((tab) => settingsTargetKey(tab.target)),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(SETTINGS_PAGES.map((page) => page.id)).size).toBe(SETTINGS_PAGES.length);
  });

  it("keeps everything the agent can use on one page", () => {
    const labels = SETTINGS_PAGES.find((page) => page.id === "tools")?.tabs.map((tab) => tab.label);
    expect(labels).toEqual([
      "Add tools",
      "Connectors",
      "MCP Servers",
      "Skills",
      "Skill Store",
      "Feature Packs",
      "Built-in Tools",
      "Extensions",
    ]);
  });

  it("opens the right place for tab names used elsewhere in the app", () => {
    const place = (tab: Parameters<typeof resolveSettingsTarget>[0]) => {
      const found = findSettingsPage(resolveSettingsTarget(tab));
      return `${found?.page.label} > ${found?.tab.label}`;
    };
    expect(place("llm")).toBe("AI & Models > AI Model");
    expect(place("claudecode")).toBe("AI & Models > Claude Code");
    expect(place("search")).toBe("AI & Models > Web Search");
    expect(place("system")).toBe("Security > Permissions");
    expect(place("guardrails")).toBe("Security > Safety Limits");
    expect(place("policies")).toBe("Security > Organization");
    expect(place("connectors")).toBe("Tools & Integrations > Connectors");
    expect(place("integrations")).toBe("Tools & Integrations > Connectors");
    expect(place("skillhub")).toBe("Tools & Integrations > Skill Store");
    expect(place("scheduled")).toBe("Automations > Scheduled Tasks");
    expect(place("controlplane")).toBe("Remote Access > Control Plane");
    expect(place("morechannels")).toBe("Channels > Teams");
    expect(place("tray")).toBe("General > General");
  });

  it("opens the asked part of a tab, and ignores a part the tab does not have", () => {
    expect(resolveSettingsTarget("morechannels", "discord")).toEqual({
      tab: "morechannels",
      sub: "discord",
    });
    expect(resolveSettingsTarget("telegram", "discord")).toEqual({ tab: "telegram" });
  });
});

describe("settings on the browser host", () => {
  const routines = [
    "listRoutines",
    "listWorkspaces",
    "getRoutineWorkflowCapabilities",
    "createRoutine",
    "updateRoutine",
    "removeRoutine",
    "runRoutineNow",
  ];
  const host = (...available: string[]) => ({
    isBrowserHost: true,
    hasMethods: (...required: string[]) => required.every((name) => available.includes(name)),
  });

  it("opens an automation part only when the host offers all it needs", () => {
    const target = { tab: "automations", sub: "routines" } as const;
    expect(isSettingsTargetAvailable(target, host(...routines))).toBe(true);
    expect(isSettingsTargetAvailable(target, host(...routines.slice(1)))).toBe(false);
    const queue = { tab: "automations", sub: "queue" } as const;
    expect(isSettingsTargetAvailable(queue, host("getQueueSettings", "saveQueueSettings"))).toBe(
      true,
    );
    expect(isSettingsTargetAvailable(queue, host("getQueueSettings"))).toBe(false);
  });

  it("falls back to the first tab of the page that works", () => {
    expect(
      availableSettingsTarget({ tab: "automations", sub: "hooks" }, host(...routines)),
    ).toEqual({ tab: "automations", sub: "routines" });
  });

  it("asks for the methods of the part as well as the tab", () => {
    const image = { tab: "aimodels", sub: "image" } as const;
    const models = ["getLLMSettings", "saveLLMSettings"];
    expect(isSettingsTargetAvailable(image, host(...models))).toBe(false);
    expect(
      isSettingsTargetAvailable(image, host(...models, "getImageSettings", "saveImageSettings")),
    ).toBe(true);
  });

  it("never offers settings the host has no service for", () => {
    const all = { isBrowserHost: true, hasMethods: () => true };
    expect(isSettingsTargetAvailable({ tab: "system" }, all)).toBe(false);
    expect(isSettingsTargetAvailable({ tab: "notifications" }, all)).toBe(false);
    expect(isSettingsTargetAvailable({ tab: "general" }, all)).toBe(true);
  });

  it("keeps every place open in the desktop app", () => {
    const desktop = { isBrowserHost: false, hasMethods: () => false };
    for (const { target } of SETTINGS_PAGES.flatMap((page) => page.tabs)) {
      expect(isSettingsTargetAvailable(target, desktop)).toBe(true);
    }
  });
});

describe("links into Settings", () => {
  it("opens Safety Limits from the start card about safety limits", () => {
    const action = FOCUSED_CARD_POOL.find((card) => card.id === "setup-guardrails")?.action;
    if (action?.type !== "settings") throw new Error("The card no longer opens Settings");
    const target = resolveSettingsTarget(action.tab as Parameters<typeof resolveSettingsTarget>[0]);
    expect(findSettingsPage(target)?.tab.label).toBe("Safety Limits");
  });
});
