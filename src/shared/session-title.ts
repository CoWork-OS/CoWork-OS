import { titleBeforeAttachedFiles } from "./attachment-summary";

/** Longest title made from a request. A title written by a model is shorter. */
export const SESSION_TITLE_MAX_LENGTH = 72;

/** Earlier versions cut a request after 50 characters, also inside a word. */
const EARLIER_CUT_LENGTH = 50;
/** No earlier version stored a cut title longer than this. */
const EARLIER_TITLE_MAX_LENGTH = 200;
/** A title needs only the start of a request, which can hold a whole pasted log. */
const REQUEST_START_LENGTH = 1000;
const ENDS_WITH_ELLIPSIS = /(?:\s*(?:\.{3}|…))+\s*$/;
/** A Markdown link, also one that a cut left without its end. */
const MARKDOWN_LINK = /\[([^[\]]+)\]\(https?:\/\/[^)\s]*(?:\)|$)/gi;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** One line, with the words of a link and not its address. */
export function plainTitle(text: string): string {
  return oneLine(text.replace(MARKDOWN_LINK, "$1"));
}

/** The request on one line, at most `max` characters, ending on a whole word. */
export function titleFromRequest(request: string, max = SESSION_TITLE_MAX_LENGTH): string {
  const text = plainTitle(request);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  // One long word, such as an address, or a language written without spaces.
  const words =
    space > max / 2 ? cut.slice(0, space) : cut.slice(0, -1).replace(/[\uD800-\uDBFF]$/, "");
  return `${words.replace(/[\s,.;:([{–—-]+$/, "") || words}…`;
}

export interface TitledSession {
  title?: string | null;
  sidebarPromptPreview?: string | null;
  userPrompt?: string | null;
  rawPrompt?: string | null;
  prompt?: string | null;
}

/** A session's title to show. One that an earlier version cut inside a word is made again. */
export function sessionTitle(session: TitledSession): string {
  const title = (session.title ?? "").trim();
  if (title.length < EARLIER_CUT_LENGTH || title.length > EARLIER_TITLE_MAX_LENGTH) return title;
  if (!ENDS_WITH_ELLIPSIS.test(title)) return title;
  // The cut was made in the request as typed, maybe in the middle of a link's address.
  const start = oneLine(title.replace(ENDS_WITH_ELLIPSIS, ""));
  if (!start) return title;
  for (const request of [
    session.sidebarPromptPreview,
    session.userPrompt,
    session.rawPrompt,
    session.prompt,
  ]) {
    const opening = (request ?? "").trimStart().slice(0, REQUEST_START_LENGTH);
    const text = oneLine(titleBeforeAttachedFiles(opening).replace(ENDS_WITH_ELLIPSIS, ""));
    if (text.length > start.length && text.startsWith(start)) return titleFromRequest(text);
  }
  return title;
}
