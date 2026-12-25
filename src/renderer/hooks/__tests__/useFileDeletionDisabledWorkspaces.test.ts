import { describe, expect, it } from "vitest";
import type { Workspace } from "../../../shared/types";
import {
  isFileDeletionDisabledForWorkspace,
  workspacesWithFileDeletionDisabled,
} from "../useFileDeletionDisabledWorkspaces";

const makeWorkspace = (id: string, deleteAllowed: boolean | undefined): Workspace => ({
  id,
  name: id,
  path: `/tmp/${id}`,
  createdAt: 1,
  permissions: {
    read: true,
    write: true,
    delete: deleteAllowed as boolean,
    network: true,
    shell: false,
  },
});

describe("workspacesWithFileDeletionDisabled", () => {
  it("returns only workspaces with an explicit stored delete: false", () => {
    const legacy = makeWorkspace("legacy", false);
    const enabled = makeWorkspace("enabled", true);
    const unset = makeWorkspace("unset", undefined);

    expect(workspacesWithFileDeletionDisabled([legacy, enabled, unset])).toEqual([legacy]);
    expect(workspacesWithFileDeletionDisabled([enabled, unset])).toEqual([]);
    expect(workspacesWithFileDeletionDisabled([])).toEqual([]);
  });
});

describe("isFileDeletionDisabledForWorkspace", () => {
  it("checks only the selected workspace", () => {
    const disabled = makeWorkspace("disabled", false);
    const enabled = makeWorkspace("enabled", true);
    const unset = makeWorkspace("unset", undefined);
    const all = [disabled, enabled, unset];

    expect(isFileDeletionDisabledForWorkspace(all, "disabled")).toBe(true);
    expect(isFileDeletionDisabledForWorkspace(all, "enabled")).toBe(false);
    expect(isFileDeletionDisabledForWorkspace(all, "unset")).toBe(false);
    expect(isFileDeletionDisabledForWorkspace(all, "missing")).toBe(false);
    expect(isFileDeletionDisabledForWorkspace(all, undefined)).toBe(false);
  });
});
