import { useLayoutEffect, type RefObject } from "react";

/** Free pixels above a button, below the title bar, with a small gap at both ends. */
export function menuSpaceAbove(buttonTop: number, titleBarBottom: number): number {
  return Math.max(120, Math.floor(buttonTop - titleBarBottom - 12));
}

/**
 * Keeps a menu that opens above its button, from its left edge, inside the window: it gets the
 * space there is as `--menu-space-above` and `--menu-space-right`, and scrolls when its rows need
 * more.
 */
export function useMenuSpaceAbove(
  open: boolean,
  containerRef: RefObject<HTMLElement | null>,
  buttonRef: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const button = buttonRef.current;
      if (!button) return;
      const titleBar = document.querySelector(".title-bar");
      const { top, left } = button.getBoundingClientRect();
      const above = menuSpaceAbove(top, titleBar?.getBoundingClientRect().bottom ?? 0);
      const style = containerRef.current?.style;
      style?.setProperty("--menu-space-above", `${above}px`);
      style?.setProperty("--menu-space-right", `${Math.floor(window.innerWidth - left - 12)}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, containerRef, buttonRef]);
}
