import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** The one-line header every task panel section opens and closes with. */
export function RightPanelSectionHeader({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  /** A short count or status at the right end. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="cli-section-header"
      onClick={onToggle}
      aria-expanded={expanded}
    >
      <span className="cli-section-title">{title}</span>
      <span className="cli-section-toggle">
        <span className="cli-section-chevron">
          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
        </span>
      </span>
      {children}
    </button>
  );
}
