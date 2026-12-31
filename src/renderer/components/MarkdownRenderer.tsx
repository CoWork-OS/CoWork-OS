import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import { markdownTableComponents } from "./MarkdownTable";
import { parseSessionHref } from "../utils/session-links";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

type MarkdownRendererProps = {
  children: string;
  components?: Components;
  withBreaks?: boolean;
};

const gfmPlugins = [remarkGfm, remarkOrdinalSentences];
const gfmBreaksPlugins = [remarkGfm, remarkBreaks, remarkOrdinalSentences];

/** A name with an extension, then only numbers. A web address with a port isn't one. */
const TOP_LEVEL_FILE_LINE =
  /^[\w.%+-]+\.(?!(?:com|net|org|io|dev|app|local|\d+):)[a-z0-9]{1,8}(?::\d+){1,2}$/i;

function transformMarkdownUrl(url: string, key: string): string {
  // Models sometimes prefix workspace downloads with sandbox:. Convert only
  // absolute local anchor paths so the existing file preview handler sees them.
  // Keep the default protocol filter for images and all other URLs.
  const localUrl = key === "href" && /^sandbox:\/(?![/\\]|%2f|%5c)/i.test(url) ? url.slice(8) : url;
  // A link to a session in this app (an @-mention) is kept: the link component opens it here
  // and never navigates. Nothing else with this scheme passes.
  if (key === "href" && parseSessionHref(localUrl)) return localUrl;
  // "app.ts:42" is a line of a file, but reads as the scheme "app.ts:" and would be emptied.
  if (key === "href" && TOP_LEVEL_FILE_LINE.test(localUrl)) return `./${localUrl}`;
  return defaultUrlTransform(localUrl);
}

export function MarkdownRenderer({
  children,
  components = markdownTableComponents,
  withBreaks = false,
}: MarkdownRendererProps) {
  return (
    <ReactMarkdown
      remarkPlugins={withBreaks ? gfmBreaksPlugins : gfmPlugins}
      components={components}
      urlTransform={transformMarkdownUrl}
    >
      {children}
    </ReactMarkdown>
  );
}
