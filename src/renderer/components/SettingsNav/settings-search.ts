import type { SettingsAnchor } from "./reveal-setting";
import { SETTINGS_SEARCH_INDEX } from "./settings-search-index";
import { withOfferedTabs } from "./imessage-offer";
import { SETTINGS_PAGES, findSettingsPage, type SettingsTarget } from "./settings-pages";

/** Something the settings search can open: a page, a tab of a page, or one setting on it. */
export interface SettingsSearchItem {
  id: string;
  title: string;
  /** Where it is, such as "Security › Permissions". */
  path: string;
  terms: readonly string[];
  target: SettingsTarget;
  /** The setting to scroll to on the page. Pages and tabs have none. */
  anchor?: SettingsAnchor;
}

const SEPARATOR = " › ";

/** Pages first, then their tabs, then single settings. */
export function buildSettingsSearchItems(
  isMac: boolean,
  imessageOffered = isMac,
): SettingsSearchItem[] {
  const offered = SETTINGS_PAGES.map((page) => withOfferedTabs(page, imessageOffered));
  const pages = offered.map((page) => ({
    id: `page:${page.id}`,
    title: page.label,
    path: page.group,
    terms: page.tabs.length === 1 ? page.tabs[0].terms : [],
    target: page.tabs[0].target,
  }));
  const tabs = offered
    .filter((page) => page.tabs.length > 1)
    .flatMap((page) =>
      page.tabs.map((tab) => ({
        id: `tab:${page.id}:${tab.label}`,
        title: tab.label,
        path: page.label,
        terms: tab.terms,
        target: tab.target,
      })),
    );
  const settings = SETTINGS_SEARCH_INDEX.flatMap((entry) => {
    const place = findSettingsPage(entry.target);
    if (!place || (entry.macOnly && !isMac)) return [];
    const path =
      place.page.tabs.length > 1
        ? `${place.page.label}${SEPARATOR}${place.tab.label}`
        : place.page.label;
    return [
      {
        id: `setting:${path}:${entry.title}`,
        title: entry.title,
        path,
        terms: entry.keywords ?? [],
        target: entry.target,
        anchor: { text: entry.anchor ?? entry.title, innerTab: entry.innerTab },
      },
    ];
  });
  return [...pages, ...tabs, ...settings];
}

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Lower is better; null when some word of the query is nowhere in the item. */
function score(item: SettingsSearchItem, query: readonly string[]): number | null {
  const title = words(item.title);
  const starts = (haystack: readonly string[]) => (token: string) =>
    haystack.some((word) => word.startsWith(token));
  const inTitle = starts(title);
  if (query.every(inTitle)) {
    if (title.length === query.length && title.every((word, i) => word === query[i])) return 0;
    return title.join(" ").startsWith(query.join(" ")) ? 1 : 2;
  }
  const inTerms = starts(item.terms.flatMap(words));
  if (query.every((token) => inTitle(token) || inTerms(token))) return 3;
  const inPath = starts(words(item.path));
  if (query.every((token) => inTitle(token) || inTerms(token) || inPath(token))) return 4;
  // Part of a word, such as "hub" in "SkillHub". Too short a part would match everything.
  const text = [...title, ...item.terms.flatMap(words)].join(" ");
  return query.every((token) => token.length >= 3 && text.includes(token)) ? 5 : null;
}

export function searchSettings(
  items: readonly SettingsSearchItem[],
  query: string,
  limit = 40,
): SettingsSearchItem[] {
  const tokens = words(query);
  if (tokens.length === 0) return [];
  return items
    .flatMap((item, index) => {
      const rank = score(item, tokens);
      return rank === null ? [] : [{ item, index, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((match) => match.item);
}
