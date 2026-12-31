import { Suspense, useRef, type ReactNode } from "react";

interface KeptPanelsProps {
  /** The tab on show; a tab without a panel here hides them all. */
  active: string;
  panels: Readonly<Record<string, () => ReactNode>>;
  fallback: ReactNode;
}

/** Panels that load when first opened and then stay, hidden, so that their edits survive. */
export function KeptPanels({ active, panels, fallback }: KeptPanelsProps) {
  const opened = useRef(new Set<string>());
  if (active in panels) opened.current.add(active);
  return Object.keys(panels)
    .filter((key) => opened.current.has(key))
    .map((key) => (
      <div key={key} hidden={key !== active}>
        <Suspense fallback={fallback}>{panels[key]()}</Suspense>
      </div>
    ));
}
