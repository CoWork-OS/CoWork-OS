import type { ReactNode } from "react";

/** A decorative icon, centered in its own box and hidden from screen readers. */
export function InlineIcon({ children }: { children: ReactNode }) {
  return (
    <span className="inline-icon" aria-hidden="true">
      {children}
    </span>
  );
}
