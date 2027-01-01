/**
 * When preview_web_page is offered: when the task makes or changes a page that is a file in the
 * workspace, names such a file, or names the tool itself (the Build view's brief does). A
 * website someone only asks to read or open belongs to the browser, so an address alone is not
 * enough. Web games are recognised by game activation instead.
 */
export const WEB_PAGE_PREVIEW_TOOL = "preview_web_page";

const ADDRESS_PATTERN = /\b(?:https?:\/\/|www\.)\S+/gi;
const PAGE_FILE_PATTERN = /[\w)\]-]\.html?\b/i;
const MAKE_PATTERN =
  /\b(?:add|build|change|check|code|create|debug|design|develop|edit|fix|generate|implement|improve|make|modify|polish|redesign|test|turn|update|verify|write)\b/i;
const PAGE_PATTERN =
  /\b(?:html5?|web\s*(?:pages?|apps?|sites?|games?)|(?:landing|home|single)[\s-]*pages?)\b/i;

export function hasWebPagePreviewIntent(text: string): boolean {
  const words = String(text || "").replace(ADDRESS_PATTERN, " ");
  return (
    words.toLowerCase().includes(WEB_PAGE_PREVIEW_TOOL) ||
    PAGE_FILE_PATTERN.test(words) ||
    (MAKE_PATTERN.test(words) && PAGE_PATTERN.test(words))
  );
}

/**
 * Whether a preview opened and showed the page a browser check is about, so that the check need
 * not be repeated in the browser. A step that names a web address is about that address, which
 * the offline preview cannot open. Games have a stricter rule (previewRanGameKeyAction).
 */
export function previewShowedPage(toolName: string, result: unknown, step: string): boolean {
  if (toolName !== WEB_PAGE_PREVIEW_TOOL) return false;
  if (!result || (result as { success?: unknown }).success !== true) return false;
  return String(step || "").search(/\bhttps?:\/\/|\bwww\.|\blocalhost\b|\b127\.0\.0\.1\b/i) < 0;
}
