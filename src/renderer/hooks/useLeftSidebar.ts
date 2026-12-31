import { useCallback, useEffect, useState } from "react";
import {
  readSidebarPanelHidden,
  writeSidebarPanelHidden,
} from "../components/sidebar/sidebar-panel-hidden";

/** Below this the sidebar opens over the page: beside it, neither would have enough room. */
export const SIDEBAR_COLUMN_MIN_WINDOW_WIDTH = 900;

function useNarrowWindow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < SIDEBAR_COLUMN_MIN_WINDOW_WIDTH);
  useEffect(() => {
    const update = () => setNarrow(window.innerWidth < SIDEBAR_COLUMN_MIN_WINDOW_WIDTH);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return narrow;
}

/**
 * The left sidebar is a column, which the person can hide, or in a narrow window a drawer over the
 * page. The drawer never changes the saved choice, so a wider window shows the column as before.
 * `pageKey` names what the main view shows: when it changes, the drawer closes.
 */
export function useLeftSidebar(pageKey: string) {
  const narrow = useNarrowWindow();
  const [hidden, setHidden] = useState(readSidebarPanelHidden);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  useEffect(closeDrawer, [closeDrawer, narrow, pageKey]);

  const show = useCallback(() => {
    if (narrow) setDrawerOpen(true);
    else setHidden(false);
  }, [narrow]);
  const toggle = () => {
    if (narrow) {
      setDrawerOpen(!drawerOpen);
      return;
    }
    writeSidebarPanelHidden(!hidden);
    setHidden(!hidden);
  };

  return {
    /** No sidebar column in the layout. */
    collapsed: narrow || hidden,
    drawerOpen: narrow && drawerOpen,
    narrow,
    show,
    toggle,
    closeDrawer,
  };
}
