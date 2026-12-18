import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GameBriefStatus, GameBriefSummary } from "../../../../shared/game-brief";
import type { WorkspaceKitFileStatus } from "../../../../shared/types";
import {
  GAME_BRIEF_BROWSER_HINT,
  GAME_BRIEF_ROOT_NOTICE,
  GameBriefRow,
  type GameBriefRowProps,
} from "../GameBriefRow";
import {
  KitFileRoleBadges,
  setUpGameBrief,
  subscribeKitRefreshOnReturn,
  visibleKitFiles,
} from "../WorkspaceKitPanel";

/** The first element in a tree that matches, expanding hook-free function components. */
function findElement(
  node: ReactNode,
  match: (element: ReactElement) => boolean,
): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, match);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (match(node)) return node;
  const props = node.props as Record<string, unknown>;
  if (typeof node.type === "function") {
    const found = findElement((node.type as (p: unknown) => ReactNode)(props), match);
    if (found) return found;
  }
  for (const value of Object.values(props)) {
    if (Array.isArray(value) || isValidElement(value)) {
      const found = findElement(value as ReactNode, match);
      if (found) return found;
    }
  }
  return null;
}

const buttonNamed = (label: string) => (element: ReactElement) =>
  element.type === "button" &&
  renderToStaticMarkup(<>{(element.props as { children?: ReactNode }).children}</>) === label;

function summary(overrides: Partial<GameBriefSummary> = {}): GameBriefSummary {
  return {
    kind: "brief",
    fiveLinesFilled: 3,
    missingFiveLines: ["Retry", "Proof runs"],
    hasLaunch: true,
    hasControls: true,
    hasTwoTakes: false,
    spendCeiling: { kind: "default_zero", text: "$0" },
    sizeBytes: 900,
    ...overrides,
  };
}

function brief(overrides: Partial<GameBriefStatus> = {}): GameBriefStatus {
  return { present: true, relPath: ".cowork/GAME.md", rootGuidePresent: false, ...overrides };
}

function row(props: Partial<GameBriefRowProps> = {}) {
  const full: GameBriefRowProps = {
    gameBrief: brief({ present: false }),
    busy: false,
    browserHost: false,
    onSetUp: vi.fn(async () => undefined),
    onOpen: vi.fn(),
    ...props,
  };
  return {
    props: full,
    element: <GameBriefRow {...full} />,
    html: renderToStaticMarkup(<GameBriefRow {...full} />),
  };
}

describe("GameBriefRow", () => {
  it("offers Set up GAME.md on desktop when there is no brief, with no Missing badge", () => {
    const { html } = row();
    expect(html).toContain("Game brief");
    expect(html).toContain("Set up GAME.md");
    expect(html).toContain("core loop");
    expect(html).not.toContain("Missing");
    expect(html).not.toContain(GAME_BRIEF_BROWSER_HINT);
  });

  it("clicking Set up runs the set-up handler", () => {
    const { props, element } = row();
    const button = findElement(element, buttonNamed("Set up GAME.md"));
    expect(button).not.toBeNull();
    (button!.props as { onClick: () => void }).onClick();
    expect(props.onSetUp).toHaveBeenCalledTimes(1);
  });

  it("points the browser host at the desktop app and offers no create button", () => {
    const { html, element } = row({ browserHost: true });
    expect(html).toContain(GAME_BRIEF_BROWSER_HINT);
    expect(html).not.toContain("Set up GAME.md");
    expect(findElement(element, (el) => el.type === "button")).toBeNull();
  });

  it("shows the root reference notice when a GAME.md sits at the workspace root", () => {
    const notice = GAME_BRIEF_ROOT_NOTICE.split(" not this")[0];
    expect(row({ gameBrief: brief({ present: false, rootGuidePresent: true }) }).html).toContain(
      notice,
    );
    expect(row().html).not.toContain(notice);
  });

  it("summarises a partly filled brief: Core loop 3/5 with the blank lines in the title", () => {
    const { html } = row({ gameBrief: brief({ summary: summary() }) });
    expect(html).toContain("Core loop 3/5");
    expect(html).toMatch(
      /title="Still blank: Retry, Proof runs"[^]*settings-badge--warning[^>]*>Core loop 3\/5/,
    );
    expect(html).toContain("Launch set");
    expect(html).toContain("Paid jobs checked");
    expect(html).toContain("listed price");
    expect(html).toContain("Open GAME.md");
    expect(html).not.toMatch(/approved/i);
  });

  it("marks a complete core loop as success and a missing launch path as a warning", () => {
    const html = row({
      gameBrief: brief({
        summary: summary({ fiveLinesFilled: 5, missingFiveLines: [], hasLaunch: false }),
      }),
    }).html;
    expect(html).toMatch(/settings-badge--success[^>]*>Core loop 5\/5/);
    expect(html).toMatch(/settings-badge--warning[^>]*>No launch path/);
  });

  it("flags a pasted guide, an empty template and an unreadable file", () => {
    expect(row({ gameBrief: brief({ summary: summary({ kind: "guide" }) }) }).html).toContain(
      "Looks like a pasted guide",
    );
    const empty = row({ gameBrief: brief({ summary: summary({ kind: "empty" }) }) }).html;
    expect(empty).toContain("Not filled in");
    expect(empty).not.toContain("Core loop");
    const unread = row({ gameBrief: brief({ unreadable: "symlink" }) }).html;
    expect(unread).toContain("Not read");
    expect(unread).toContain("a link to another file");
  });

  it("opens the brief through the handler", () => {
    const { props, element } = row({ gameBrief: brief({ summary: summary() }) });
    const button = findElement(element, buttonNamed("Open GAME.md"));
    (button!.props as { onClick: () => void }).onClick();
    expect(props.onOpen).toHaveBeenCalledTimes(1);
  });

  it("renders nothing before the status arrives", () => {
    expect(row({ gameBrief: undefined }).html).toBe("");
  });
});

describe("WorkspaceKitPanel game brief wiring", () => {
  it("sets up GAME.md through the kit open flow and then reads the status again", async () => {
    const calls: string[] = [];
    const api = {
      openWorkspaceKitFile: vi.fn(async () => {
        calls.push("open");
        return true;
      }),
      getWorkspaceKitStatus: vi.fn(async () => {
        calls.push("status");
      }),
    };
    await setUpGameBrief(api, "ws-1", async () => {
      await api.getWorkspaceKitStatus();
    });
    expect(api.openWorkspaceKitFile).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      relPath: ".cowork/GAME.md",
    });
    expect(calls).toEqual(["open", "status"]);
  });

  it("reports a refused set-up and skips the refresh", async () => {
    const refresh = vi.fn(async () => undefined);
    await expect(
      setUpGameBrief({ openWorkspaceKitFile: async () => false }, "ws-1", refresh),
    ).rejects.toThrow("GAME.md could not be set up.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes on window focus and when the page becomes visible, and cleans up", () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const refresh = vi.fn();
    const cleanup = subscribeKitRefreshOnReturn(win, doc, refresh);
    win.dispatchEvent(new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(1);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(2);
    cleanup();
    win.dispatchEvent(new Event("focus"));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("lists GAME.md only when it exists and marks it with a game badge", () => {
    const files: WorkspaceKitFileStatus[] = [
      { relPath: ".cowork/USER.md", exists: false } as WorkspaceKitFileStatus,
      {
        relPath: ".cowork/GAME.md",
        exists: false,
        optional: true,
        specialHandling: "game-brief",
      } as WorkspaceKitFileStatus,
    ];
    expect(visibleKitFiles(files).map((file) => file.relPath)).toEqual([".cowork/USER.md"]);
    const present = { ...files[1], exists: true };
    expect(visibleKitFiles([present])).toHaveLength(1);
    expect(renderToStaticMarkup(<KitFileRoleBadges file={present} />)).toBe(
      '<span class="settings-badge settings-badge--neutral">game</span>',
    );
    expect(renderToStaticMarkup(<KitFileRoleBadges file={files[0]} />)).toBe("");
  });
});
