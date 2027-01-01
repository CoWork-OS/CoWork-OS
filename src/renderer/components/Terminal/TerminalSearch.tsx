import { useCallback, useEffect, useRef, useState } from "react";
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { findInTerminal, matchNear, shiftMatches, type TerminalMatch } from "./terminal-search";
import "./terminal-search.css";

/** How long output may settle before it is searched again. */
const SETTLE_MS = 150;

/** Ctrl+F stays with the shell, where it moves the cursor or turns a page. */
export function isTerminalSearchChord(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  isMac: boolean,
): boolean {
  if (event.altKey || event.key.toLowerCase() !== "f") return false;
  return isMac
    ? event.metaKey && !event.ctrlKey && !event.shiftKey
    : event.ctrlKey && event.shiftKey && !event.metaKey;
}

/** The terminal takes only solid colors, so what the theme lets through is mixed in first. */
function solidColors(): { match: string; current: string; currentText: string } {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const warning = read("--color-warning", "orange");
  const mix = (share: number): [number, number, number] => {
    if (!context) return [255, 200, 80];
    context.globalAlpha = 1;
    context.fillStyle = read("--color-bg-primary", "white");
    context.fillRect(0, 0, 1, 1);
    context.globalAlpha = share;
    context.fillStyle = warning;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return [red, green, blue];
  };
  const hex = (rgb: number[]) =>
    `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  const current = mix(1);
  const light = current[0] * 0.299 + current[1] * 0.587 + current[2] * 0.114 > 140;
  return {
    match: hex(mix(0.35)),
    current: hex(current),
    currentText: hex(light ? [0, 0, 0] : [255, 255, 255]),
  };
}

/** Finds text in everything a terminal tab still holds, and marks it where it stands. */
export function TerminalSearch({
  tabId,
  getTerminal,
  onClose,
  focusRequest,
}: {
  tabId: string;
  getTerminal: (tabId: string) => Terminal | undefined;
  onClose: () => void;
  /** A new number puts the cursor back in the field. */
  focusRequest: number;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState({ at: -1, count: 0, more: false });
  const input = useRef<HTMLInputElement>(null);
  const step = useRef<(by: number) => void>(() => {});
  /** Leaves the match the person stopped at selected, ready to copy. */
  const finish = useRef<() => void>(() => {});

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    const terminal = getTerminal(tabId);
    if (!terminal || !query) {
      setStatus({ at: -1, count: 0, more: false });
      return;
    }
    const colors = solidColors();
    let matches: TerminalMatch[] = [];
    let more = false;
    let at = -1;
    /** Follows its line when older output is dropped above it. */
    let anchor: { marker: IMarker; col: number } | undefined;
    /** Stood at `baseRow` when `matches` was last right, and moves with the lines. */
    let base: IMarker | undefined;
    let baseRow = 0;
    let painted: Array<IMarker | IDecoration> = [];
    let paintedFor = "";
    let version = 0;
    let timer: number | undefined;

    const markRow = (row: number) => {
      const { baseY, cursorY } = terminal.buffer.active;
      return terminal.registerMarker(row - baseY - cursorY);
    };
    const clear = () => {
      for (const item of painted) item.dispose();
      painted = [];
    };
    const setBase = () => {
      base?.dispose();
      // Above the screen, where a program can't erase the line and the marker with it.
      base = markRow(Math.max(0, terminal.buffer.active.baseY - 1));
      baseRow = base?.line ?? 0;
    };
    /** A full terminal drops a line for each new one, which moves every match up. */
    const follow = () => {
      if (!base || base.isDisposed || base.line === baseRow) return;
      const before = matches.length;
      matches = shiftMatches(matches, base.line - baseRow);
      baseRow = base.line;
      at = Math.max(at - (before - matches.length), matches.length > 0 ? 0 : -1);
      version++;
    };
    /** Only what is on screen is colored, so the number of matches doesn't matter. */
    const paint = () => {
      follow();
      const { viewportY, type } = terminal.buffer.active;
      const view = [type, viewportY, terminal.rows, terminal.cols, version, at].join();
      if (view === paintedFor) return;
      paintedFor = view;
      clear();
      const bottom = viewportY + terminal.rows;
      matches.forEach((match, index) => {
        for (const { row, col, cells } of match) {
          if (row < viewportY || row >= bottom) continue;
          const marker = markRow(row);
          if (!marker) continue;
          const decoration = terminal.registerDecoration({
            marker,
            x: col,
            width: cells,
            backgroundColor: index === at ? colors.current : colors.match,
            ...(index === at ? { foregroundColor: colors.currentText, layer: "top" } : {}),
          });
          painted.push(...(decoration ? [decoration, marker] : [marker]));
        }
      });
    };
    const settle = (next: number, show: boolean) => {
      at = next;
      anchor?.marker.dispose();
      anchor = undefined;
      const place = matches[at]?.[0];
      if (place) {
        const marker = markRow(place.row);
        if (marker) anchor = { marker, col: place.col };
        const { viewportY } = terminal.buffer.active;
        if (show && (place.row < viewportY || place.row >= viewportY + terminal.rows))
          terminal.scrollToLine(Math.max(0, place.row - Math.floor(terminal.rows / 2)));
      }
      setStatus((before) =>
        before.at === at && before.count === matches.length && before.more === more
          ? before
          : { at, count: matches.length, more },
      );
      paint();
    };
    const search = (show: boolean) => {
      timer = undefined;
      const place =
        anchor && !anchor.marker.isDisposed
          ? { row: anchor.marker.line, col: anchor.col }
          : undefined;
      ({ matches, more } = findInTerminal(terminal.buffer.active, query));
      setBase();
      version++;
      settle(matchNear(matches, place), show);
    };
    const searchSoon = () => {
      timer ??= window.setTimeout(() => search(false), SETTLE_MS);
    };
    step.current = (by) => {
      follow();
      if (matches.length > 0) settle((at + by + matches.length) % matches.length, true);
    };
    finish.current = () => {
      follow();
      const match = matches[at];
      if (!match) return;
      const last = match[match.length - 1];
      const [first] = match;
      terminal.select(
        first.col,
        first.row,
        (last.row - first.row) * terminal.cols + last.col + last.cells - first.col,
      );
    };
    const listeners = [
      terminal.onWriteParsed(searchSoon),
      terminal.onResize(searchSoon),
      terminal.buffer.onBufferChange(() => {
        anchor?.marker.dispose();
        anchor = undefined;
        searchSoon();
      }),
      // Also comes after scrolling.
      terminal.onRender(paint),
    ];
    search(true);
    return () => {
      window.clearTimeout(timer);
      for (const listener of listeners) listener.dispose();
      clear();
      base?.dispose();
      anchor?.marker.dispose();
      step.current = () => {};
      finish.current = () => {};
    };
  }, [getTerminal, query, tabId]);

  const close = useCallback(() => {
    finish.current();
    onClose();
  }, [onClose]);
  const none = status.count === 0;
  return (
    <div className="terminal-search" role="search" aria-label="Find in terminal">
      <input
        ref={input}
        type="text"
        value={query}
        placeholder="Find in terminal"
        aria-label="Find in terminal"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const back = event.key === "ArrowUp" || (event.key === "Enter" && !event.shiftKey);
          if (back || event.key === "ArrowDown" || event.key === "Enter") {
            event.preventDefault();
            step.current(back ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />
      <span className="terminal-search-count" role="status">
        {!query
          ? ""
          : none
            ? "No matches"
            : `${status.at + 1} of ${status.count.toLocaleString()}${status.more ? "+" : ""}`}
      </span>
      <button
        type="button"
        className="terminal-dock-icon-btn"
        disabled={none}
        onClick={() => step.current(-1)}
        title="Previous match (Enter)"
        aria-label="Previous match"
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className="terminal-dock-icon-btn"
        disabled={none}
        onClick={() => step.current(1)}
        title="Next match (Shift+Enter)"
        aria-label="Next match"
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        className="terminal-dock-icon-btn"
        onClick={close}
        title="Close search (Esc)"
        aria-label="Close search"
      >
        <X size={14} />
      </button>
    </div>
  );
}
