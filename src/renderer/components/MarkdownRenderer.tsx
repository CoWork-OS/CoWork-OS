import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import { markdownTableComponents } from "./MarkdownTable";
import { parseSessionHref } from "../utils/session-links";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import remarkBreaks from "remark-breaks";
import { remarkGfm } from "../utils/remark-gfm";
import { rehypeTextDirection } from "../utils/rehype-text-direction";
import { remarkPathTargets } from "../utils/remark-path-targets";

type MarkdownRendererProps = {
  children: string;
  components?: Components;
  withBreaks?: boolean;
};

const gfmPlugins = [remarkGfm, remarkPathTargets, remarkOrdinalSentences];
const htmlPlugins = [rehypeTextDirection];
const gfmBreaksPlugins = [remarkGfm, remarkPathTargets, remarkBreaks, remarkOrdinalSentences];

/** A name with an extension, then only numbers. A web address with a port isn't one. */
const TOP_LEVEL_FILE_LINE =
  /^[\w.%+-]+\.(?!(?:com|net|org|io|dev|app|local|\d+):)[a-z0-9]{1,8}(?::\d+){1,2}$/i;

function transformMarkdownUrl(url: string, key: string): string {
  // Models sometimes prefix workspace downloads with sandbox:. Convert only
  // absolute local anchor paths so the existing file preview handler sees them.
  // Keep the default protocol filter for images and all other URLs.
  const sandboxUrl =
    key === "href" && /^sandbox:\/(?![/\\]|%2f|%5c)/i.test(url) ? url.slice(8) : url;
  // file:///Users/… is the same file as /Users/…; one on another computer (file://server) is not.
  const localUrl = /^file:\/\/\/(?![/\\]|%2f|%5c)/i.test(sandboxUrl)
    ? sandboxUrl.slice(7)
    : sandboxUrl;
  // "C:\Users" and "C:/Users" are files, but read as the scheme "c:" and would be emptied.
  const windowsPath = /^\/?([a-z]:(?:[\\/]|%5c).*)$/i.exec(localUrl)?.[1];
  if (windowsPath) return windowsPath.replace(/%5c/gi, "\\");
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
      rehypePlugins={htmlPlugins}
      components={components}
      urlTransform={transformMarkdownUrl}
    >
      {children}
    </ReactMarkdown>
  );
}
