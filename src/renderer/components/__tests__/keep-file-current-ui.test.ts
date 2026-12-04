import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { KeptCurrentFile } from "../../../shared/keep-file-current";
import { KeepFileCurrentDialog } from "../KeepFileCurrent/KeepFileCurrentDialog";
import {
  KeepFileCurrentContext,
  type KeepFileCurrentContextValue,
} from "../KeepFileCurrent/keep-file-current-context";
import { TurnOutputsRow } from "../MainContent/TurnOutputsRow";

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (node: React.ReactNode) => node,
}));

vi.mock("../FileActionMenu", () => ({
  useFileActionMenu: () => ({ openFileActionMenu: () => {}, menu: null }),
}));

const kept: KeptCurrentFile = {
  routineId: "r1",
  path: "reports/weekly.md",
  enabled: true,
  sourceTaskId: "task1",
  settings: { every: "weekdays", time: "08:15", runIn: "new_session", notes: "Keep it short" },
};

// The dialog portals into document.body; the portal is rendered in place here.
vi.stubGlobal("document", { body: null });

const renderDialog = (keptFile: KeptCurrentFile | null) =>
  renderToStaticMarkup(
    React.createElement(KeepFileCurrentDialog, {
      relativePath: "reports/weekly.md",
      kept: keptFile,
      workspaceId: "ws1",
      sourceTask: { id: "task1", title: "Weekly report" },
      onClose: () => {},
      onChanged: () => {},
    }),
  );

describe("KeepFileCurrentDialog", () => {
  it("sets up a new schedule", () => {
    const html = renderDialog(null);
    expect(html).toContain("Keep weekly.md current");
    expect(html).toContain("with this session&#x27;s access settings");
    expect(html).toMatch(/<option value="daily" selected="">Every day<\/option>/);
    expect(html).toContain('value="09:00"');
    expect(html).toContain("In this session");
    expect(html).toContain(">Keep current</button>");
    expect(html).toContain(">Cancel</button>");
    expect(html).not.toContain("Stop updating");
  });

  it("shows and changes an existing schedule", () => {
    const html = renderDialog(kept);
    expect(html).toContain("Weekdays at 8:15, the agent updates this file. Not updated yet.");
    expect(html).toMatch(/<option value="weekdays" selected="">Weekdays<\/option>/);
    expect(html).toContain('value="08:15"');
    expect(html).toContain("Keep it short");
    expect(html).toContain(">Stop updating</button>");
    expect(html).toContain(">Update now</button>");
    expect(html).toContain(">Save</button>");
  });
});

describe("TurnOutputsRow kept-current mark", () => {
  const render = (value: KeepFileCurrentContextValue | null) =>
    renderToStaticMarkup(
      React.createElement(
        KeepFileCurrentContext.Provider,
        { value },
        React.createElement(TurnOutputsRow, {
          files: [
            { path: "/w/reports/weekly.md", action: "updated" },
            { path: "/w/notes.md", action: "created" },
          ],
          workspacePath: "/w",
          onOpenFile: () => {},
        }),
      ),
    );

  it("marks only the files a routine keeps current", () => {
    const html = render({
      canKeepCurrent: () => true,
      keptCurrent: (path) => (path.endsWith("weekly.md") ? kept : null),
      open: () => {},
    });
    expect(html.match(/turn-outputs-file-kept/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Kept current. Weekdays at 8:15"');
  });

  it("shows no mark for a stopped routine or outside a session", () => {
    expect(
      render({
        canKeepCurrent: () => true,
        keptCurrent: () => ({ ...kept, enabled: false }),
        open: () => {},
      }),
    ).not.toContain("turn-outputs-file-kept");
    expect(render(null)).not.toContain("turn-outputs-file-kept");
  });
});
