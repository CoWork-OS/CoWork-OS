import type { TableHTMLAttributes } from "react";
import type { ExtraProps } from "react-markdown";

/** A markdown table in the frame that main-content.css draws; wide tables scroll inside it. */
export function MarkdownTable({
  node: _node,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & ExtraProps) {
  return (
    <div className="markdown-table-wrapper">
      <table {...props} />
    </div>
  );
}

/** For markdown that needs no other custom elements. */
export const markdownTableComponents = { table: MarkdownTable };
