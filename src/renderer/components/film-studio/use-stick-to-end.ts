/**
 * Keeps a list that grows at its end, such as a conversation, scrolled to the newest entry, as
 * long as the person is there. Whoever reads further up is not moved.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Closer to the end than this counts as being there. */
const NEAR_PX = 48;

export interface StickToEnd {
  /** The end is out of view and something new arrived below. */
  hasNews: boolean;
  toEnd: () => void;
}

/**
 * `content` grows; `scroller` finds the element that scrolls it. `newest` names the last entry:
 * when it changes while the person reads further up, there is news.
 */
export function useStickToEnd(
  content: RefObject<HTMLElement | null>,
  scroller: (content: HTMLElement) => HTMLElement | null,
  newest: string | undefined,
): StickToEnd {
  const atEnd = useRef(true);
  const find = useRef(scroller);
  find.current = scroller;
  const [hasNews, setHasNews] = useState(false);

  const toEnd = useCallback(() => {
    const element = content.current && find.current(content.current);
    if (!element) return;
    atEnd.current = true;
    element.scrollTop = element.scrollHeight;
    setHasNews(false);
  }, [content]);

  useEffect(() => {
    const element = content.current;
    const scrolls = element && find.current(element);
    if (!element || !scrolls) return;
    const onScroll = () => {
      atEnd.current = scrolls.scrollHeight - scrolls.scrollTop - scrolls.clientHeight < NEAR_PX;
      if (atEnd.current) setHasNews(false);
    };
    // Opening a part of the newest entry is reading: its first new line stays in view, and the
    // list does not jump to the end of what just opened.
    let frame = 0;
    const onOpen = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest("[aria-expanded], summary")) return;
      atEnd.current = false;
      cancelAnimationFrame(frame);
      // Once the page is laid out anew: what was opened may still fit, or have been closed.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(onScroll);
      });
    };
    // Before the button's own handler changes the content.
    element.addEventListener("click", onOpen, { capture: true });
    scrolls.addEventListener("scroll", onScroll, { passive: true });
    // Text that wraps anew or a list that gets less room must not hide the newest entry either.
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (atEnd.current) scrolls.scrollTop = scrolls.scrollHeight;
          });
    observer?.observe(element);
    observer?.observe(scrolls);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("click", onOpen, { capture: true });
      scrolls.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [content]);

  const known = useRef(newest);
  useLayoutEffect(() => {
    const isNew = known.current !== newest;
    known.current = newest;
    if (atEnd.current) toEnd();
    else if (isNew) setHasNews(true);
  }, [newest, toEnd]);

  return { hasNews, toEnd };
}
