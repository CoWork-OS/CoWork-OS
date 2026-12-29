import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface PhoneMenuItem {
  id: string;
  label: string;
  /** A second, quieter line. */
  detail?: string;
  /** What choosing it does, at the end of the line, when that isn't clear from the label. */
  hint?: string;
  /** Whether it is the chosen one, in a menu to choose from. */
  chosen?: boolean;
  onSelect: () => void;
}

/** A button in the panel's header with a menu under it. */
export function PhoneMenu({
  label,
  className,
  children,
  items,
  align,
  onOpenChange,
}: {
  label: string;
  className: string;
  children: ReactNode;
  items: PhoneMenuItem[];
  align: "start" | "end";
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const changeRef = useRef(change);
  changeRef.current = change;

  useEffect(() => {
    if (!open) return;
    const entries = menu.current?.querySelectorAll<HTMLElement>("button");
    const chosen = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (chosen ?? entries?.[0])?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) changeRef.current(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const move = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      button.current?.focus();
      change(false);
      return;
    }
    const entries = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % entries.length,
      ArrowUp: (at - 1 + entries.length) % entries.length,
      Home: 0,
      End: entries.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    entries[next]?.focus();
  };

  return (
    <div className="phone-screen-menu-place" ref={container}>
      <button
        ref={button}
        type="button"
        className={className}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => change(!open)}
      >
        {children}
      </button>
      {open && (
        <div
          ref={menu}
          className="phone-screen-menu"
          data-align={align}
          role="menu"
          aria-label={label}
          onKeyDown={move}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role={item.chosen === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.chosen}
              onClick={() => {
                button.current?.focus();
                change(false);
                item.onSelect();
              }}
            >
              <span className="phone-screen-menu-text">
                <span>{item.label}</span>
                {item.detail && <small>{item.detail}</small>}
              </span>
              {item.hint && <span className="phone-screen-menu-hint">{item.hint}</span>}
              {item.chosen && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
