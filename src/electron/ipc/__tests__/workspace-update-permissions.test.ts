import { describe, expect, it, vi } from "vitest";
import { AgentDaemon } from "../../agent/daemon";
import { WorkspaceStore } from "../../database/repositories";
import { updateWorkspacePermissionsFromIpc } from "../handlers";

/** The two statements WorkspaceStore uses here: read a row by id, write its permissions. */
function fakeWorkspaceDb(permissions: string) {
  const row = {
    id: "ws-old",
    name: "Old project",
    path: "/tmp/old-project",
    created_at: 1,
    last_used_at: null,
    permissions,
  };
  const db = {
    prepare: (sql: string) => ({
      get: (id: string) => (sql.startsWith("SELECT") && id === row.id ? { ...row } : undefined),
      run: (value: string, id: string) => {
        if (!sql.startsWith("UPDATE workspaces SET permissions") || id !== row.id) return;
        row.permissions = value;
      },
    }),
  };
  return { row, db };
}

function setup(storedPermissions: Record<string, unknown>) {
  const { row, db } = fakeWorkspaceDb(JSON.stringify(storedPermissions));
  const store = new WorkspaceStore(db as never);
  const refreshActiveExecutorsForWorkspace = vi.fn();
  const daemon = {
    workspaceRepo: store,
    refreshActiveExecutorsForWorkspace,
    updateWorkspacePermissions(...args: Parameters<AgentDaemon["updateWorkspacePermissions"]>) {
      return AgentDaemon.prototype.updateWorkspacePermissions.apply(this as never, args);
    },
  };
  return { row, store, daemon, refreshActiveExecutorsForWorkspace };
}

describe("WORKSPACE_UPDATE_PERMISSIONS", () => {
  it("persists delete for a workspace that stored delete: false, and refreshes running tasks", async () => {
    const { row, store, daemon, refreshActiveExecutorsForWorkspace } = setup({
      read: true,
      write: true,
      delete: false,
      network: true,
      shell: false,
    });
    expect(store.findById("ws-old")?.permissions.delete).toBe(false);

    const updated = await updateWorkspacePermissionsFromIpc(store, daemon, "ws-old", {
      delete: true,
    });

    expect(updated?.permissions).toMatchObject({ read: true, write: true, delete: true });
    expect(JSON.parse(row.permissions)).toMatchObject({ delete: true, write: true, read: true });
    expect(store.findById("ws-old")?.permissions.delete).toBe(true);
    expect(refreshActiveExecutorsForWorkspace).toHaveBeenCalledWith("ws-old");

    await updateWorkspacePermissionsFromIpc(store, daemon, "ws-old", { delete: false });
    expect(store.findById("ws-old")?.permissions.delete).toBe(false);
  });

  it("rejects an unknown workspace and an invalid value without saving", async () => {
    const { row, store, daemon } = setup({ read: true, write: true, delete: false });
    const before = row.permissions;
    await expect(
      updateWorkspacePermissionsFromIpc(store, daemon, "missing", { delete: true }),
    ).rejects.toThrow("Workspace not found: missing");
    await expect(
      updateWorkspacePermissionsFromIpc(store, daemon, "ws-old", { delete: "yes" }),
    ).rejects.toThrow();
    expect(row.permissions).toBe(before);
  });
});
