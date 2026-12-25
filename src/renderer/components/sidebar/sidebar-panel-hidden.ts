export const SIDEBAR_PANEL_HIDDEN_KEY = "cowork.sidebar.panel-hidden.v1";

/** Whether the person left the sidebar as the icon strip. */
export function readSidebarPanelHidden(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): boolean {
  try {
    return storage?.getItem(SIDEBAR_PANEL_HIDDEN_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeSidebarPanelHidden(
  hidden: boolean,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): void {
  try {
    storage?.setItem(SIDEBAR_PANEL_HIDDEN_KEY, String(hidden));
  } catch {
    // The choice still holds until the app closes.
  }
}
