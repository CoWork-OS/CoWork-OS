import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** The one-line header every task panel section opens and closes with. */
export function RightPanelSectionHeader({
  title,
  terminalTitle,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  /** The title in the Terminal theme. */
  terminalTitle: string;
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
      <span className="cli-section-prompt">&gt;</span>
      <span className="cli-section-title">
        <span className="terminal-only">{terminalTitle}</span>
        <span className="modern-only">{title}</span>
      </span>
      <span className="cli-section-toggle">
        <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
        <span className="modern-only cli-section-chevron">
          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
        </span>
      </span>
      {children}
    </button>
  );
}
