import { useEffect } from "react";

/** The dimmed page behind the sidebar drawer. A click on it or Escape closes the drawer. */
export function SidebarDrawerBackdrop({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    // A menu, a dialog or a field with text in it uses Escape for itself. By the time the event
    // has bubbled up, that menu is gone, so look on the way down.
    let taken = false;
    const onKeyDownCapture = (event: KeyboardEvent) => {
      const field = event.target instanceof HTMLInputElement && event.target.value !== "";
      taken = field || document.querySelector("[role=menu],[role=dialog]") !== null;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || taken) return;
      event.preventDefault();
      onClose();
      document.querySelector<HTMLElement>(".title-bar-sidebar-toggle")?.focus();
    };
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return <div className="sidebar-drawer-backdrop" aria-hidden="true" onClick={onClose} />;
}
