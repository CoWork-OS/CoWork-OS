/**
 * The building blocks of the Studio's pages. Styles are in film-studio.css; use the tokens and
 * shared classes listed at its top before writing a new rule.
 *
 *   Button, IconButton        actions; `pending` keeps the focus and the width
 *   Segmented                 one of a few choices (radio group, arrow keys)
 *   Tabs, TabPanel            pages inside a page (roving focus)
 *   Menu                      button with a menu; in the top layer, so nothing clips it
 *   Chip, StatusDot           a state in one or two words; a dot never stands alone
 *   Meter, ProgressBar        a reading now; finished frames with their place in the shot
 *   Field, Checkbox, Switch   form parts; give inputs the class `fs-input`
 *   EditableText              text that is edited where it stands
 *   Dialog, Sheet             modal in the middle, modal at the right edge
 *   Section, EmptyState, InlineError, LoadingNote
 *   AgentName, RuntimeIcon, RelativeTime, CopyButton
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, Copy, LoaderCircle, X } from "lucide-react";
import {
  CONNECTED_AGENT_PROGRAM_LABELS,
  type ConnectedAgentKind,
} from "../../../shared/connected-agents";
import type { StudioCloudId, StudioSeat } from "../../../shared/studio";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { useStudioNow } from "../../state/film-studio-store";
import { getFloatingPosition } from "../../utils/floating-position";
import { pluralize } from "../../utils/plural";
import { AgentIcon } from "../AgentIcon";
import { ConfirmDialog } from "../ConfirmDialog";
import { ModalDialog } from "../ModalDialog";
import { useDismissable } from "../calm/useDismissable";
import { useMenuKeyboard } from "../calm/useMenuKeyboard";
import { BrandLogo, LLMProviderIcon } from "../llm-provider-icons";
import { coverageRuns } from "./film-model";
import { formatAgo, formatNumber, formatOf, type StudioTone } from "./format";
import { unsavedTexts, UnsavedTexts, useUnsavedText, type SaveText } from "./unsaved-text";

type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;

const classes = (...names: Array<string | false | null | undefined>) =>
  names.filter(Boolean).join(" ");

// ---- Buttons ---------------------------------------------------------------------------------

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary: the one main action of a view. quiet: with a border. plain: text only. */
  variant?: "primary" | "quiet" | "danger" | "plain";
  size?: "md" | "sm";
  icon?: Icon;
  /** The request is on its way: clicks do nothing, the focus stays. */
  pending?: boolean;
}

export function Button({
  variant = "quiet",
  size = "md",
  icon: ButtonIcon,
  pending = false,
  className,
  children,
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={classes("fs-button", variant, size, className)}
      // A disabled button would drop the focus, so a pending one only stops reacting.
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={(event) => {
        if (pending) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {pending ? (
        <LoaderCircle className="fs-spin" size={14} aria-hidden="true" />
      ) : (
        ButtonIcon && <ButtonIcon size={14} aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, "children" | "variant"> {
  /** Read aloud and shown as the tooltip. */
  label: string;
  icon: Icon;
  /** There is nothing to do now, such as at the last frame. Unlike `disabled` it keeps the focus. */
  inactive?: boolean;
}

export function IconButton({
  label,
  icon: ButtonIcon,
  size = "md",
  pending = false,
  inactive = false,
  className,
  onClick,
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      {...props}
      aria-label={label}
      className={classes("fs-icon-button", size, className)}
      aria-disabled={pending || inactive || undefined}
      aria-busy={pending || undefined}
      onClick={(event) => {
        if (pending || inactive) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {pending ? (
        <LoaderCircle className="fs-spin" size={16} aria-hidden="true" />
      ) : (
        <ButtonIcon size={16} aria-hidden="true" />
      )}
    </button>
  );
}

/** Copies `text` and says so for two seconds. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <>
      <IconButton
        size="sm"
        icon={copied ? Check : Copy}
        label={label}
        onClick={() => {
          void navigator.clipboard
            .writeText(text)
            .then(() => setCopied(true))
            .catch(() => undefined);
        }}
      />
      <span className="fs-visually-hidden" role="status">
        {copied ? "Copied" : ""}
      </span>
    </>
  );
}

// ---- Choices ---------------------------------------------------------------------------------

/** Moves the focus and the choice with the arrow keys, Home and End. For your own radio groups. */
export function moveRoving(event: KeyboardEvent<HTMLElement>, selector: string): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (index + (step ?? 0) + items.length) % items.length;
  items[next]?.focus();
  items[next]?.click();
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  icon?: Icon;
  /** A count beside the label; 0 is not shown. */
  count?: number;
  /** The count waits for the person. */
  attention?: boolean;
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  /** Read aloud as the name of the group. */
  label: string;
  value: T;
  options: ReadonlyArray<Choice<T>>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="fs-segmented"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => moveRoving(event, '[role="radio"]')}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.icon && <option.icon size={14} aria-hidden="true" />}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({
  label,
  idBase,
  value,
  tabs,
  onChange,
}: {
  label: string;
  /** Shared with the TabPanel, which it connects to. */
  idBase: string;
  value: T;
  tabs: ReadonlyArray<Choice<T>>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="fs-tabs"
      role="tablist"
      aria-label={label}
      onKeyDown={(event) => moveRoving(event, '[role="tab"]')}
    >
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          id={`${idBase}-tab-${tab.value}`}
          aria-controls={tab.value === value ? `${idBase}-panel-${tab.value}` : undefined}
          aria-selected={tab.value === value}
          tabIndex={tab.value === value ? 0 : -1}
          className="fs-tab"
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
          {tab.count ? (
            <span className="fs-tab-count fs-num" data-attention={tab.attention || undefined}>
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({
  idBase,
  value,
  className,
  children,
}: {
  idBase: string;
  value: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idBase}-panel-${value}`}
      aria-labelledby={`${idBase}-tab-${value}`}
      className={classes("fs-tabpanel", className)}
    >
      {children}
    </div>
  );
}

// ---- Menu ------------------------------------------------------------------------------------

export interface MenuItem {
  id: string;
  label: string;
  icon?: Icon;
  /** A second line that says what happens. */
  hint?: string;
  /** Makes it a choice; the checked one gets a check mark. */
  checked?: boolean;
  tone?: StudioTone;
  danger?: boolean;
  disabled?: boolean;
  /** A line above this item. */
  separated?: boolean;
  onSelect: () => void;
}

export interface MenuProps {
  /** Name of the button and of the menu. */
  label: string;
  items: readonly MenuItem[];
  /** What the button shows. */
  children: ReactNode;
  /** Class of the button: `fs-icon-button`, `fs-button quiet md`, `fs-pill`… */
  triggerClassName?: string;
  /** The side of the button the menu lines up with. */
  align?: "start" | "end";
  disabled?: boolean;
  /** -1 in a list with one tab stop. */
  tabIndex?: number;
  /** Tooltip; the label when left out. */
  title?: string;
}

const MENU_WIDTH = 240;

export function Menu({
  label,
  items,
  children,
  triggerClassName = "fs-icon-button md",
  align = "end",
  disabled = false,
  tabIndex,
  title = label,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  // Before useMenuKeyboard, which can focus the first item only once the menu is shown.
  useLayoutEffect(() => {
    if (open && !menuRef.current?.matches(":popover-open")) menuRef.current?.showPopover?.();
  }, [open]);
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.max(MENU_WIDTH, menu.offsetWidth);
    const position = getFloatingPosition(
      {
        top: rect.top,
        bottom: rect.bottom,
        right: align === "end" ? rect.right : rect.left + width,
      },
      { width, height: menu.scrollHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    menu.style.top = `${position.top}px`;
    menu.style.left = `${position.left}px`;
    menu.style.maxHeight = `${position.maxHeight}px`;
  }, [align]);
  usePositionUpdates(open, place, triggerRef, menuRef);
  useDismissable(containerRef, open, close);
  useMenuKeyboard(containerRef, open, close);

  return (
    <span className="fs-menu-anchor" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={open ? undefined : title}
        tabIndex={tabIndex}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {children}
      </button>
      {open && (
        <div ref={menuRef} popover="manual" className="fs-menu" role="menu" aria-label={label}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role={item.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.checked}
              disabled={item.disabled}
              className={classes(
                "fs-menu-item",
                item.danger && "danger",
                item.separated && "separated",
              )}
              onClick={() => {
                // A dialog opened here gives the focus back to what had it, and this item is
                // gone by then.
                triggerRef.current?.focus({ preventScroll: true });
                close();
                item.onSelect();
              }}
            >
              {item.icon ? (
                <item.icon size={14} aria-hidden="true" />
              ) : (
                item.tone && <StatusDot tone={item.tone} />
              )}
              <span className="fs-menu-text">
                {item.label}
                {item.hint && <small>{item.hint}</small>}
              </span>
              {item.checked && <Check size={14} className="fs-menu-check" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

// ---- States and readings ---------------------------------------------------------------------

/** Decoration beside a word that says the same; `working` breathes slowly. */
export function StatusDot({ tone }: { tone: StudioTone }) {
  return <span className="fs-dot" data-tone={tone} aria-hidden="true" />;
}

export function Chip({
  tone = "neutral",
  dot = false,
  icon: ChipIcon,
  title,
  onClick,
  children,
}: {
  tone?: StudioTone;
  dot?: boolean;
  icon?: Icon;
  title?: string;
  /** Makes it a button. */
  onClick?: () => void;
  children: ReactNode;
}) {
  const content = (
    <>
      {dot && <StatusDot tone={tone} />}
      {ChipIcon && <ChipIcon size={12} aria-hidden="true" />}
      {children}
    </>
  );
  return onClick ? (
    <button type="button" className="fs-chip" data-tone={tone} title={title} onClick={onClick}>
      {content}
    </button>
  ) : (
    <span className="fs-chip" data-tone={tone} title={title}>
      {content}
    </span>
  );
}

/** A reading between 0 and 1, such as a card's load. Null is drawn empty and read as unknown. */
export function Meter({
  label,
  value,
  text,
  tone = "accent",
}: {
  label: string;
  value: number | null;
  /** The reading in words: "87%", "31 of 48 GB". */
  text: string;
  tone?: StudioTone;
}) {
  const share = value === null ? 0 : Math.min(1, Math.max(0, value));
  return (
    <span
      className="fs-meter"
      data-tone={tone}
      data-unknown={value === null || undefined}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      aria-valuetext={value === null ? "Unknown" : text}
    >
      <span style={{ transform: `scaleX(${share})` }} />
    </span>
  );
}

/**
 * Finished frames. With `coverage` (60 steps) it shows where in the shot they are, so gaps are
 * visible; without it, a plain bar. `done` null is drawn empty and read as not counted.
 */
export function ProgressBar({
  label,
  done,
  total,
  unit = "frame",
  coverage,
  tone = "accent",
}: {
  label: string;
  done: number | null;
  total: number;
  unit?: "frame" | "work item";
  coverage?: readonly number[];
  tone?: StudioTone;
}) {
  const units = pluralize(total, unit);
  const steps = coverage?.length || 1;
  const share = total > 0 ? Math.min(1, Math.max(0, (done ?? 0) / total)) : 0;
  const runs = coverage?.length ? coverageRuns(coverage) : [{ start: 0, length: share, share: 1 }];
  return (
    <span
      className="fs-progress"
      data-tone={tone}
      data-unknown={done === null || undefined}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(total, 1)}
      aria-valuenow={done === null ? undefined : Math.min(done, Math.max(total, 1))}
      aria-valuetext={
        done === null
          ? `Not counted yet, ${formatNumber(total)} ${units} in all`
          : `${formatOf(done, total)} ${units}`
      }
    >
      <svg viewBox={`0 0 ${steps} 1`} preserveAspectRatio="none" aria-hidden="true">
        {runs.map((run) => (
          <rect
            key={run.start}
            x={run.start}
            y={0}
            width={run.length}
            height={1}
            opacity={run.share}
          />
        ))}
      </svg>
    </span>
  );
}

// ---- Forms -----------------------------------------------------------------------------------

export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

export function Field({
  label,
  hint,
  error,
  optional = false,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  /** Replaces the hint. */
  error?: string | null;
  optional?: boolean;
  className?: string;
  /** Spread the props into the input, so that label and hint belong to it. */
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const note = error || hint;
  return (
    <div className={classes("fs-field", className)}>
      <label htmlFor={id}>
        {label}
        {optional && <span className="fs-field-optional">Optional</span>}
      </label>
      {children({
        id,
        "aria-describedby": note ? `${id}-note` : undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {note && (
        <p
          id={`${id}-note`}
          className="fs-field-note"
          data-error={error ? true : undefined}
          role={error ? "alert" : undefined}
        >
          {note}
        </p>
      )}
    </div>
  );
}

export function Checkbox({
  checked,
  disabled = false,
  onChange,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="fs-checkbox">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

export function Switch({
  checked,
  pending = false,
  onChange,
  title,
  children,
}: {
  checked: boolean;
  pending?: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
  /** The label beside it, which names what is on. */
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="fs-switch"
      aria-checked={checked}
      aria-busy={pending || undefined}
      title={title}
      onClick={() => {
        if (!pending) onChange(!checked);
      }}
    >
      <span className="fs-switch-track" aria-hidden="true" />
      {children}
    </button>
  );
}

/**
 * Text that is edited where it stands. Leaving the field or Cmd/Ctrl+Enter saves, Escape puts
 * the old text back. A newer text from elsewhere never replaces what is being typed, and a text
 * that could not be saved stays in the field; with `keepAs` also after the field was closed.
 */
export function EditableText({
  label,
  value,
  placeholder,
  maxLength,
  error,
  keepAs,
  onSave,
}: {
  label: string;
  value: string;
  placeholder: string;
  maxLength: number;
  error?: string | null;
  /** Name of the field in the whole window, such as `shot-notes:<id>`. */
  keepAs?: string;
  /** Answers whether it was saved. */
  onSave: SaveText;
}) {
  const [own] = useState(() => new UnsavedTexts());
  const texts = keepAs ? unsavedTexts : own;
  const key = keepAs ?? "";
  const unsaved = useUnsavedText(texts, key);
  // The saved text stands until `value` changes, which can take as long as reading the film.
  const [saved, setSaved] = useState({ before: value, text: value });
  const id = useId();
  // An error without a text to try again with, because it was given up, is over.
  const failed = unsaved?.failed;

  const current = saved.before === value ? saved.text : value;
  const save = () =>
    void texts.leave(key, current, async (text) => {
      const done = await onSave(text);
      if (done) setSaved({ before: value, text });
      return done;
    });
  const leave = useRef(save);
  leave.current = save;
  // A field that is closed with the cursor in it, such as by a shortcut, was left as well.
  useEffect(() => () => leave.current(), []);
  useEffect(() => setSaved({ before: value, text: value }), [value]);

  return (
    <div className="fs-editable">
      <textarea
        className="fs-input"
        aria-label={label}
        aria-describedby={failed ? id : undefined}
        aria-busy={unsaved?.saving || undefined}
        rows={1}
        value={unsaved?.text ?? current}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(event) => texts.type(key, event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && unsaved) {
            event.preventDefault();
            event.stopPropagation();
            texts.type(key, null);
            event.currentTarget.blur();
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {failed && (
        <p id={id} className="fs-field-note" data-error="true" role="alert">
          Not saved. {error}{" "}
          <Button size="sm" variant="plain" onClick={save}>
            Try again
          </Button>
        </p>
      )}
    </div>
  );
}

// ---- Dialogs ---------------------------------------------------------------------------------

/** Overlays leave the page, whose container would hold fixed elements, but keep its tokens. */
function Layer({ kind, children }: { kind: "dialog" | "sheet"; children: ReactNode }) {
  return createPortal(
    <div className="calm-view film-studio fs-layer" data-kind={kind} role="presentation">
      {children}
    </div>,
    document.body,
  );
}

interface ModalProps {
  title: string;
  /** One line under the title. */
  description?: ReactNode;
  onClose: () => void;
  /** Buttons beside the cross, for a sheet whose footer is taken. */
  actions?: ReactNode;
  /** Buttons at the lower right, the main one last. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Escape and the cross close it, and ask first while it is `dirty`. A click beside it does
 * nothing, because most dialogs here hold something typed. Focus stays inside and returns to the
 * button that opened it. For a plain yes or no use ConfirmDialog.
 */
export function Dialog({
  title,
  description,
  onClose,
  footer,
  notice,
  children,
  size = "md",
  dirty = false,
  busy,
  onSubmit,
}: Omit<ModalProps, "footer"> & {
  /** A footer Close button can request the same discard check as Escape. */
  footer?: ReactNode | ((requestClose: () => void) => ReactNode);
  /** Disable the form fields while saving, without preventing dismissal. */
  busy?: boolean;
  /** Between content and footer, always in view: a refusal, a changed price, what is going on. */
  notice?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** It holds something typed that closing would lose. */
  dirty?: boolean;
  /** Makes the content a form, so that Enter in a field sends it. */
  onSubmit?: () => void;
}) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const close = () => (dirty ? setAsking(true) : onClose());
  const body = (
    <>
      {busy === undefined ? (
        <div className="fs-modal-body">{children}</div>
      ) : (
        <fieldset
          className="fs-modal-body"
          disabled={busy}
          style={{ border: 0, margin: 0, minWidth: 0 }}
        >
          {children}
        </fieldset>
      )}
      {notice && <div className="fs-modal-notice">{notice}</div>}
      {footer && (
        <footer className="fs-modal-footer">
          {typeof footer === "function" ? footer(close) : footer}
        </footer>
      )}
    </>
  );
  return (
    <Layer kind="dialog">
      <ModalDialog
        className="fs-dialog"
        data-size={size}
        onClose={close}
        onKeyDown={ignoreComposing}
        aria-labelledby={id}
      >
        <ModalHeader id={id} title={title} description={description} onClose={close} />
        {onSubmit ? (
          <form
            className="fs-modal-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) onSubmit();
            }}
          >
            {body}
          </form>
        ) : (
          body
        )}
      </ModalDialog>
      {asking && (
        <ConfirmDialog
          title="Discard what you wrote?"
          message="It is not saved yet."
          confirmLabel="Discard"
          cancelLabel="Keep writing"
          danger
          onConfirm={onClose}
          onCancel={() => setAsking(false)}
        />
      )}
    </Layer>
  );
}

/** Escape that ends the composition of a character belongs to the keyboard, not to the dialog. */
function ignoreComposing(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === "Escape" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
    event.stopPropagation();
  }
}

/** A tall panel at the right edge for something long, such as a conversation. */
export function Sheet({ title, description, onClose, actions, footer, children }: ModalProps) {
  const id = useId();
  return (
    <Layer kind="sheet">
      <ModalDialog
        className="fs-sheet"
        onClose={onClose}
        onKeyDown={ignoreComposing}
        aria-labelledby={id}
      >
        <ModalHeader
          id={id}
          title={title}
          description={description}
          actions={actions}
          onClose={onClose}
        />
        <div className="fs-modal-body">{children}</div>
        {footer && <footer className="fs-modal-footer">{footer}</footer>}
      </ModalDialog>
    </Layer>
  );
}

function ModalHeader({
  id,
  title,
  description,
  actions,
  onClose,
}: Pick<ModalProps, "title" | "description" | "actions" | "onClose"> & { id: string }) {
  return (
    <header className="fs-modal-header">
      <div>
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="fs-modal-actions">{actions}</div>}
      <IconButton icon={X} label="Close" onClick={onClose} />
    </header>
  );
}

// ---- Page parts ------------------------------------------------------------------------------

export function Section({
  title,
  note,
  actions,
  className,
  children,
}: {
  title: string;
  /** Quiet text beside the title, such as a count. */
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={classes("fs-section", className)} aria-labelledby={id}>
      <header className="fs-section-header">
        <h2 id={id}>{title}</h2>
        {note && <span className="fs-section-note fs-num">{note}</span>}
        {actions && <div className="fs-section-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Says what would be here and how to get it. */
export function EmptyState({
  title,
  children,
  actions,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="fs-empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="fs-empty-actions">{actions}</div>}
    </div>
  );
}

export function InlineError({
  children,
  onRetry,
  retryLabel = "Try again",
  onDismiss,
  actions,
}: {
  children: ReactNode;
  /** More buttons, before the one that tries again. */
  actions?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
}) {
  return (
    <div className="fs-error" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{children}</span>
      {actions}
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
      {onDismiss && <IconButton size="sm" icon={X} label="Dismiss" onClick={onDismiss} />}
    </div>
  );
}

/** Shown after 400 ms, so a quick answer does not flash. */
export function LoadingNote({ children }: { children: ReactNode }) {
  return (
    <p className="fs-loading loading-note" role="status">
      {children}
    </p>
  );
}

/** Colour dot and @handle. Null is the person: "You". */
export function AgentName({ seat }: { seat: Pick<StudioSeat, "handle" | "color"> | null }) {
  return (
    <span className="fs-agent">
      <span
        className="fs-agent-dot"
        data-agent={seat ? seat.color % 8 : "you"}
        aria-hidden="true"
      />
      <span className="fs-truncate">{seat ? `@${seat.handle}` : "You"}</span>
    </span>
  );
}

/** Logo for `StudioSeat.icon`: a provider, Claude Code, an added agent, or Codex on a server. */
export function RuntimeIcon({ icon, size = 16 }: { icon: string; size?: number }) {
  if (icon === "codex") return <AgentIcon program="codex-acp" size={size} />;
  // OpenCode is both an agent and a provider, with one logo.
  if (icon === "registry" || Object.hasOwn(CONNECTED_AGENT_PROGRAM_LABELS, icon)) {
    return <AgentIcon program={icon as ConnectedAgentKind} size={size} />;
  }
  return <LLMProviderIcon provider={icon === "claude" ? "claude-code" : icon} size={size} />;
}

const CLOUD_LOGOS: Record<StudioCloudId, string> = {
  lambda: "lambda.svg",
  shadeform: "shadeform.png",
  runpod: "runpod.png",
};

/** Logo of a cloud that rents machines. Decorative: the caller names the cloud. */
export function CloudIcon({ cloud, size = 16 }: { cloud: StudioCloudId; size?: number }) {
  return <BrandLogo file={CLOUD_LOGOS[cloud]} size={size} />;
}

export function RelativeTime({ at }: { at: number }) {
  const now = useStudioNow();
  return (
    <time
      className="fs-num"
      dateTime={new Date(at).toISOString()}
      title={new Date(at).toLocaleString()}
    >
      {formatAgo(at, now)}
    </time>
  );
}
