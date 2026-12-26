import type { AgentGlyphSpec } from "../utils/agent-glyphs";
import "./agent-glyph.css";

export type AgentGlyphState = "idle" | "working" | "done" | "failed";

interface AgentGlyphProps {
  glyph: AgentGlyphSpec;
  size?: number;
  state?: AgentGlyphState;
  className?: string;
  title?: string;
}

export function AgentGlyph({
  glyph,
  size = 18,
  state = "idle",
  className,
  title,
}: AgentGlyphProps) {
  return (
    <span
      className={`agent-glyph is-${state}${className ? ` ${className}` : ""}`}
      data-glyph={glyph.name}
      data-color={glyph.color}
      title={title}
    >
      <svg
        width={size}
        height={size}
        viewBox="-12 -12 24 24"
        fill="currentColor"
        role={title ? "img" : undefined}
        aria-label={title}
        aria-hidden={!title}
      >
        {Array.from({ length: glyph.copies }, (_, i) => (
          <path key={i} d={glyph.path} transform={`rotate(${(i * 360) / glyph.copies})`} />
        ))}
      </svg>
    </span>
  );
}
