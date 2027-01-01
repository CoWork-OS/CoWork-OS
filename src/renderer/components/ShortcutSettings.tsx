import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  commandMenuMatchScore,
  type CommandMenuShortcutSpec,
} from "./CommandMenu/command-menu-model";
import { buildKeyboardShortcuts, shortcutKeys } from "./CommandMenu/keyboard-shortcuts";
import {
  type ChangeableShortcutId,
  clearAllShortcutOverrides,
  clearShortcutOverride,
  isChangeableShortcut,
  matchesDefaultShortcut,
  setShortcutOverride,
  useShortcutOverrides,
} from "./CommandMenu/shortcut-overrides";
import { recordShortcut, resetProblem } from "./CommandMenu/shortcut-recording";
import "./shortcut-settings.css";

/**
 * Settings > Keyboard shortcuts: every shortcut in the command menu's list, grouped by where it
 * works. The ones the renderer handles alone can get other keys; the rest only show theirs.
 */

interface ShortcutGroup {
  title: string;
  places: readonly string[];
  /** The place the title already names; the others are written on the row. */
  named?: string;
}

const GLOBAL_PLACE = "From any app";

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  { title: GLOBAL_PLACE, places: [GLOBAL_PLACE], named: GLOBAL_PLACE },
  {
    title: "Anywhere in CoWork OS",
    places: [
      "Anywhere",
      "Anywhere, with two or more tabs open",
      "Sessions, Work and Library",
      "Sidebar rail, with a destination focused",
    ],
    named: "Anywhere",
  },
  {
    title: "Sessions",
    places: ["Session", "Git session", "New Git session", "Branch review", "Terminal"],
    named: "Session",
  },
  {
    title: "Message box",
    places: ["Composer", "Empty composer", "Empty session message box", "Question card"],
    named: "Composer",
  },
  { title: "Browser", places: ["Browser"], named: "Browser" },
  {
    title: "Lists and viewers",
    places: [
      "Work results",
      "Inbox",
      "Video player",
      "Image viewer",
      "Presentation",
      "Live Canvas preview, focused",
    ],
  },
];

/** Listed shortcuts that `globalShortcuts` shows with their switch instead. */
const SHOWN_WITH_SWITCH = new Set(["window-capture", "dictation", "voice-task"]);

const NOT_SAVED = "The change could not be saved on this device.";

/** "⌘⇧D" also as "cmd+shift+d", because nobody can type ⌘ into a search field. */
function spelledKeys(keys: string): string {
  return keys
    .replaceAll("⌃", "ctrl+")
    .replaceAll("⌥", "option+")
    .replaceAll("⌘", "cmd+")
    .replaceAll("⇧", "shift+");
}

function matchesQuery(shortcut: CommandMenuShortcutSpec, query: string): boolean {
  const { keys, where, keywords = [] } = shortcut;
  const other = [where, keys, spelledKeys(keys), ...keywords].join(" ");
  return commandMenuMatchScore(shortcut.title, other, query) > 0;
}

function ShortcutKeyList({ keys }: { keys: string }) {
  // "⌘F / ⌘G" and "J / L, ← / →" are separate keys; ", / ." is a comma and a period.
  return keys.split(/ \/ |(?<=\S), /).map((part) => <kbd key={part}>{part}</kbd>);
}

interface ShortcutRowProps {
  shortcut: CommandMenuShortcutSpec;
  /** Where it works, when the group's title doesn't say so. */
  place?: string;
  /** Set for a shortcut that can get other keys. */
  change?: {
    changed: boolean;
    recording: boolean;
    onRecord: () => void;
    onCancel: () => void;
    onReset: () => void;
  };
  problem?: string;
}

function ShortcutRow({ shortcut, place, change, problem }: ShortcutRowProps) {
  const recording = change?.recording === true;
  return (
    <li className="shortcut-settings-row">
      <div className="shortcut-settings-action">
        <span>{shortcut.title}</span>
        {place && <span className="shortcut-settings-place">{place}</span>}
      </div>
      <div className="shortcut-settings-keys">
        {change?.changed && !recording && (
          <button
            type="button"
            className="shortcut-settings-button"
            aria-label={`Reset shortcut for ${shortcut.title}`}
            onClick={(event) => {
              // This button goes away with the change, so the focus moves to the one beside it.
              (event.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
              change.onReset();
            }}
          >
            Reset
          </button>
        )}
        {change && (
          <button
            type="button"
            className={`shortcut-settings-button${recording ? " is-recording" : ""}`}
            aria-label={`Change shortcut for ${shortcut.title}`}
            onClick={(event) => {
              // Recording ends when the button loses the focus, so it must have it first.
              event.currentTarget.focus();
              if (recording) change.onCancel();
              else change.onRecord();
            }}
            onBlur={recording ? change.onCancel : undefined}
          >
            {recording ? "Press the new keys (Esc cancels)" : "Change"}
          </button>
        )}
        {!recording && <ShortcutKeyList keys={shortcut.keys} />}
      </div>
      {problem && (
        <p className="shortcut-settings-problem" role="alert">
          {problem}
        </p>
      )}
    </li>
  );
}

export interface ShortcutSettingsProps {
  /** The rows of the global shortcuts that have a switch: window capture, dictation, voice. */
  globalShortcuts?: ReactNode;
}

export function ShortcutSettings({ globalShortcuts }: ShortcutSettingsProps) {
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const overrides = useShortcutOverrides();
  const shortcuts = useMemo(() => buildKeyboardShortcuts(isMac, overrides), [isMac, overrides]);
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<ChangeableShortcutId | null>(null);
  /** Shown under its row, or under the header when it is about no single shortcut. */
  const [problem, setProblem] = useState<{ id?: ChangeableShortcutId; text: string } | null>(null);
  const [status, setStatus] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const cancelRecording = useCallback(() => {
    setRecording(null);
    setProblem(null);
    setStatus("");
  }, []);

  // Capture on the window runs before the app's own handlers, so the pressed keys run nothing.
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const modified = event.metaKey || event.ctrlKey || event.altKey;
      // Tab still leaves the button, which ends the recording.
      if (event.key === "Tab" && !modified) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      if (event.key === "Escape" && !modified) {
        cancelRecording();
        return;
      }
      const result = recordShortcut(recording, event, isMac);
      if (!result) return;
      if ("problem" in result) {
        setProblem({ id: recording, text: result.problem });
        return;
      }
      // Pressing the default keys again is the same as Reset. On some layouts another physical
      // key carries the same letter; the default doesn't answer to that one, so it is stored.
      const isDefault =
        result.keys === shortcutKeys(recording, isMac, {}) &&
        matchesDefaultShortcut(recording, event, isMac);
      const saved = isDefault
        ? clearShortcutOverride(recording)
        : setShortcutOverride(recording, result.chord);
      setRecording(null);
      setProblem(saved ? null : { id: recording, text: NOT_SAVED });
      setStatus(saved ? `Changed to ${result.keys}.` : "");
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", cancelRecording);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", cancelRecording);
    };
  }, [cancelRecording, isMac, recording]);

  const startRecording = (id: ChangeableShortcutId) => {
    setRecording(id);
    setProblem(null);
    setStatus("Press the new keys. Esc cancels.");
  };

  const reset = (id: ChangeableShortcutId) => {
    const text = resetProblem(id, isMac) ?? (clearShortcutOverride(id) ? null : NOT_SAVED);
    setProblem(text ? { id, text } : null);
    setStatus(text ? "" : `Back to ${shortcutKeys(id, isMac, {})}.`);
  };

  const resetAll = () => {
    const saved = clearAllShortcutOverrides();
    setProblem(saved ? null : { text: NOT_SAVED });
    setStatus(saved ? "All shortcuts are back to their default keys." : "");
    // The button goes away with the last change, so the focus moves to the field beside it.
    searchRef.current?.focus();
  };

  const changeFor = (id: string): ShortcutRowProps["change"] =>
    isChangeableShortcut(id)
      ? {
          changed: overrides[id] !== undefined,
          recording: recording === id,
          onRecord: () => startRecording(id),
          onCancel: cancelRecording,
          onReset: () => reset(id),
        }
      : undefined;

  const matching = shortcuts.filter((shortcut) => matchesQuery(shortcut, query));

  return (
    <div className="shortcut-settings">
      <div className="shortcut-settings-header">
        <input
          ref={searchRef}
          type="search"
          className="settings-input"
          aria-label="Search shortcuts"
          placeholder="Search by action or keys"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {Object.keys(overrides).length > 0 && (
          <button type="button" className="settings-button" onClick={resetAll}>
            Reset all
          </button>
        )}
      </div>
      <p className="shortcut-settings-status" role="status">
        {status}
      </p>
      {problem && !problem.id && (
        <p className="shortcut-settings-problem" role="alert">
          {problem.text}
        </p>
      )}
      {matching.length === 0 && (
        <p className="shortcut-settings-empty">No shortcuts match “{query.trim()}”.</p>
      )}
      {SHORTCUT_GROUPS.map((group) => {
        const found = matching.filter((shortcut) => group.places.includes(shortcut.where));
        const switches = group.title === GLOBAL_PLACE ? globalShortcuts : undefined;
        if (found.length === 0 && !switches) return null;
        const rows = switches
          ? found.filter((shortcut) => !SHOWN_WITH_SWITCH.has(shortcut.id))
          : found;
        // The switches load their own state, so a search hides them instead of removing them.
        return (
          <section key={group.title} className="settings-group" hidden={found.length === 0}>
            <h3>{group.title}</h3>
            {rows.length > 0 && (
              <ul className="shortcut-settings-list">
                {rows.map((shortcut) => (
                  <ShortcutRow
                    key={shortcut.id}
                    shortcut={shortcut}
                    place={shortcut.where === group.named ? undefined : shortcut.where}
                    change={changeFor(shortcut.id)}
                    problem={problem?.id === shortcut.id ? problem.text : undefined}
                  />
                ))}
              </ul>
            )}
            {switches && <div hidden={rows.length === found.length}>{switches}</div>}
          </section>
        );
      })}
    </div>
  );
}
