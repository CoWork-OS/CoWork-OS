import type { CSSProperties } from "react";

/** A small drawing of the app window: rail, sidebar, and a conversation with its message box. */
export function LookWindow({ look, style }: { look: string; style?: CSSProperties }) {
  return (
    <span className={`look-window ${look}`} style={style}>
      <span className="look-sidebar">
        <i />
        <i />
        <i />
      </span>
      <span className="look-main">
        <i />
        <i />
        <span className="look-composer" />
      </span>
    </span>
  );
}
