/** Studio messages are untrusted prose. No raw HTML, embedded resources or in-app navigation.
 * Only literal web addresses are clickable. Message previews and stored instructions stay separate.
 */
import { Children, memo, useMemo, type ReactNode } from "react";
import type { Components } from "react-markdown";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { MarkdownTable } from "../MarkdownTable";
import "./studio-markdown.css";

export interface StudioMarkdownProps {
  text: string;
  handles?: ReadonlySet<string>;
  /** Match the channel's roving tab stop. */
  tabIndex?: number;
  /** Document reviews show the destination without opening it. */
  inert?: boolean;
}

function heading({ children }: { children?: ReactNode }) {
  return <p className="fs-markdown-heading">{children}</p>;
}

function messageComponents({
  handles,
  tabIndex,
  inert,
}: Omit<StudioMarkdownProps, "text">): Components {
  // Process only the text children of prose. Mentions inside code and URLs stay literal.
  function mentions(children: ReactNode) {
    if (!handles?.size) return children;
    return Children.map(children, (child) => {
      if (typeof child !== "string" || !child.includes("@")) return child;
      return child
        .split(/(?<![\p{L}\p{N}_@/.])(@[a-z][a-z0-9-]*)/giu)
        .map((part, i) =>
          i % 2 && handles.has(part.slice(1).toLowerCase()) ? (
            <strong key={i}>{part}</strong>
          ) : (
            part
          ),
        );
    });
  }
  return {
    h1: heading,
    h2: heading,
    h3: heading,
    h4: heading,
    h5: heading,
    h6: heading,
    p: ({ children }) => <p>{mentions(children)}</p>,
    li: ({ children, className }) => <li className={className}>{mentions(children)}</li>,
    table: MarkdownTable,
    img: ({ alt }) => <span className="fs-quiet">[{alt || "Image"}]</span>,
    a: ({ children, href }) => {
      if (!href || href.startsWith("#") || href.startsWith("mailto:")) return <>{children}</>;
      const address =
        !inert && /^https?:\/\//i.test(href) && URL.canParse(href) ? (
          <a
            href={href}
            title="Open in your browser"
            rel="noreferrer"
            tabIndex={tabIndex}
            onClick={(event) => {
              event.preventDefault();
              void window.electronAPI.openExternal(href).catch(() => undefined);
            }}
            onAuxClick={(event) => event.preventDefault()}
          >
            {href}
          </a>
        ) : (
          <span>{href}</span>
        );
      return children === href ? (
        address
      ) : (
        <>
          {children} ({address})
        </>
      );
    },
  };
}

/** Shared formatting for the crew, channel, server responses and project review. */
export const StudioMarkdown = memo(function StudioMarkdown({
  text,
  handles,
  tabIndex,
  inert,
}: StudioMarkdownProps) {
  const components = useMemo(
    () => messageComponents({ handles, tabIndex, inert }),
    [handles, tabIndex, inert],
  );
  return (
    <div className="fs-markdown">
      <MarkdownRenderer components={components} withBreaks>
        {text}
      </MarkdownRenderer>
    </div>
  );
});
