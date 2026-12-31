import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WorktreeWorkspaceInfo } from "../../../../shared/types";
import { branchChoices, LaunchLine, placeChoices } from "../LaunchLine";
import { filterChoices, fitLaunchMenu } from "../LaunchMenu";

const info: WorktreeWorkspaceInfo = {
  workspaceId: "ws",
  available: true,
  branches: ["main", "release"],
  currentBranch: "main",
  dirtyFiles: 2,
  headCommit: "a".repeat(40),
};

function render(props: Partial<Parameters<typeof LaunchLine>[0]> = {}) {
  return renderToStaticMarkup(
    <LaunchLine
      folder={<button type="button">Orders</button>}
      workspaceId="ws"
      info={info}
      checkout={{ mode: "local" }}
      onMode={vi.fn()}
      onBranch={vi.fn()}
      {...props}
    />,
  );
}

describe("the line under the message box", () => {
  it("shows the folder, its branch and existing edits, and no launch details", () => {
    const line = render();
    expect(line).toContain("Orders");
    expect(line).toContain('aria-label="Where to work: main"');
    expect(line).toContain("2 existing edits");
    expect(line).not.toContain("Starting branch");
    expect(render({ info: { ...info, dirtyFiles: 0 } })).not.toContain("existing edit");
  });

  it("offers only the folder where there is no repository", () => {
    const line = render({ info: undefined, checkout: undefined });
    expect(line).toContain("Orders");
    expect(line).not.toContain("Where to work");
  });

  it("adds the starting branch for work outside the folder, and marks one that is gone", () => {
    expect(render({ checkout: { mode: "worktree" } })).toContain(
      'aria-label="Starting branch: from main"',
    );
    const missing = render({ checkout: { mode: "compare", branch: "gone" } });
    expect(missing).toContain('aria-label="Where to work: Compare approaches"');
    expect(missing).toContain('aria-label="Starting branch: from gone"');
    expect(missing).toContain('data-invalid="true"');
    expect(render({ checkout: { mode: "compare", branch: "release" } })).not.toContain(
      "data-invalid",
    );
  });

  it("names another computer beside the branch, and the computer alone without Git", () => {
    const computer = {
      value: "bot-desktop",
      choices: [
        { value: "host", label: "This computer" },
        { value: "bot-desktop", label: "Fresh Linux computer" },
      ],
      onSelect: vi.fn(),
    };
    expect(render({ computer })).toContain(
      'aria-label="Where to work: main · Fresh Linux computer"',
    );
    expect(render({ computer: { ...computer, value: "host" } })).toContain(
      'aria-label="Where to work: main"',
    );
    expect(render({ info: undefined, computer: { ...computer, value: "host" } })).toContain(
      'aria-label="Where to work: This computer"',
    );
  });
});

describe("launch choices", () => {
  it("gives one reason when new branches are not available", () => {
    const [local, branch, compare] = placeChoices({
      available: false,
      unavailable: "This folder has no commits yet",
    });
    expect(local.disabled).toBeUndefined();
    expect(branch).toMatchObject({ disabled: true, detail: "This folder has no commits yet" });
    expect(compare).toMatchObject({ disabled: true, detail: undefined });
  });

  it("closes only the comparison when another computer is chosen", () => {
    const [, branch, compare] = placeChoices({
      branch: "main",
      available: true,
      compareUnavailable: "Compare works on this computer only",
    });
    expect(branch.disabled).toBe(false);
    expect(compare).toMatchObject({
      disabled: true,
      detail: "Compare works on this computer only",
    });
  });

  it("lists the current branch once, first, and keeps a missing choice visible", () => {
    expect(branchChoices(info).map((choice) => choice.value)).toEqual(["", "release"]);
    expect(branchChoices(info, "release").map((choice) => choice.value)).toEqual(["", "release"]);
    expect(branchChoices(info, "gone")[1]).toMatchObject({ value: "gone", disabled: true });
    const long = "b".repeat(251);
    expect(branchChoices({ ...info, branches: [long] })[1]).toMatchObject({ disabled: true });
  });

  it("filters by name without minding case", () => {
    const choices = branchChoices({ ...info, branches: ["Release/one", "topic"] });
    expect(filterChoices(choices, " release ").map((choice) => choice.label)).toEqual([
      "Release/one",
    ]);
    expect(filterChoices(choices, "  ")).toHaveLength(choices.length);
  });
});

describe("launch menu position", () => {
  const view = { top: 40, width: 680, height: 560 };

  it("opens below the button while it fits, else on the side with more room", () => {
    const menu = { width: 240, height: 200 };
    expect(fitLaunchMenu({ top: 200, bottom: 228, left: 60 }, menu, view)).toMatchObject({
      left: 60,
      top: 234,
    });
    const up = fitLaunchMenu({ top: 460, bottom: 488, left: 60 }, menu, view);
    expect(up.top).toBeUndefined();
    expect(up.bottom).toBe(106);
  });

  it("stays inside the window and scrolls when it is taller than the space", () => {
    const fit = fitLaunchMenu(
      { top: 300, bottom: 328, left: 640 },
      { width: 240, height: 900 },
      view,
    );
    expect(fit.left).toBe(432);
    expect(fit.maxHeight).toBeLessThanOrEqual(300 - 40);
  });
});
