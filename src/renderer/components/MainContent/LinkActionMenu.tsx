import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink, PanelRight } from "lucide-react";
import { bindMenuKeyboard } from "../calm/useMenuKeyboard";
import "../file-action-menu.css";

type LinkTarget = { anchor: HTMLAnchorElement; url: string; x: number; y: number };

export function LinkActionMenu({
  containerRef,
  onOpenInPane,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  onOpenInPane?: (url: string) => void;
}) {
  const [target, setTarget] = useState<LinkTarget | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setTarget(null), []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const open = (event: MouseEvent) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      const url = anchor?.getAttribute("href");
      // Check the literal href so internal fragments and file actions stay local.
      if (!anchor || !url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return;
      event.preventDefault();
      event.stopPropagation();
      window.getSelection()?.removeAllRanges();
      setTarget({ anchor, url, x: event.clientX, y: event.clientY });
    };
    container.addEventListener("contextmenu", open);
    return () => container.removeEventListener("contextmenu", open);
  }, [containerRef]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!target || !menu) return;
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(target.x, window.innerWidth - rect.width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(target.y, window.innerHeight - rect.height - 8)) + "px";
    const unbind = bindMenuKeyboard(menu, target.anchor, close, true);
    const outside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) close();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      unbind();
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [target, close]);

  if (!target) return null;
  const run = async (action: (url: string) => unknown) => {
    close();
    try {
      await action(target.url);
    } catch (error) {
      console.error("Link action failed", error);
    }
  };
  return createPortal(
    <div className="file-action-menu" ref={menuRef} role="menu" aria-label="Link actions">
      <button
        type="button"
        role="menuitem"
        onClick={() => run((url) => window.electronAPI.openExternal(url))}
      >
        <ExternalLink size={14} aria-hidden="true" /> Open in external browser
      </button>
      {onOpenInPane && (
        <button type="button" role="menuitem" onClick={() => run(onOpenInPane)}>
          <PanelRight size={14} aria-hidden="true" /> Open in browser pane
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={() => run((url) => navigator.clipboard.writeText(url))}
      >
        <Copy size={14} aria-hidden="true" /> Copy link
      </button>
    </div>,
    document.body,
  );
}
