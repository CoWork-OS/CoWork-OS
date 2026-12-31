import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  BookmarkMinus,
  Copy,
  ExternalLink,
  FileText,
  GitFork,
  Link2,
  PanelRight,
  Paperclip,
} from "lucide-react";
import { bindMenuKeyboard } from "../calm/useMenuKeyboard";
import type { TaskEvent } from "../../../shared/types";
import type { useTurnBookmarks } from "../../hooks/useTurnBookmarks";
import { messageForLink, type MessageMenuSource } from "./message-menu-source";
import "../file-action-menu.css";
import "./link-action-menu.css";

type LinkTarget = {
  anchor: HTMLAnchorElement;
  url: string;
  message: ReturnType<typeof messageForLink>;
  x: number;
  y: number;
};

export function LinkActionMenu({
  containerRef,
  onOpenInPane,
  bookmarks,
  onFork,
  onAttach,
  onError,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  bookmarks?: ReturnType<typeof useTurnBookmarks>;
  onFork?: (event: TaskEvent) => void;
  onAttach?: (message: MessageMenuSource) => void;
  onError: (message: string) => void;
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
      setTarget({
        anchor,
        url,
        message: messageForLink(anchor),
        x: event.clientX,
        y: event.clientY,
      });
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
    const scroll = (event: Event) => {
      if (!menu.contains(event.target as Node)) close();
    };
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      unbind();
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [target, close]);

  if (!target) return null;
  const { message } = target;
  const event = message?.event;
  const bookmarkId = message?.bookmarkId;
  const pinned = bookmarkId && bookmarks?.isBookmarked(bookmarkId);
  const canAttach = message?.assistant && onAttach;
  const canPin = bookmarkId && bookmarks;
  const run = async (action: (url: string) => unknown) => {
    close();
    try {
      await action(target.url);
    } catch {
      onError("Could not complete the selected action. Please try again.");
    }
  };
  return createPortal(
    <div
      className="file-action-menu link-action-menu"
      ref={menuRef}
      role="menu"
      aria-label="Link actions"
    >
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
        <Link2 size={14} aria-hidden="true" /> Copy link
      </button>
      {message && (
        <>
          <div className="file-action-menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => navigator.clipboard.writeText(message.text))}
          >
            <Copy size={14} aria-hidden="true" /> Copy message
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => navigator.clipboard.writeText(message.markdown))}
          >
            <FileText size={14} aria-hidden="true" /> Copy message as Markdown
          </button>
          {(canAttach || canPin) && <div className="file-action-menu-separator" role="separator" />}
          {canAttach && (
            <button type="button" role="menuitem" onClick={() => run(() => onAttach(message))}>
              <Paperclip size={14} aria-hidden="true" /> Attach message as context
            </button>
          )}
          {canPin && (
            <button
              type="button"
              role="menuitem"
              onClick={() => run(() => bookmarks.toggle(bookmarkId, message.text))}
            >
              {pinned ? (
                <BookmarkMinus size={14} aria-hidden="true" />
              ) : (
                <Bookmark size={14} aria-hidden="true" />
              )}
              {pinned ? "Unpin chapter" : "Pin as a chapter"}
            </button>
          )}
          {event?.id && onFork && (
            <>
              <div className="file-action-menu-separator" role="separator" />
              <button type="button" role="menuitem" onClick={() => run(() => onFork(event))}>
                <GitFork size={14} aria-hidden="true" />
                <span>
                  Fork from here<small>Starts a new session and keeps this one</small>
                </span>
              </button>
            </>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
