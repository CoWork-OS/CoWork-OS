import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check } from "lucide-react";

/** Anchored menu that closes on outside click, Escape, or when a child calls `close`. */
export function Popover({
  trigger,
  children,
  align = "end",
  placement = "down",
  className,
  anchorClassName,
  lang,
}: {
  trigger: (state: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  placement?: "down" | "up";
  className?: string;
  anchorClassName?: string;
  /** Language of the translated chrome, applied to the anchor region. */
  lang?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const close = () => setOpen(false);
  return (
    <div
      ref={anchorRef}
      className={["ibx-pop-anchor", anchorClassName || ""].filter(Boolean).join(" ")}
      lang={lang}
    >
      {trigger({ open, toggle: () => setOpen((current) => !current) })}
      {open && (
        <div
          className={[
            "ibx-pop",
            `ibx-pop--${align}`,
            placement === "up" ? "ibx-pop--up" : "",
            className || "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  label,
  onSelect,
  checked,
  icon,
  meta,
  disabled,
  title,
}: {
  label: string;
  onSelect: () => void;
  checked?: boolean;
  icon?: ReactNode;
  meta?: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="ibx-menu-item"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked === undefined ? undefined : checked}
      onClick={onSelect}
      disabled={disabled}
      title={title}
    >
      {checked !== undefined && (
        <span className="ibx-menu-check">{checked ? <Check size={14} /> : null}</span>
      )}
      {icon}
      <span className="ibx-menu-item-label">{label}</span>
      {meta !== undefined && <span className="ibx-menu-item-meta">{meta}</span>}
    </button>
  );
}
