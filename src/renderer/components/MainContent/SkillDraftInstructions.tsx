import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";

type MarkdownNode = {
  type: string;
  value?: string;
  meta?: string | null;
  children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};

/** Markdown whose rendered form leaves something out: an address, a title or all of it. */
const SHOWN_AS_WRITTEN = new Set([
  "definition",
  "html",
  "image",
  "imageReference",
  "link",
  "linkReference",
]);
const BLOCK_PARENTS = new Set(["root", "blockquote", "listItem"]);

/**
 * Shows links, comments and link definitions as they are written. The person decides on this
 * text and an agent later follows it, so nothing in it may be hidden by the formatting.
 */
function remarkNothingHidden() {
  return (tree: MarkdownNode, file: { value: unknown }) => {
    const source = String(file.value);
    const written = (node: MarkdownNode) =>
      source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? source.length);
    const visit = (parent: MarkdownNode) => {
      parent.children = parent.children?.map((node) => {
        if (SHOWN_AS_WRITTEN.has(node.type)) {
          const text: MarkdownNode = { type: "text", value: written(node) };
          return BLOCK_PARENTS.has(parent.type) ? { type: "paragraph", children: [text] } : text;
        }
        if (node.type === "code" && node.meta) return { ...node, value: written(node) };
        visit(node);
        return node;
      });
    };
    visit(tree);
  };
}

const PLUGINS = [remarkNothingHidden];

function SectionHeading({ children }: { children?: ReactNode }) {
  return <h5 className="skill-draft-section">{children}</h5>;
}

const COMPONENTS: Components = {
  h1: SectionHeading,
  h2: SectionHeading,
  h3: SectionHeading,
  h4: SectionHeading,
  h5: SectionHeading,
  h6: SectionHeading,
};

/** A draft's instructions: about eight lines, and the rest behind "Show all". */
export function SkillDraftInstructions({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <>
      <div
        ref={ref}
        className={`skill-draft-instructions ${expanded ? "expanded" : ""} ${
          clipped && !expanded ? "clipped" : ""
        }`}
      >
        <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
          {text}
        </ReactMarkdown>
      </div>
      {(clipped || expanded) && (
        <button
          type="button"
          className="skill-draft-quiet skill-draft-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}
