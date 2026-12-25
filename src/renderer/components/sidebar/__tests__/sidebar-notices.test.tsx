import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasComposerPredictionAvailable,
  markComposerPredictionAvailable,
} from "../../../hooks/useComposerPredictions";
import {
  orderDeck,
  recordSeenSidebarNotices,
  rotateDeck,
  SIDEBAR_NOTICES,
  SidebarNotices,
} from "../SidebarNotices";

const predictionNotice = SIDEBAR_NOTICES.find((notice) => notice.id === "composer-predictions-v1")!;
const seenKey = "cowork.sidebarNotices.seen";
const dismissedKey = "cowork.sidebarNotices.dismissed";

describe("composer prediction discovery", () => {
  let stored: Map<string, string>;
  let events: EventTarget & { electronAPI?: { getComposerPrediction: () => void } };

  beforeEach(() => {
    stored = new Map();
    events = Object.assign(new EventTarget(), {
      electronAPI: { getComposerPrediction: () => {} },
    });
    vi.stubGlobal("window", events);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("waits for the first usable prediction, then persists availability and announces it once", () => {
    const changed = vi.fn();
    events.addEventListener("composer-predictions-available-changed", changed);
    expect(hasComposerPredictionAvailable()).toBe(false);
    expect(renderToStaticMarkup(createElement(SidebarNotices))).not.toContain(
      "New: Composer predictions",
    );
    markComposerPredictionAvailable();
    markComposerPredictionAvailable();
    expect(hasComposerPredictionAvailable()).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(createElement(SidebarNotices))).toContain(
      "New: Composer predictions",
    );
  });

  it("does not advertise predictions on hosts without the prediction API", () => {
    markComposerPredictionAvailable();
    delete events.electronAPI;
    expect(renderToStaticMarkup(createElement(SidebarNotices))).not.toContain(
      "New: Composer predictions",
    );
  });

  it("records a notice as seen once, including after a remount or reload", () => {
    expect(recordSeenSidebarNotices([predictionNotice])).toEqual([predictionNotice.id]);
    expect(JSON.parse(stored.get(seenKey)!)).toContain(predictionNotice.id);
    expect(recordSeenSidebarNotices([predictionNotice])).toEqual([]);
  });

  it("keeps a dismissed notice hidden without hiding other sidebar notices", () => {
    markComposerPredictionAvailable();
    stored.set(dismissedKey, JSON.stringify([predictionNotice.id]));
    const markup = renderToStaticMarkup(createElement(SidebarNotices));
    expect(markup).not.toContain("New: Composer predictions");
    expect(markup).toContain("See how people use CoWork OS");
  });

  it("opens Appearance settings so users can turn predictions on or off", () => {
    const opened = vi.fn();
    events.addEventListener("open-settings", (event) => opened((event as CustomEvent).detail));
    predictionNotice.onActivate({ openUseCasesFallback: vi.fn() });
    expect(opened).toHaveBeenCalledExactlyOnceWith({ tab: "appearance" });
  });

  it("opens the connectors settings from the Meshy notice", () => {
    const opened = vi.fn();
    events.addEventListener("open-settings", (event) => opened((event as CustomEvent).detail));
    SIDEBAR_NOTICES.find((notice) => notice.id === "meshy-3d-v1")!.onActivate({
      openUseCasesFallback: vi.fn(),
    });
    expect(opened).toHaveBeenCalledExactlyOnceWith({ tab: "connectors", connector: "meshy" });
  });

  it("keeps seen state within the session when storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("storage disabled");
      },
      setItem: () => {
        throw new Error("storage disabled");
      },
    });
    const seen = new Set<string>();
    expect(recordSeenSidebarNotices([predictionNotice], seen)).toEqual([predictionNotice.id]);
    expect(recordSeenSidebarNotices([predictionNotice], seen)).toEqual([]);
    expect(() => markComposerPredictionAvailable()).not.toThrow();
  });
});

describe("notice deck", () => {
  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("sends the top card to the back, and brings the back card to the top", () => {
    expect(rotateDeck(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    expect(rotateDeck(["a", "b", "c"], -1)).toEqual(["c", "a", "b"]);
    expect(rotateDeck(["a", "b", "c"], 2)).toEqual(["c", "a", "b"]);
    expect(rotateDeck(["a"], 1)).toEqual(["a"]);
  });

  it("keeps the swiped order when notices appear or are dismissed", () => {
    expect(orderDeck(["b", "c", "a"], ["a", "b", "c", "d"])).toEqual(["b", "c", "a", "d"]);
    expect(orderDeck(["b", "c", "a"], ["a", "c"])).toEqual(["c", "a"]);
    expect(orderDeck([], ["a", "b"])).toEqual(["a", "b"]);
  });

  it("draws the first notice on top with the next two behind it, and dots for every notice", () => {
    const markup = renderToStaticMarkup(createElement(SidebarNotices));
    expect(markup.match(/class="sidebar-notice-card is-depth-/g)).toHaveLength(2);
    expect(markup).toMatch(/is-depth-0[^>]*aria-label="New: 3D models with Meshy"/);
    expect(markup).toMatch(
      /is-depth-1[^>]*aria-label="See how people use CoWork OS"[^>]*aria-hidden="true"/,
    );
    expect(markup).toContain('aria-label="Show notice 2 of 2: See how people use CoWork OS"');
    expect(markup).toContain("Notice 1 of 2: New: 3D models with Meshy");
  });
});

describe("Google search ended notice (#914)", () => {
  const endedNotice = SIDEBAR_NOTICES.find((notice) => notice.id === "google-search-ended-v1")!;
  const visibility = {
    composerPredictionAvailable: false,
    searchMovedOffRetiredProvider: false,
    fileDeletionDisabled: false,
  };

  it("shows only after search was moved off Google", () => {
    expect(endedNotice.isVisible?.(visibility)).toBe(false);
    expect(endedNotice.isVisible?.({ ...visibility, searchMovedOffRetiredProvider: true })).toBe(
      true,
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("comes first, and explains the switch and points to Web Search settings", () => {
    expect(SIDEBAR_NOTICES[0]).toBe(endedNotice);
    expect(endedNotice.description).toMatch(/1 January 2027/);
    expect(endedNotice.description).toMatch(/Settings → AI Models → Web Search/);
  });

  it("opens Web Search settings", () => {
    const events = new EventTarget();
    vi.stubGlobal("window", events);
    const opened = vi.fn();
    events.addEventListener("open-settings", (event) => opened((event as CustomEvent).detail));
    endedNotice.onActivate({ openUseCasesFallback: vi.fn() });
    expect(opened).toHaveBeenCalledExactlyOnceWith({ tab: "search" });
  });
});

describe("file deletion disabled notice (#609)", () => {
  const notice = SIDEBAR_NOTICES.find((entry) => entry.id === "file-deletion-disabled-v1")!;
  const visibility = {
    composerPredictionAvailable: false,
    searchMovedOffRetiredProvider: false,
    fileDeletionDisabled: false,
  };

  afterEach(() => vi.unstubAllGlobals());

  it("shows only when the selected workspace has a stored delete: false", () => {
    expect(notice.isVisible?.(visibility)).toBe(false);
    expect(notice.isVisible?.({ ...visibility, fileDeletionDisabled: true })).toBe(true);
  });

  it("explains the setting concisely and opens System & Security settings", () => {
    expect(notice.description).toBe(
      "The agent can't delete files in this workspace, so commands like rm are refused. You can allow it in settings.",
    );
    const events = new EventTarget();
    vi.stubGlobal("window", events);
    const opened = vi.fn();
    events.addEventListener("open-settings", (event) => opened((event as CustomEvent).detail));
    notice.onActivate({ openUseCasesFallback: vi.fn() });
    expect(opened).toHaveBeenCalledExactlyOnceWith({ tab: "system" });
  });
});
