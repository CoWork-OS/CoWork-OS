import { useLayoutEffect, useRef, type ReactNode } from "react";

interface AnimatedDisclosureProps {
  open: boolean;
  id: string;
  className?: string;
  labelledBy?: string;
  replay?: boolean;
  durationMs?: number;
  children: ReactNode;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Small Web Animations disclosure primitive. Layout is final at once in both directions; only
 * opening animates, with compositor-friendly opacity/transform/clip-path values. Closing drops
 * the content in the same commit: step groups fold by themselves as new work arrives, and
 * content that fades while it still takes its space leaves a gap that pushes the feed up and
 * then lets it drop.
 */
export function AnimatedDisclosure({
  open,
  id,
  className,
  labelledBy,
  replay = false,
  durationMs = 220,
  children,
}: AnimatedDisclosureProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const previousOpenRef = useRef(open);

  useLayoutEffect(() => {
    const element = elementRef.current;
    const opened = open && !previousOpenRef.current;
    previousOpenRef.current = open;
    if (!element || !opened) return;
    if (replay || prefersReducedMotion() || typeof element.animate !== "function") return;
    const animation = element.animate(
      [
        { opacity: 0, transform: "translateY(-2px)", clipPath: "inset(0 0 100% 0)" },
        { opacity: 1, transform: "translateY(0)", clipPath: "inset(0 0 0 0)" },
      ],
      { duration: durationMs, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
    return () => animation.cancel();
  }, [durationMs, open, replay]);

  if (!open) return null;
  return (
    <div ref={elementRef} id={id} className={className} role="region" aria-labelledby={labelledBy}>
      {children}
    </div>
  );
}
