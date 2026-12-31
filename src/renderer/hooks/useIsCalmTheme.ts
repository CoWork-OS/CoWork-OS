import { useEffect, useState } from "react";

function readIsCalm(): boolean {
  return (
    typeof document !== "undefined" && document.documentElement.classList.contains("visual-calm")
  );
}

/** App applies the visual style as a class on <html>, including live preference changes. */
export function useIsCalmTheme(): boolean {
  const [isCalm, setIsCalm] = useState(readIsCalm);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => setIsCalm(readIsCalm()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    setIsCalm(readIsCalm());
    return () => observer.disconnect();
  }, []);
  return isCalm;
}
