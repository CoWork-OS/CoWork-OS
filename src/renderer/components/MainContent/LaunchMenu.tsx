import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, Ref } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, type LucideIcon } from "lucide-react";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { bindMenuKeyboard } from "../calm/useMenuKeyboard";
import "./launch-menu.css";

/** Above this many choices the menu offers a filter field. */
const FILTER_THRESHOLD = 8;
const TRIGGER_GAP = 6;
const EDGE_GAP = 8;
/** Never squeeze the menu below this, even in a very short window. */
const MIN_MENU_HEIGHT = 140;

export interface LaunchChoice {
  value: string;
  label: string;
  /** One short line under the label: what the choice does, or why it is unavailable. */
  detail?: string;
  disabled?: boolean;
}

export interface LaunchChoiceGroup {
  /** Heading above the choices; needed only when the menu holds more than one group. */
  heading?: string;
  value: string;
  choices: LaunchChoice[];
  onSelect: (value: string) => void;
}

export interface LaunchMenuHandle {
  /** Opens the menu from the keyboard; closing it calls `onReturn` instead of focusing the button. */
  open: (onReturn?: () => void) => void;
}

interface LaunchMenuProps {
  /** What the button shows: the current choice. */
  label: string;
  /** What is being chosen, for screen readers ("Where to work"). */
  name: string;
  icon?: LucideIcon;
  title?: string;
  groups: LaunchChoiceGroup[];
  disabled?: boolean;
  /** Draws the button as something that needs attention. */
  invalid?: boolean;
  onOpen?: () => void;
  handle?: Ref<LaunchMenuHandle>;
  keyShortcuts?: string;
}

interface MenuFit {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function filterChoices(choices: LaunchChoice[], query: string): LaunchChoice[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return choices;
  return choices.filter((choice) => choice.label.toLowerCase().includes(needle));
}

/** Below the button when the menu fits there, else on the side with more room, inside the window. */
export function fitLaunchMenu(
  anchor: Pick<DOMRect, "top" | "bottom" | "left">,
  menu: { width: number; height: number },
  view: { top: number; width: number; height: number },
): MenuFit {
  const above = anchor.top - TRIGGER_GAP - view.top - EDGE_GAP;
  const below = view.height - EDGE_GAP - anchor.bottom - TRIGGER_GAP;
  const down = menu.height <= below || below >= above;
  const left = Math.max(EDGE_GAP, Math.min(anchor.left, view.width - EDGE_GAP - menu.width));
  return {
    left: Math.round(left),
    ...(down
      ? { top: Math.round(anchor.bottom + TRIGGER_GAP) }
      : { bottom: Math.round(view.height - anchor.top + TRIGGER_GAP) }),
    maxHeight: Math.max(MIN_MENU_HEIGHT, Math.floor(down ? below : above)),
  };
}

/**
 * One choice on the line under the message box: a quiet button that shows what is chosen and
 * opens a short menu. Rendered on <body>, so no scroll area or card can cut the menu off.
 */
export function LaunchMenu({
  label,
  name,
  icon: Icon,
  title,
  groups,
  disabled,
  invalid,
  onOpen,
  handle,
  keyShortcuts,
}: LaunchMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [fit, setFit] = useState<MenuFit>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const returnTo = useRef<(() => void) | undefined>(undefined);
  const count = groups.reduce((total, group) => total + group.choices.length, 0);
  const showFilter = count > FILTER_THRESHOLD;
  const shown = groups.map((group) => ({
    ...group,
    choices: showFilter ? filterChoices(group.choices, query) : group.choices,
  }));
  const firstMatch = query.trim()
    ? shown.flatMap((group) => group.choices).find((choice) => !choice.disabled)
    : undefined;

  const close = useCallback(() => setOpen(false), []);
  const show = (onReturn?: () => void) => {
    if (disabled) return;
    returnTo.current = onReturn;
    setQuery("");
    setFit(undefined);
    onOpen?.();
    setOpen(true);
  };
  useImperativeHandle(handle, () => ({ open: show }));

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  usePositionUpdates(
    open,
    () => {
      const button = buttonRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!button || !panel) return;
      const titleBar = document.querySelector(".title-bar")?.getBoundingClientRect().bottom ?? 0;
      const next = fitLaunchMenu(
        button,
        { width: panel.offsetWidth, height: panel.scrollHeight + 2 },
        { top: titleBar, width: window.innerWidth, height: window.innerHeight },
      );
      setFit((current) =>
        current &&
        current.left === next.left &&
        current.top === next.top &&
        current.bottom === next.bottom &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    },
    buttonRef,
    panelRef,
  );

  // Bind once the menu has its place: a hidden panel cannot take focus.
  const placed = open && fit !== undefined;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!placed || !panel) return;
    const unbind = bindMenuKeyboard(panel, buttonRef.current, close, true);
    filterRef.current?.focus({ preventScroll: true });
    panel.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      unbind();
    };
  }, [placed, close]);

  // After the menu is gone: focus moved while React removes it would be put back on the button.
  useLayoutEffect(() => {
    if (open) return;
    const restore = returnTo.current;
    returnTo.current = undefined;
    const active = document.activeElement;
    if (!active || active === document.body || active === buttonRef.current) restore?.();
  }, [open]);

  const choose = (group: LaunchChoiceGroup, choice: LaunchChoice) => {
    if (choice.disabled) return;
    // The item is about to go, and the focus would be lost with it.
    buttonRef.current?.focus({ preventScroll: true });
    close();
    if (choice.value !== group.value) group.onSelect(choice.value);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const filter = filterRef.current;
    if (!filter) return;
    if (document.activeElement === filter) {
      const group = shown.find((entry) => firstMatch && entry.choices.includes(firstMatch));
      if (event.key === "Enter" && group && firstMatch) {
        event.preventDefault();
        choose(group, firstMatch);
      }
    } else if (
      (event.key === "Backspace" || (event.key.length === 1 && event.key !== " ")) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      // The key itself then lands in the filter.
      filter.focus();
    }
  };

  const style: CSSProperties = fit
    ? { left: fit.left, top: fit.top, bottom: fit.bottom, maxHeight: fit.maxHeight }
    : { left: 0, top: 0, visibility: "hidden" };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="launch-menu-button"
        data-value={groups[0]?.value}
        data-invalid={invalid || undefined}
        disabled={disabled}
        title={title}
        aria-label={`${name}: ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-keyshortcuts={keyShortcuts}
        onClick={() => (open ? close() : show())}
      >
        {Icon && <Icon size={14} aria-hidden="true" />}
        <span className="launch-menu-label">{label}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div ref={panelRef} className="launch-menu" style={style} onKeyDown={onKeyDown}>
            {showFilter && (
              <div className="launch-menu-filter">
                <Search size={14} aria-hidden="true" />
                <input
                  ref={filterRef}
                  type="search"
                  value={query}
                  spellCheck={false}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Search ${count}`}
                  aria-label={`Search: ${name}`}
                />
              </div>
            )}
            <div className="launch-menu-list" role="menu" aria-label={name}>
              {shown.every((group) => group.choices.length === 0) && (
                <p className="launch-menu-empty">Nothing matches “{query.trim()}”</p>
              )}
              {shown.map((group, index) => (
                <div key={group.heading ?? index} role="group" aria-label={group.heading ?? name}>
                  {group.heading && group.choices.length > 0 && (
                    <div className="launch-menu-heading" aria-hidden="true">
                      {group.heading}
                    </div>
                  )}
                  {group.choices.map((choice) => {
                    const checked = choice.value === group.value;
                    return (
                      <button
                        key={choice.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={checked}
                        disabled={choice.disabled}
                        data-value={choice.value}
                        className={`launch-menu-item${choice === firstMatch ? " first-match" : ""}`}
                        onClick={() => choose(group, choice)}
                      >
                        <span className="launch-menu-copy">
                          <span className="launch-menu-title">{choice.label}</span>
                          {choice.detail && (
                            <span className="launch-menu-detail">{choice.detail}</span>
                          )}
                        </span>
                        {checked && <Check size={15} aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
