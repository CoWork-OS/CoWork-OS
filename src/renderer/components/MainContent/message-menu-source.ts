import type { TaskEvent } from "../../../shared/types";

// Keep the rendered version's Markdown and history identity together, without
// duplicating long messages in DOM attributes or looking them up by link URL.
export interface MessageMenuSource {
  markdown: string;
  event?: TaskEvent;
  bookmarkId?: string;
  assistant: boolean;
}

const sources = new WeakMap<HTMLElement, MessageMenuSource>();

export function messageMenuRef(source: MessageMenuSource) {
  return (element: HTMLElement | null) => {
    if (!element) return;
    sources.set(element, source);
    return () => {
      sources.delete(element);
    };
  };
}

export function messageForLink(anchor: HTMLAnchorElement) {
  for (let node: HTMLElement | null = anchor; node; node = node.parentElement) {
    const source = sources.get(node);
    if (!source) continue;
    const body = source.assistant ? node : node.querySelector<HTMLElement>(".user-bubble");
    return { ...source, text: body?.innerText.trim() || source.markdown };
  }
  return undefined;
}
