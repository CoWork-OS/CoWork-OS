import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { ChevronDown, Columns2, ExternalLink, FileDiff, WrapText } from "lucide-react";
import {
  noPatchReason,
  quoteOf,
  threadsOf,
  visibleCode,
  type PatchSide,
  type PullRequestFile,
  type PullRequestFiles,
  type PullRequestPage,
  type PullRequestThread,
} from "../../../shared/pull-request-review";
import { pullRequestDrafts, type PlacedDraft } from "../../state/pull-request-draft-store";
import { PatchLines, type LineNotes } from "../BranchReview/CandidatePatch";
import { ViewedCount, ViewedToggle } from "../BranchReview/ViewedToggle";
import {
  patchMark,
  useViewedFiles,
  viewedFiles,
  viewedState,
  type ViewedState,
} from "../../state/viewed-files-store";
import "../BranchReview/branch-review.css";
import { DraftCard } from "./DraftCard";
import { lineKey, openAtFirst, placeThreads } from "./place-drafts";
import { usePatchLayout, type PullRequestView } from "./pull-request-view";
import { useReview } from "./review-context";
import { ThreadCard } from "./ThreadCard";

/** Something to bring into view: a conversation or a comment of the person's. */
export interface Reveal {
  path: string;
  id: string;
  line?: number;
}

/** A draft and the line it stands under now. */
type OnLine = { id: string; key: string; line: number };

const NONE: readonly never[] = [];

/** Groups by file, and hands out the same list again while its content is the same. */
function useByFile<T>(items: readonly T[], pathOf: (item: T) => string): ReadonlyMap<string, T[]> {
  const last = useRef<Map<string, T[]>>(new Map());
  return useMemo(() => {
    const groups = new Map<string, T[]>();
    for (const item of items) {
      const path = pathOf(item);
      groups.set(path, [...(groups.get(path) ?? []), item]);
    }
    for (const [path, list] of groups) {
      const before = last.current.get(path);
      if (before && JSON.stringify(before) === JSON.stringify(list)) groups.set(path, before);
    }
    last.current = groups;
    return groups;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pathOf` only reads a field
  }, [items]);
}

const FILE_NOTE: Partial<Record<PullRequestFile["status"], string>> = {
  added: "New",
  removed: "Deleted",
  copied: "Copied",
};

const FileBlock = memo(function FileBlock({
  file,
  open,
  split,
  wrap,
  threads,
  drafts,
  filesUrl,
  line,
  viewed,
  onToggle,
  onViewed,
}: {
  file: PullRequestFile;
  open: boolean;
  split: boolean;
  wrap: boolean;
  threads: readonly PullRequestThread[];
  drafts: readonly OnLine[];
  filesUrl: string;
  /** The line to mark, after somebody asked to see it. */
  line?: number;
  viewed: ViewedState;
  onToggle: (path: string, open: boolean) => void;
  onViewed: (path: string, viewed: boolean) => void;
}) {
  const { target, words, focusNext } = useReview();
  const block = useRef<HTMLDetailsElement>(null);
  const { path, patch, before } = file;
  const { top, under } = useMemo(
    () => (open ? placeThreads(threads, patch) : { top: [], under: new Map() }),
    [open, threads, patch],
  );
  const text = useMemo(() => (open && patch ? visibleCode(patch) : ""), [open, patch]);
  const notes: LineNotes = {
    onAdd: (side: PatchSide, number: number) => {
      const key = lineKey(side, number);
      const unfinished = drafts.find(
        (draft) =>
          draft.key === key &&
          pullRequestDrafts
            .get(target.url)
            .comments.some(({ id, added }) => id === draft.id && !added),
      );
      if (unfinished) {
        block.current
          ?.querySelector(`[data-draft-id="${CSS.escape(unfinished.id)}"]`)
          ?.querySelector<HTMLElement>("textarea, button")
          ?.focus();
        return;
      }
      const id = crypto.randomUUID();
      focusNext.current = id;
      pullRequestDrafts.update(target.url, (draft) => ({
        ...draft,
        comments: [
          ...draft.comments,
          {
            id,
            path,
            side,
            line: number,
            quote: quoteOf(patch ?? "", side, number) ?? "",
            body: "",
            added: false,
          },
        ],
      }));
    },
    below: (side, number) => {
      const key = lineKey(side, number);
      const here = under.get(key) ?? NONE;
      const mine = drafts.filter((draft) => draft.key === key);
      if (here.length + mine.length === 0) return null;
      return (
        <div key={side} className="prr-below" data-side={side}>
          {here.map((thread: PullRequestThread) => (
            <ThreadCard key={thread.id} thread={thread} atLine />
          ))}
          {mine.map((draft) => (
            <DraftCard key={draft.id} id={draft.id} line={draft.line} />
          ))}
        </div>
      );
    },
  };
  const conversations = threads.length + drafts.length;
  const name = visibleCode(path);
  const about = FILE_NOTE[file.status];
  return (
    <details ref={block} className="br-file prr-file" open={open} data-path={path}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          onToggle(path, !open);
        }}
      >
        <span className="prr-file-name">
          {before && file.status === "renamed" && (
            <span className="prr-quiet">{visibleCode(before)} → </span>
          )}
          {name}
        </span>
        {about && <span className="prr-tag">{about}</span>}
        {conversations > 0 && (
          <span className="prr-quiet">
            {conversations === 1 ? "1 comment" : `${conversations} comments`}
          </span>
        )}
        <span className="prr-counts">
          <span className="add">+{file.additions}</span>{" "}
          <span className="remove">−{file.deletions}</span>
        </span>
        <ViewedToggle name={name} state={viewed} onToggle={(next) => onViewed(path, next)} />
      </summary>
      {open && (
        <>
          {top.length > 0 && (
            <div className="prr-file-notes">
              {top.map((thread) => (
                <ThreadCard key={thread.id} thread={thread} />
              ))}
            </div>
          )}
          {text ? (
            <div
              className={wrap ? "br-code wrap" : "br-code"}
              role="region"
              aria-label={`Changes in ${name}`}
              dir="ltr"
              onKeyDown={(event) => {
                const button = event.target as HTMLElement;
                if (!button.matches(".br-add-note") || !/^Arrow(Up|Down)$/.test(event.key)) return;
                event.preventDefault();
                const all = [...event.currentTarget.querySelectorAll<HTMLElement>(".br-add-note")];
                all[all.indexOf(button) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
              }}
            >
              <PatchLines
                text={text}
                path={path}
                split={split}
                hideSpace={false}
                query=""
                line={line}
                notes={notes}
              />
            </div>
          ) : (
            <p className="prr-no-lines">
              {noPatchReason(file)}{" "}
              <button
                type="button"
                className="prr-link"
                onClick={() => void window.electronAPI?.openExternal?.(filesUrl)}
              >
                Open on {words.name} <ExternalLink size={12} aria-hidden="true" />
              </button>
            </p>
          )}
        </>
      )}
    </details>
  );
});

/** The changed files, each with its lines and what was said about them. */
export function Changes({
  page,
  files: { files, total, headSha },
  drafts,
  placed,
  view,
  onView,
  reveal,
}: {
  page: PullRequestPage;
  files: PullRequestFiles;
  drafts: readonly PlacedDraft[];
  /** The line of each draft, where it has one. */
  placed: ReadonlyMap<string, number | undefined>;
  view: PullRequestView;
  onView: (change: Partial<PullRequestView>) => void;
  reveal: Reveal | null;
}) {
  const { split, wrap, toggle } = usePatchLayout();
  const region = useRef<HTMLDivElement>(null);
  const { words } = useReview();
  const filesUrl = `${page.status.url}/${page.status.host === "gitlab" ? "diffs" : "files"}`;
  const review = `pull-request:${page.status.url.toLowerCase()}`;
  const ticks = useViewedFiles(review);
  const marks = useMemo(
    () =>
      new Map(
        files.map(({ path, status, before = "", patch }) => [
          path,
          // Without its lines, any newer commit could have changed the file.
          patchMark(patch ?? headSha, status, before),
        ]),
      ),
    [files, headSha],
  );
  const stateOf = (path: string) => viewedState(ticks, path, marks.get(path)!);
  // Chosen once per commit: a tick further up must not open or fold what is being read.
  const openFirst = useMemo(
    () =>
      openAtFirst(
        files.filter(
          ({ path }) => viewedState(viewedFiles.get(review), path, marks.get(path)!) !== "viewed",
        ),
      ),
    [files, marks, review],
  );
  const picked = files.some((file) => file.path === view.file) ? view.file : "";
  const latest = useRef(view);
  latest.current = view;
  const { current: onToggle } = useRef((path: string, open: boolean) =>
    onView({ folds: new Map(latest.current.folds).set(path, open) }),
  );
  const onViewed = useCallback(
    (path: string, viewed: boolean) => {
      viewedFiles.set(review, path, viewed ? marks.get(path) : undefined);
      const folds = new Map(latest.current.folds);
      // A tick folds the file by itself, except where the person picked just this one.
      if (viewed && latest.current.file !== path) folds.delete(path);
      else folds.set(path, !viewed);
      onView({ folds });
    },
    [marks, onView, review],
  );
  const threads = useMemo(() => threadsOf(page).filter((thread) => !thread.outdated), [page]);
  const threadsIn = useByFile(threads, (thread) => thread.path);
  const onLines = useMemo(
    () =>
      drafts.flatMap((draft) => {
        const line = placed.get(draft.id);
        return line === undefined
          ? []
          : [{ path: draft.path, id: draft.id, line, key: lineKey(draft.side, line) }];
      }),
    [drafts, placed],
  );
  const draftsIn = useByFile(onLines, (draft) => draft.path);
  // Colours arrive a moment later and don't change a line's height, so once is enough.
  useEffect(() => {
    if (!reveal) return;
    const id = CSS.escape(reveal.id);
    const found =
      region.current?.querySelector<HTMLElement>(`[data-thread-id="${id}"]`) ??
      region.current?.querySelector<HTMLElement>(`[data-draft-id="${id}"]`) ??
      region.current?.querySelector<HTMLElement>(
        `[data-path="${CSS.escape(reveal.path)}"] summary`,
      );
    found?.scrollIntoView({ block: "center" });
    const control = found?.matches("[data-draft-id]")
      ? found.querySelector<HTMLElement>("textarea, button")
      : found;
    control?.focus({ preventScroll: true });
  }, [reveal]);
  const unread = total - files.length;
  return (
    <div ref={region} className="br-diff prr-changes">
      <div className="prr-tools">
        <label className="prr-pick">
          <FileDiff size={14} aria-hidden="true" />
          <select
            aria-label="File"
            value={picked}
            onChange={(event) => onView({ file: event.target.value })}
          >
            <option value="">All {files.length === 1 ? "files" : `${files.length} files`}</option>
            {files.map(({ path }) => (
              <option key={path} value={path}>
                {visibleCode(path)}
              </option>
            ))}
          </select>
          <ChevronDown size={12} aria-hidden="true" />
        </label>
        <button
          type="button"
          className="prr-toggle"
          aria-pressed={split}
          title="Old and new side by side"
          onClick={() => toggle("split")}
        >
          <Columns2 size={14} aria-hidden="true" />
          Side by side
        </button>
        <button
          type="button"
          className="prr-toggle"
          aria-pressed={wrap}
          onClick={() => toggle("wrap")}
        >
          <WrapText size={14} aria-hidden="true" />
          Wrap lines
        </button>
        <ViewedCount
          viewed={files.filter(({ path }) => stateOf(path) === "viewed").length}
          total={files.length}
          partial={unread > 0}
        />
      </div>
      {unread > 0 && (
        <p className="prr-quiet">
          This {words.item} changes {total.toLocaleString()} files. The first {files.length} are
          shown.{" "}
          <button
            type="button"
            className="prr-link"
            onClick={() => void window.electronAPI?.openExternal?.(filesUrl)}
          >
            See all on {words.name}
          </button>
        </p>
      )}
      {files.length === 0 && <p className="prr-quiet">This pull request changes no files.</p>}
      {files
        .filter((file) => !picked || file.path === picked)
        .map((file) => (
          <FileBlock
            key={file.path}
            file={file}
            open={
              view.folds.get(file.path) ??
              (picked ? true : stateOf(file.path) !== "viewed" && openFirst.has(file.path))
            }
            split={split}
            wrap={wrap}
            threads={threadsIn.get(file.path) ?? NONE}
            drafts={draftsIn.get(file.path) ?? NONE}
            filesUrl={filesUrl}
            line={reveal?.path === file.path ? reveal.line : undefined}
            viewed={stateOf(file.path)}
            onToggle={onToggle}
            onViewed={onViewed}
          />
        ))}
    </div>
  );
}
