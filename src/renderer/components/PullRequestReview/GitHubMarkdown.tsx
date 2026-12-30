import { createContext, memo, useContext, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { visibleCode, webAddress } from "../../../shared/pull-request-review";

const InLink = createContext(false);

/** Opens in the browser, and says where it leads: the text of a link can claim anything. */
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const address = webAddress(href);
  if (!address) return <>{children}</>;
  return (
    <InLink.Provider value={true}>
      <a
        href={address}
        title={visibleCode(address)}
        onClick={(event) => {
          event.preventDefault();
          void window.electronAPI?.openExternal?.(address);
        }}
      >
        {children}
      </a>
    </InLink.Provider>
  );
}

/** A picture is only linked. Loading it would tell its owner who is reading. */
function Picture({ src, alt }: { src?: unknown; alt?: string }) {
  const label = `Picture: ${alt?.trim() || "no description"}`;
  const address = webAddress(src);
  return useContext(InLink) || !address ? (
    <span>{label}</span>
  ) : (
    <Link href={address}>{label}</Link>
  );
}

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ src, alt }) => <Picture src={src} alt={alt} />,
  code: ({ children }) => (
    <code dir="ltr">{typeof children === "string" ? visibleCode(children) : children}</code>
  ),
};
const plugins = [remarkGfm];

/**
 * Text that anyone can write on GitHub: no HTML, no pictures, nothing to run, and links only to
 * web addresses.
 */
export const GitHubMarkdown = memo(function GitHubMarkdown({ children }: { children: string }) {
  return (
    <div className="prr-text" dir="auto">
      <ReactMarkdown
        remarkPlugins={plugins}
        components={components}
        skipHtml
        urlTransform={(url) => webAddress(url) ?? ""}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});

/** A sentence from the app, with its commands as code. */
export function Sentence({ children }: { children: string }) {
  return children
    .split("`")
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}
