import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../shared/types";
import { showLanguage } from "../../i18n/language";
import {
  WorkspaceFileDeletionControl,
  WorkspaceFileDeletionSettings,
  saveWorkspaceFileDeletion,
} from "../WorkspaceFileDeletionSettings";

const workspace = (deleteAllowed: boolean): Workspace => ({
  id: "ws-old",
  name: "Old project",
  path: "/tmp/old-project",
  createdAt: 1,
  permissions: { read: true, write: true, delete: deleteAllowed, network: true, shell: false },
});

const render = (props: Partial<React.ComponentProps<typeof WorkspaceFileDeletionControl>> = {}) =>
  renderToStaticMarkup(
    React.createElement(WorkspaceFileDeletionControl, {
      workspaceName: "Old project",
      allowed: false,
      readOnly: false,
      saving: false,
      onChange: () => {},
      ...props,
    }),
  );

describe("WorkspaceFileDeletionControl", () => {
  afterEach(async () => {
    await showLanguage("en");
    vi.unstubAllGlobals();
  });

  it("shows the saved value and the protections that still apply", () => {
    const off = render({ allowed: false });
    expect(off).toContain('aria-label="Allow file deletion in Old project"');
    expect(off).not.toMatch(/checked=""/);
    expect(off).toContain("can&#x27;t delete files in this workspace");
    expect(off).toContain(".git and .cowork/policy stay protected");
    expect(off).toContain("approval policy");
    expect(off).not.toMatch(/disabled=""/);

    const on = render({ allowed: true });
    expect(on).toMatch(/checked=""/);
    expect(on).toContain("may delete, move, and replace files");
  });

  it("is read-only in the browser host", () => {
    const html = render({ readOnly: true });
    expect(html).toMatch(/disabled=""/);
    expect(html).toContain("Change file deletion in the desktop app");
  });

  it("disables the toggle while saving and shows the status", () => {
    const html = render({ saving: true, message: "File deletion allowed." });
    expect(html).toMatch(/disabled=""/);
    expect(html).toContain('role="status"');
    expect(html).toContain("File deletion allowed.");
  });

  it("translates every string in the test language while keeping interpolated values", async () => {
    vi.stubGlobal("window", { coworkBrowserHost: false });
    await showLanguage("en-XA");

    const off = render({ allowed: false, readOnly: true });
    expect(off).toContain('aria-label="[Állöw fílé délétíöñ íñ Old project');
    expect(off).toContain(".git áñd .cowork/policy");
    expect(off).not.toContain("Allow file deletion in");
    expect(off).not.toContain("can&#x27;t delete files");
    expect(off).not.toContain("stay protected either way");
    expect(off).not.toContain("Changes apply to running tasks right away.");
    expect(off).not.toContain("Change file deletion in the desktop app");

    const on = render({ allowed: true });
    expect(on).not.toContain("may delete, move, and replace files");

    const empty = renderToStaticMarkup(React.createElement(WorkspaceFileDeletionSettings));
    expect(empty).toContain("[Šéléçt á šávéd wörkšpáçé");
    expect(empty).not.toContain("Select a saved workspace");
  });
});

describe("saveWorkspaceFileDeletion", () => {
  it("sends only the delete permission and returns the saved workspace", async () => {
    const updateWorkspacePermissions = vi.fn(async () => workspace(true));
    await expect(
      saveWorkspaceFileDeletion({ updateWorkspacePermissions }, "ws-old", true),
    ).resolves.toEqual(workspace(true));
    expect(updateWorkspacePermissions).toHaveBeenCalledWith("ws-old", { delete: true });

    updateWorkspacePermissions.mockResolvedValueOnce(workspace(false));
    await saveWorkspaceFileDeletion({ updateWorkspacePermissions }, "ws-old", false);
    expect(updateWorkspacePermissions).toHaveBeenLastCalledWith("ws-old", { delete: false });
  });

  it("fails when the workspace is gone", async () => {
    const updateWorkspacePermissions = vi.fn(async () => undefined);
    await expect(
      saveWorkspaceFileDeletion({ updateWorkspacePermissions } as never, "ws-old", true),
    ).rejects.toThrow("This workspace is no longer available.");
  });
});
