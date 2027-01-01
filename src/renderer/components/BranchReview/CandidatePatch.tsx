import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Search,
  X,
  MessageSquareText,
  Check,
  ChevronDown,
  CodeXml,
  Columns2,
  FileDiff,
  Rows3,
  WrapText,
  History,
} from "lucide-react";
import { usePatch } from "./use-branch-review";
import { splitPatch } from "../../../shared/review-patch";
import { changedLines } from "./verdict";
import { usePatchColors } from "./patch-colors";
import { patchLineText } from "./patch-header";
import type { PatchSide } from "../../../shared/pull-request-review";
import type { WorktreeReviewResult } from "../../../shared/types";
import { openInCodeEditor, useCodeEditors } from "../../state/code-editor-store";
import { opensInCodeEditor } from "../../../shared/code-editors";
import {
  patchMark,
  useViewedFiles,
  viewedFiles,
  viewedState,
} from "../../state/viewed-files-store";
import { ViewedCount, ViewedToggle } from "./ViewedToggle";
import { FileReferenceButton, selectedLines, type ReferenceAction } from "./FileReferenceButton";

function linesFor(text: string, whitespace: boolean) {
  const lines = changedLines(text);
  if (!whitespace) return lines;
  const excluded = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].tone !== "delete") continue;
    const start = i;
    while (lines[i]?.tone === "delete") i++;
    const next = i;
    while (lines[i]?.tone === "add") i++;
    const end = i;
    if (end - next === next - start) {
      for (let j = start; j < next; j++) {
        const replacement = j + next - start;
        if (
          lines[j].line.slice(1).replace(/\s/g, "") ===
          lines[replacement].line.slice(1).replace(/\s/g, "")
        ) {
          excluded.add(j);
          excluded.add(replacement);
        }
      }
    }
    i--;
  }
  return lines.filter((_, i) => !excluded.has(i));
}

/** What a review adds to the lines: a button that starts a comment, and what stands below one. */
export interface LineNotes {
  onAdd: (side: PatchSide, line: number) => void;
  /** An element with a key, or nothing. */
  below: (side: PatchSide, line: number) => ReactNode;
}

export function PatchLines({
  text,
  path,
  split,
  hideSpace,
  query,
  line,
  notes,
}: {
  text: string;
  path?: string;
  split: boolean;
  hideSpace: boolean;
  query: string;
  line?: number;
  notes?: LineNotes;
}) {
  const lines = useMemo(() => linesFor(text, hideSpace), [text, hideSpace]);
  const colored = usePatchColors(lines, path);
  const rows = useMemo(() => {
    type Line = (typeof lines)[number];
    const result: Array<[Line | undefined, Line | undefined]> = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!split || (line.tone !== "delete" && line.tone !== "add")) {
        result.push([line, line]);
        continue;
      }
      const removed: Line[] = [];
      const added: Line[] = [];
      while (lines[i]?.tone === "delete") removed.push(lines[i++]);
      while (lines[i]?.tone === "add") added.push(lines[i++]);
      i--;
      for (let j = 0; j < Math.max(removed.length, added.length); j++)
        result.push([removed[j], added[j]]);
    }
    return result;
  }, [lines, split]);
  const [limit, setLimit] = useState(2500);
  const targetIndex = line
    ? rows.findIndex(([left, right]) => [right?.after, left?.after].includes(String(line)))
    : -1;
  const labels = (row?: (typeof lines)[number]) => {
    if (!row) return;
    const value = patchLineText(row);
    if (!value || !query) return colored?.get(row) ?? value;
    const at = value.toLowerCase().indexOf(query);
    if (at < 0) return colored?.get(row) ?? value;
    return (
      <>
        {value.slice(0, at)}
        <mark>{value.slice(at, at + query.length)}</mark>
        {value.slice(at + query.length)}
      </>
    );
  };
  const visible = Math.max(limit, targetIndex + 1);
  // One stop for the Tab key per file. The arrow keys go from line to line.
  const firstNumbered = notes
    ? rows.findIndex((row) => row.some((l) => l?.before || l?.after))
    : -1;
  /** On a removed line the comment is about the old file, on every other one about the new. */
  const addNote = (row: (typeof lines)[number] | undefined, i: number, cell?: PatchSide) => {
    const side = row?.tone === "delete" ? "LEFT" : "RIGHT";
    const number = Number(side === "LEFT" ? row?.before : row?.after);
    if (!notes || !number || (cell && cell !== side)) return null;
    return (
      <button
        type="button"
        className="br-add-note"
        tabIndex={i === firstNumbered ? 0 : -1}
        data-side={side}
        data-line={number}
        aria-label={`Comment on ${side === "LEFT" ? "old " : ""}line ${number}`}
        onClick={() => notes.onAdd(side, number)}
      />
    );
  };
  const below = ([left, right]: (typeof rows)[number]) => {
    const found = [
      left?.before && notes?.below("LEFT", Number(left.before)),
      right?.after && notes?.below("RIGHT", Number(right.after)),
    ].filter(Boolean);
    return found.length > 0 && <div className="br-below">{found}</div>;
  };
  return (
    <div className={`br-lines${split ? " br-split" : ""}`}>
      {line && targetIndex === -1 && (
        <p role="status">
          Line {line} is outside this diff. Showing the changed lines for this file.
        </p>
      )}
      {rows.slice(0, visible).map(([left, right], i) => (
        <Fragment key={i}>
          {split ? (
            <div className="br-line" data-focus={targetIndex === i}>
              <span data-tone={left?.tone}>
                <i>{left?.before}</i>
                {addNote(left, i, "LEFT")}
                <code data-before={left?.before}>{labels(left)}</code>
              </span>
              <span data-tone={right?.tone}>
                <i>{right?.after}</i>
                {addNote(right, i, "RIGHT")}
                <code data-after={right?.after}>{labels(right)}</code>
              </span>
            </div>
          ) : (
            <div className="br-line" data-tone={left?.tone} data-focus={targetIndex === i}>
              <i>{left?.before}</i>
              <i>{left?.after}</i>
              {addNote(left, i)}
              <code data-before={left?.before} data-after={left?.after}>
                {labels(left)}
              </code>
            </div>
          )}
          {notes && below([left, right])}
        </Fragment>
      ))}
      {rows.length > visible && (
        <button type="button" className="br-next-lines" onClick={() => setLimit(visible + 2500)}>
          Show {Math.min(rows.length - visible, 2500).toLocaleString()} more lines ·{" "}
          {rows.length - visible} remaining
        </button>
      )}
    </div>
  );
}

/** The first line the change touched, as numbered in the file now. */
export function firstChangedLine(text: string): number | undefined {
  const lines = changedLines(text);
  const at = lines.findIndex(({ tone }) => tone === "add" || tone === "delete");
  if (at < 0) return undefined;
  // After a removal, the line that took its place.
  return Number(lines.slice(at).find(({ after }) => after)?.after) || undefined;
}

export type PatchFocus = { file: string; line?: number };
export function CandidatePatch({
  row,
  patch,
  onReview,
  addReference,
  focus,
  checkpoint,
  onCheckpoint,
}: {
  row: {
    taskId: string;
    repository?: string;
    candidate?: { revision: string; pending: { length: number } };
    diff: { files: number };
    changedFiles: string[];
  };
  patch: WorktreeReviewResult;
  onReview?: (path: string) => void;
  addReference?: ReferenceAction;
  focus?: PatchFocus;
  checkpoint?: string;
  onCheckpoint?: (commit?: string) => void;
}) {
  const [base, setBase] = useState<"commit" | "pending">(
    focus ? "commit" : patch.pendingDiff ? "pending" : "commit",
  );
  const { current: editor } = useCodeEditors();
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [hideSpace, setHideSpace] = useState(false);
  const [testOnly, setTestOnly] = useState(false);
  const [file, setFile] = useState(focus?.file ?? "");
  const [finding, setFinding] = useState(!!focus);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLElement>(null);
  const query = search.trim().toLowerCase();
  const previous = usePatch(checkpoint ? row : undefined, checkpoint);
  const current = checkpoint ? previous : patch;
  const record = patch.checkpoints?.find((c) => c.commit === checkpoint);
  const text = (checkpoint || base === "commit" ? current?.diff : current?.pendingDiff) || "";
  const parts = useMemo(() => splitPatch(text), [text]);
  // One commit of several is a look back, so only the full change is ticked off.
  const review = `branch:${row.taskId}:${row.repository ?? ""}`;
  const revision = row.candidate?.revision ?? "";
  const ticks = useViewedFiles(review);
  const marks = useMemo(
    () =>
      new Map(
        parts.map((part, i) => [
          part,
          // Without all of its lines, any change of the checkout could be in this file.
          part.binary || (patch.truncated && i === parts.length - 1)
            ? patchMark(part.content, revision)
            : patchMark(part.content),
        ]),
      ),
    [parts, patch.truncated, revision],
  );
  const stateOf = (part: (typeof parts)[number]) =>
    checkpoint ? undefined : viewedState(ticks, part.title, marks.get(part)!, base);
  const matches = useMemo(
    () =>
      parts.filter((part) => {
        if (testOnly && !/(?:^|[/._-])(?:__tests__|tests?|spec)(?:[/._-]|$)/i.test(part.title))
          return false;
        return (
          !query ||
          part.title.toLowerCase().includes(query) ||
          part.content.toLowerCase().includes(query)
        );
      }),
    [parts, testOnly, query],
  );
  const picked = matches.findIndex((part) => part.title === file);
  const visible = matches.filter((part) => picked < 0 || part.title === file);
  const choose = (file: string) => {
    setFinding(false);
    setFile(file);
  };
  const advance = (by: number) => {
    if (matches.length)
      choose(
        matches[
          picked < 0
            ? by > 0
              ? 0
              : matches.length - 1
            : (picked + matches.length + by) % matches.length
        ].title,
      );
  };
  const openSearch = () => {
    setSearching(true);
    requestAnimationFrame(() => input.current?.select());
  };
  const closeSearch = () => {
    setSearching(false);
    setSearch("");
    choose("");
    region.current
      ?.querySelector<HTMLButtonElement>(".br-find-button")
      ?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !region.current?.getClientRects().length) return;
      if (addReference && !region.current.contains(event.target as Node)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        openSearch();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [addReference]);
  useEffect(() => {
    if (!focus) return;
    const target =
      region.current?.querySelector<HTMLElement>('[data-focus="true"]') ??
      region.current?.querySelector<HTMLElement>(".br-file");
    target?.scrollIntoView({ block: "center" });
    region.current?.querySelector<HTMLElement>(".br-code")?.focus({ preventScroll: true });
  }, [focus]);
  const mayAsk =
    !checkpoint &&
    base === "commit" &&
    !row.candidate?.pending.length &&
    !patch.truncated &&
    !!onReview;
  return (
    <section ref={region} className="br-patch" aria-label="File differences">
      <div className="br-tools">
        <div className="br-segments">
          <button
            type="button"
            aria-pressed={!checkpoint && base === "commit"}
            onClick={() => {
              choose("");
              onCheckpoint?.();
              setBase("commit");
            }}
          >
            Committed · {row.diff.files}
          </button>
          {!!patch.pendingDiff && (
            <button
              type="button"
              aria-pressed={!checkpoint && base === "pending"}
              onClick={() => {
                choose("");
                onCheckpoint?.();
                setBase("pending");
              }}
            >
              Pending · {row.candidate?.pending.length}
            </button>
          )}
        </div>
        {!!patch.checkpoints?.length && onCheckpoint && (
          <label className="br-choice br-checkpoints" data-selected={!!checkpoint}>
            <History size={13} />
            <select
              aria-label="View a commit"
              value={checkpoint ?? ""}
              onChange={(event) => {
                choose("");
                setSearch("");
                setTestOnly(false);
                onCheckpoint(event.target.value || undefined);
              }}
            >
              <option value="">History</option>
              {patch.checkpoints.map((c, i) => (
                <option key={c.commit} value={c.commit}>
                  {c.source === "run"
                    ? i === 0
                      ? "Last run commit"
                      : "Run commit"
                    : c.source === "integration"
                      ? "Integration"
                      : c.source === "prepared"
                        ? "Prepared"
                        : "Commit"}{" "}
                  · {c.commit.slice(0, 8)} · {new Date(c.at).toLocaleString()}
                </option>
              ))}
              {patch.olderCheckpoints && <option disabled>Older commits available in Git</option>}
            </select>
            <ChevronDown size={12} />
          </label>
        )}
        <div className="br-choice">
          <FileDiff size={14} />
          <select
            aria-label="Changed file"
            value={picked < 0 ? "" : file}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">All files</option>
            {matches.map(({ title }, i) => (
              <option key={i} value={title}>
                {title}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </div>
        <button
          type="button"
          className="br-find-button"
          onClick={searching ? closeSearch : openSearch}
          aria-expanded={searching}
          title="Find in changes (⌘F or Ctrl+F)"
          aria-label="Find in changes"
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          onClick={() => setSplit(!split)}
          aria-pressed={split}
          title="Toggle split view"
        >
          {split ? <Rows3 size={14} /> : <Columns2 size={14} />} {split ? "Unified" : "Split"}
        </button>
        <button
          type="button"
          onClick={() => setWrap(!wrap)}
          aria-pressed={wrap}
          title="Wrap long lines"
        >
          <WrapText size={14} />
          Wrap
        </button>
        <button type="button" onClick={() => setHideSpace(!hideSpace)} aria-pressed={hideSpace}>
          {hideSpace && <Check size={12} />}Ignore space
        </button>
        <button
          type="button"
          onClick={() => {
            choose("");
            setTestOnly(!testOnly);
          }}
          aria-pressed={testOnly}
        >
          {testOnly && <Check size={12} />}Tests
        </button>
        <ViewedCount
          viewed={parts.filter((part) => stateOf(part) === "viewed").length}
          total={parts.length}
          partial={patch.truncated}
        />
      </div>
      {searching && (
        <div className="br-search">
          <input
            type="search"
            ref={input}
            aria-label="Find text or path"
            value={search}
            placeholder="Find text or path"
            onChange={(event) => {
              setSearch(event.target.value);
              choose("");
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                advance(event.shiftKey || event.key === "ArrowUp" ? -1 : 1);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeSearch();
              }
            }}
          />
          <span role="status">
            {picked < 0 ? matches.length + " matching" : picked + 1 + " of " + matches.length}{" "}
            {matches.length === 1 ? "file" : "files"}
          </span>
          <button
            type="button"
            disabled={!matches.length}
            onClick={() => advance(-1)}
            aria-label="Previous matching file"
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            disabled={!matches.length}
            onClick={() => advance(1)}
            aria-label="Next matching file"
          >
            <ArrowDown size={14} />
          </button>
          <button type="button" onClick={closeSearch} aria-label="Close search">
            <X size={14} />
          </button>
        </div>
      )}
      {checkpoint && (
        <div className="br-record">
          <span>
            <b>One commit only</b> ·{" "}
            <code>
              {record?.parent.slice(0, 8)} → {checkpoint.slice(0, 8)}
            </code>{" "}
            {record?.source === "run"
              ? "Saved when the run ended, including any manual edits."
              : "Compared with its first parent."}{" "}
            Return to the full change to check or merge.
          </span>
          <button
            type="button"
            onClick={() => {
              choose("");
              setBase(patch.pendingDiff ? "pending" : "commit");
              onCheckpoint?.();
            }}
          >
            Back to current
          </button>
        </div>
      )}
      {!current?.success && <p role="status">{current?.message ?? "Reading this commit…"}</p>}
      {current?.truncated && (
        <p role="status">
          Partial diff. Open the checkout for the remaining changes before continuing.
        </p>
      )}
      {finding && picked < 0 && (
        <p role="status">The referenced file was not found. Showing the full patch.</p>
      )}
      {current?.success && matches.length === 0 && (
        <p>
          {query
            ? "No matching text or paths."
            : testOnly
              ? "No matching test files."
              : "No changes in this view."}
        </p>
      )}
      {visible.map((part, i) => (
        <details
          key={(checkpoint || base) + part.title + i}
          // A file the person looks for is shown, also when it was ticked off.
          open={stateOf(part) !== "viewed" || !!query || (finding && picked >= 0)}
          className="br-file"
        >
          <summary>
            <span>{part.title}</span>
            {!checkpoint && (
              <ViewedToggle
                name={part.title}
                state={stateOf(part)}
                onToggle={(viewed) =>
                  viewedFiles.set(review, part.title, viewed ? marks.get(part) : undefined, base)
                }
              />
            )}
            {editor && !checkpoint && opensInCodeEditor(part.title) && (
              <button
                type="button"
                className="br-review-file"
                title={`Open in ${editor.name}, at the selected line or the first change`}
                aria-label={`Open ${part.title} in ${editor.name}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const lines = selectedLines(event.currentTarget);
                  void openInCodeEditor({
                    taskId: row.taskId,
                    path: row.repository ? `${row.repository}/${part.title}` : part.title,
                    line: lines && !lines.removed ? lines.start : firstChangedLine(part.content),
                  });
                }}
              >
                <CodeXml size={13} aria-hidden="true" />
              </button>
            )}
            {addReference && !part.binary && (
              <FileReferenceButton
                path={part.title}
                onReference={addReference}
                checkpoint={checkpoint}
                pending={!checkpoint && base === "pending"}
              />
            )}
            {mayAsk && !part.binary && row.changedFiles.includes(part.title) && (
              <button
                type="button"
                className="br-review-file"
                aria-label={"Review only " + part.title}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onReview?.(part.title);
                }}
              >
                <MessageSquareText size={13} />
                Review file
              </button>
            )}
          </summary>
          <div
            className={wrap ? "br-code wrap" : "br-code"}
            tabIndex={0}
            role="region"
            aria-label={`Difference in ${part.title}`}
          >
            <PatchLines
              text={part.content}
              path={part.title}
              split={split}
              hideSpace={hideSpace}
              query={query}
              line={finding && picked >= 0 ? focus?.line : undefined}
            />
          </div>
        </details>
      ))}
    </section>
  );
}
