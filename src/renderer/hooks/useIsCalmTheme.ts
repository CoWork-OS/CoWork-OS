import { useEffect, useState } from "react";

function readVisualStyle() {
  const root = typeof document === "undefined" ? undefined : document.documentElement;
  if (root?.classList.contains("visual-calm")) return "calm";
  if (root?.classList.contains("visual-terminal")) return "terminal";
  return "modern";
}

/** App applies the visual style as a class on <html>, including live preference changes. */
export function useVisualStyle() {
  const [style, setStyle] = useState(readVisualStyle);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => setStyle(readVisualStyle()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    setStyle(readVisualStyle());
    return () => observer.disconnect();
  }, []);
  return style;
}

export function useIsCalmTheme(): boolean {
  return useVisualStyle() === "calm";
}
