import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PINNED_SIDEBAR_DESTINATIONS,
  SIDEBAR_RAIL_STORAGE_KEY,
  getActiveSidebarDestination,
  getSidebarDestination,
  getSidebarRailLayout,
  getSidebarRailShortcutTargets,
  isCustomSidebarRailOrder,
  isSidebarDestinationAvailable,
  moveSidebarDestination,
  readPinnedSidebarDestinations,
  readSidebarRailOrder,
  shiftSidebarDestination,
  togglePinnedSidebarDestination,
  writePinnedSidebarDestinations,
  writeSidebarRailOrder,
} from "../sidebar-destinations";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

const ids = (items: Array<{ id: string }>) => items.map((item) => item.id);

const desktopContext = { isCalm: false, isBrowserHost: false };
const calmContext = { isCalm: true, isBrowserHost: false };

describe("getActiveSidebarDestination", () => {
  it("maps app views to rail destinations", () => {
    const active = (view: string) => getActiveSidebarDestination(view, "sessions", calmContext);
    expect(active("main")).toBe("home");
    expect(active("home")).toBe("home");
    expect(active("work")).toBe("work");
    expect(active("team")).toBe("team");
    expect(active("inboxAgent")).toBe("inbox");
    expect(active("agents")).toBe("agents");
    expect(active("missionControl")).toBe("missionControl");
    expect(active("settings")).toBeNull();
    // Git Changes only exists in the browser host, so the desktop app highlights nothing.
    expect(getActiveSidebarDestination("git", "sessions", desktopContext)).toBeNull();
  });

  it("keeps Team highlighted on Devices in Calm, and Devices elsewhere", () => {
    expect(getActiveSidebarDestination("devices", "sessions", calmContext)).toBe("team");
    expect(getActiveSidebarDestination("devices", "sessions", desktopContext)).toBe("devices");
  });

  it("offers the project plan on every desktop and highlights it on its page", () => {
    const calm = getSidebarRailLayout(calmContext, []);
    expect(ids(calm.more)).toContain("projectPlan");
    expect(ids(calm.rail)).not.toContain("projectPlan");
    expect(getActiveSidebarDestination("project", "sessions", calmContext)).toBe("projectPlan");
    expect(ids(getSidebarRailLayout({ isCalm: false, isBrowserHost: false }, []).more)).toContain(
      "projectPlan",
    );
  });

  it("keeps Agents highlighted while the panel shows the bot roster", () => {
    expect(getActiveSidebarDestination("main", "bots", calmContext)).toBe("agents");
    expect(getActiveSidebarDestination("agents", "bots", calmContext)).toBe("agents");
    expect(getActiveSidebarDestination("automations", "bots", calmContext)).toBe("automations");
  });
});

describe("getSidebarRailLayout", () => {
  it("keeps everyday work available across all desktop appearances", () => {
    const desktop = getSidebarRailLayout({ isCalm: false, isBrowserHost: false }, []);
    expect(ids(desktop.rail)).toEqual([
      "home",
      "work",
      "inbox",
      "agents",
      "automations",
      "library",
    ]);
    expect(ids(desktop.more)).toEqual([
      "devices",
      "missionControl",
      "build",
      "projectPlan",
      "personalApps",
      "addTools",
    ]);
    const browser = getSidebarRailLayout({ isCalm: false, isBrowserHost: true }, []);
    expect(ids(browser.rail)).not.toContain("work");
    expect(ids(browser.more)).not.toContain("build");

    const calm = getSidebarRailLayout({ isCalm: true, isBrowserHost: false }, []);
    expect(ids(calm.rail).slice(0, 3)).toEqual(["home", "work", "team"]);
    expect(ids(calm.rail)).toContain("library");
    expect(ids(calm.more)).toContain("build");
    expect(ids(calm.more)).toContain("personalApps");
    expect(ids(getSidebarRailLayout({ isCalm: true, isBrowserHost: true }, []).more)).not.toContain(
      "personalApps",
    );
    // Calm folds Devices into Team; Bots stays its own destination.
    expect(ids(calm.more)).not.toContain("devices");
    expect(ids(calm.rail)).toContain("agents");
  });

  it("orders pinned items by pin order and drops ones that are not visible", () => {
    const layout = getSidebarRailLayout({ isCalm: false, isBrowserHost: false }, [
      "missionControl",
      "build",
      "devices",
    ]);
    expect(ids(layout.pinned)).toEqual(["missionControl", "build", "devices"]);
  });

  it("hides Git Changes on the desktop app", () => {
    const layout = getSidebarRailLayout({ isCalm: false, isBrowserHost: false }, []);
    expect(ids(layout.rail)).not.toContain("gitChanges");
  });

  it("applies a saved order and keeps unnamed items in default order after it", () => {
    const layout = getSidebarRailLayout(
      { isCalm: false, isBrowserHost: false },
      [],
      ["automations", "inbox"],
    );
    expect(ids(layout.rail)).toEqual(["automations", "inbox", "home", "work", "agents", "library"]);
  });
});

describe("rail shortcuts and reordering", () => {
  it("numbers at most nine destinations, rail first then pinned", () => {
    const layout = getSidebarRailLayout({ isCalm: true, isBrowserHost: false }, [
      "devices",
      "missionControl",
      "build",
      "addTools",
    ]);
    const targets = getSidebarRailShortcutTargets(layout);
    expect(targets).toHaveLength(9);
    // A Devices pin from before Devices moved into Team is dropped in Calm.
    expect(ids(targets)).toEqual([
      "home",
      "work",
      "team",
      "inbox",
      "agents",
      "automations",
      "library",
      "missionControl",
      "build",
    ]);
  });

  it("moves an item before or after another", () => {
    const list = ["home", "inbox", "agents", "automations"] as const;
    expect(moveSidebarDestination([...list], "automations", "inbox", "before")).toEqual([
      "home",
      "automations",
      "inbox",
      "agents",
    ]);
    expect(moveSidebarDestination([...list], "home", "agents", "after")).toEqual([
      "inbox",
      "agents",
      "home",
      "automations",
    ]);
    expect(moveSidebarDestination([...list], "home", "missionControl", "after")).toEqual([...list]);
  });

  it("treats an order matching the default as not custom", () => {
    const context = { isCalm: false, isBrowserHost: false };
    expect(isCustomSidebarRailOrder(context, [])).toBe(false);
    expect(isCustomSidebarRailOrder(context, ["home", "work", "inbox", "agents"])).toBe(false);
    expect(isCustomSidebarRailOrder(context, ["inbox", "home"])).toBe(true);
    // Calm's Library sits last by default, so naming it last isn't custom either.
    expect(
      isCustomSidebarRailOrder({ isCalm: true, isBrowserHost: false }, [
        "home",
        "work",
        "team",
        "inbox",
        "agents",
        "automations",
        "library",
      ]),
    ).toBe(false);
    // An order saved before Work existed puts Work after the items it names.
    const saved = getSidebarRailLayout(
      { isCalm: true, isBrowserHost: false },
      [],
      ["home", "inbox", "agents", "automations", "library"],
    );
    expect(ids(saved.rail).slice(-2)).toEqual(["work", "team"]);
  });

  it("shifts an item one place and stops at the ends", () => {
    const list = ["home", "inbox", "agents"] as const;
    expect(shiftSidebarDestination([...list], "inbox", -1)).toEqual(["inbox", "home", "agents"]);
    expect(shiftSidebarDestination([...list], "inbox", 1)).toEqual(["home", "agents", "inbox"]);
    expect(shiftSidebarDestination([...list], "home", -1)).toEqual([...list]);
    expect(shiftSidebarDestination([...list], "agents", 1)).toEqual([...list]);
  });
});

describe("rail pin persistence", () => {
  it("starts with the default pins", () => {
    expect(readPinnedSidebarDestinations(memoryStorage())).toEqual([
      ...DEFAULT_PINNED_SIDEBAR_DESTINATIONS,
    ]);
  });

  it("keeps an explicit empty pin list", () => {
    const storage = memoryStorage();
    writePinnedSidebarDestinations([], storage);
    expect(readPinnedSidebarDestinations(storage)).toEqual([]);
  });

  it("round-trips pins and ignores unknown, fixed, and duplicate ids", () => {
    const storage = memoryStorage({
      [SIDEBAR_RAIL_STORAGE_KEY]: JSON.stringify({
        pinned: ["devices", "home", "nope", "devices", 7, "missionControl"],
      }),
    });
    expect(readPinnedSidebarDestinations(storage)).toEqual(["devices", "missionControl"]);
  });

  it("falls back to the defaults when storage holds invalid data", () => {
    const storage = memoryStorage({ [SIDEBAR_RAIL_STORAGE_KEY]: "{not json" });
    expect(readPinnedSidebarDestinations(storage)).toEqual([
      ...DEFAULT_PINNED_SIDEBAR_DESTINATIONS,
    ]);
  });

  it("stores the rail order beside the pins without either resetting the other", () => {
    const storage = memoryStorage();
    writeSidebarRailOrder(["agents", "home", "missionControl"], storage);
    writePinnedSidebarDestinations(["missionControl"], storage);
    // Only fixed rail items belong in the order.
    expect(readSidebarRailOrder(storage)).toEqual(["agents", "home"]);
    expect(readPinnedSidebarDestinations(storage)).toEqual(["missionControl"]);

    writeSidebarRailOrder([], storage);
    expect(readSidebarRailOrder(storage)).toEqual([]);
    expect(readPinnedSidebarDestinations(storage)).toEqual(["missionControl"]);
  });

  it("reads pins saved before the order existed", () => {
    const storage = memoryStorage({
      [SIDEBAR_RAIL_STORAGE_KEY]: JSON.stringify({ pinned: ["missionControl"] }),
    });
    expect(readPinnedSidebarDestinations(storage)).toEqual(["missionControl"]);
    expect(readSidebarRailOrder(storage)).toEqual([]);
  });

  it("toggles a pin on and off", () => {
    expect(togglePinnedSidebarDestination(["devices"], "missionControl")).toEqual([
      "devices",
      "missionControl",
    ]);
    expect(togglePinnedSidebarDestination(["devices", "missionControl"], "devices")).toEqual([
      "missionControl",
    ]);
  });
});

describe("isSidebarDestinationAvailable", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("allows every destination on the desktop app", () => {
    expect(isSidebarDestinationAvailable(getSidebarDestination("automations"))).toBe(true);
  });

  it("requires the host methods in a browser session", () => {
    vi.stubGlobal("window", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: { desktopMethods: { listRoutines: true } },
    });
    expect(isSidebarDestinationAvailable(getSidebarDestination("automations"))).toBe(true);
    expect(isSidebarDestinationAvailable(getSidebarDestination("inbox"))).toBe(false);
    expect(isSidebarDestinationAvailable(getSidebarDestination("build"))).toBe(true);
  });
});
