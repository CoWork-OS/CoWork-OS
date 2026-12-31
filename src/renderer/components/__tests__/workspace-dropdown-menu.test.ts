import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Workspace } from "../../../shared/types";
import { filterWorkspaces, WorkspaceDropdownMenu } from "../MainContent/WorkspaceDropdownMenu";

const workspace = (id: string, name: string) =>
  ({ id, name, path: `/tmp/${name}`, createdAt: 0, permissions: {} }) as unknown as Workspace;

const render = (props: Partial<React.ComponentProps<typeof WorkspaceDropdownMenu>>) =>
  renderToStaticMarkup(
    React.createElement(WorkspaceDropdownMenu, {
      workspaces: [workspace("a", "cowork"), workspace("b", "LaTeX PDFs")],
      currentWorkspaceId: "a",
      onSelect: () => {},
      onSelectNewFolder: () => {},
      ...props,
    }),
  );

describe("WorkspaceDropdownMenu", () => {
  it("offers removal for every folder except the current one", () => {
    const html = render({ onRemove: async () => {} });
    expect(html).toContain('aria-label="Remove LaTeX PDFs from CoWork OS"');
    expect(html).not.toContain('aria-label="Remove cowork from CoWork OS"');
  });

  it("shows no remove buttons when removal is not offered", () => {
    expect(render({})).not.toContain("workspace-dropdown-remove");
  });

  it("lists the footer actions, scratch work only when allowed", () => {
    expect(render({})).not.toContain("Work without a folder");
    const html = render({ onUseTempWorkspace: () => {} });
    expect(html).toContain("Work in another folder…");
    expect(html).toContain("Work without a folder");
  });

  it("lists every folder, with a filter field once the list is long", () => {
    const many = Array.from({ length: 12 }, (_, i) => workspace(`w${i}`, `folder-${i}`));
    const html = render({ workspaces: many });
    for (let i = 0; i < 12; i++) expect(html).toContain(`>folder-${i}<`);
    expect(html).toContain('aria-label="Search folders"');
    expect(html).not.toContain("Recent folders");
    expect(render({})).toContain("Recent folders");
  });

  it("finds a folder by its path as the row shows it", () => {
    const api = { ...workspace("api", "api"), path: "/Users/sam/Projects/api" };
    const other = { ...workspace("b", "notes"), path: "/Users/sam/Documents/notes" };
    expect(filterWorkspaces([api, other], "~/projects")).toEqual([api]);
    expect(filterWorkspaces([api, other], "/Users/sam/doc")).toEqual([other]);
  });

  it("leaves room for the remove icon inside its button", () => {
    // Every button is padded (right-panel.css), which squeezed the icon to no width.
    const css = readFileSync(
      fileURLToPath(new URL("../MainContent/workspace-dropdown.css", import.meta.url)),
      "utf8",
    );
    expect(css).toMatch(/\.workspace-dropdown-remove \{[^}]*\bpadding: 0;/s);
  });
});
