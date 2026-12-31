import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectorScreensToggle } from "../../McpServerTools/ConnectorScreensToggle";
import { ConnectorScreenCard } from "../ConnectorScreenCard";

const card = (superseded = false) =>
  renderToStaticMarkup(
    createElement(ConnectorScreenCard, {
      taskId: "task-1",
      screenId: "screen-1",
      serverName: "Tickets",
      title: "Show the ticket board",
      superseded,
    }),
  );

afterEach(() => vi.unstubAllGlobals());

describe("ConnectorScreenCard", () => {
  it("says where the screen is when this window can't draw it", () => {
    vi.stubGlobal("window", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: { desktopMethods: {} },
      electronAPI: {},
    });
    expect(card()).toContain("Tickets shows an interactive screen here in the desktop app");
    expect(card()).not.toContain("<iframe");
  });

  it("is one line for a screen that a later one replaced", () => {
    vi.stubGlobal("window", { electronAPI: { loadConnectorScreen: vi.fn() } });
    const line = card(true);
    expect(line).toContain("Show the ticket board · Tickets");
    expect(line).toContain("Show</span>");
    expect(line).not.toContain("Reload");
  });
});

describe("ConnectorScreensToggle", () => {
  const toggle = (on: boolean, tools: Array<{ _meta?: unknown }>) =>
    renderToStaticMarkup(
      createElement(ConnectorScreensToggle, {
        serverName: "Tickets",
        tools,
        on,
        busy: false,
        onChange: () => undefined,
      }),
    );
  const withScreen = [{ _meta: { ui: { resourceUri: "ui://tickets/board.html" } } }];

  it("is there only for a connector with screens, and to turn them on again", () => {
    expect(toggle(true, [{}])).toBe("");
    expect(toggle(true, withScreen)).toContain("checked");
    const off = toggle(false, [{}]);
    expect(off).toContain("Show interactive screens from Tickets");
    expect(off).not.toContain("checked");
  });
});
