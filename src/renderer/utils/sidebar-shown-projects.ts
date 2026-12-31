export const SIDEBAR_WORKSPACE_SETTINGS_KEY = "cowork.sidebar.workspace-settings.v1";

/** Sent when something outside the sidebar changed which projects it shows. */
export const SIDEBAR_PROJECTS_EVENT = "cowork:sidebar-projects";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Shows projects in the sidebar, beside the ones it shows already. */
export function showProjectsInSidebar(
  workspaceIds: readonly string[],
  store: Store = window.localStorage,
): void {
  try {
    const parsed: unknown = JSON.parse(store.getItem(SIDEBAR_WORKSPACE_SETTINGS_KEY) ?? "{}");
    const settings =
      parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    // Older settings have no list of shown projects; the sidebar then starts from the pinned ones.
    const shown = [settings.visibleWorkspaceIds, settings.pinnedWorkspaceIds].find(Array.isArray);
    store.setItem(
      SIDEBAR_WORKSPACE_SETTINGS_KEY,
      JSON.stringify({
        ...settings,
        visibleWorkspaceIds: [...new Set([...(shown ?? []), ...workspaceIds])],
      }),
    );
    globalThis.window?.dispatchEvent?.(new Event(SIDEBAR_PROJECTS_EVENT));
  } catch {
    // The projects exist either way; the sidebar's own menu can show them.
  }
}
