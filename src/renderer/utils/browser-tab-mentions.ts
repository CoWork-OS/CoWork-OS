/**
 * @-mentioning a page open in the session's in-app browser: picking one writes a link to the page
 * and names the tab, so the agent works with that tab as it is (signed in, scrolled, filled in)
 * instead of loading the page again.
 */

export interface OpenBrowserTab {
  tabId: string;
  title: string;
  url: string;
  active?: boolean;
}

/** Open web pages whose title or address contains the query, the active tab first. */
export function browserTabMentionCandidates(
  tabs: readonly OpenBrowserTab[],
  query: string,
  limit = 6,
): OpenBrowserTab[] {
  const needle = query.trim().toLowerCase();
  return tabs
    .filter((tab) => /^https?:\/\//i.test(tab.url))
    .filter(
      (tab) =>
        !needle ||
        tab.title.toLowerCase().includes(needle) ||
        tab.url.toLowerCase().includes(needle),
    )
    .sort((a, b) => Number(b.active === true) - Number(a.active === true))
    .slice(0, limit);
}

/** The page's address without the scheme, for the menu's second line. */
export function browserTabAddress(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/**
 * What is written into the message: a link to the page and the tab it's open in. The title is
 * cleaned so it can't break out of the link text; an address with spaces or brackets is left as
 * plain text.
 */
export function browserTabMentionMarkdown(tab: OpenBrowserTab): string {
  const title =
    tab.title
      .replace(/\p{Cc}|\p{Cf}/gu, " ")
      .replace(/[[\]]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || browserTabAddress(tab.url).slice(0, 80);
  const tabId = tab.tabId.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64);
  const safeUrl = /^https?:\/\/[^\s()<>[\]]+$/i.test(tab.url);
  const link = safeUrl ? `[${title}](${tab.url})` : title;
  return tabId ? `${link} (open in the browser, tab ${tabId})` : link;
}
