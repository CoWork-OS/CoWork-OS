import { useMemo, useRef, useState, useEffect } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  FileDiff,
  GitMerge,
  Minus,
} from "lucide-react";
import type { MergeReviewTask, WorktreeReviewResult } from "../../../shared/types";
import { reviewVerdict } from "./verdict";
import { usePatch } from "./use-branch-review";
import { PatchLines } from "./CandidatePatch";
import { AlignedPatches } from "./AlignedPatches";
import { alignPatches } from "./align-patches";
import { MergeBlock } from "./MergeBlock";
import { mergeConfirmation } from "./merge-confirmation";
import {
  approachName,
  comparisonContext,
  differenceSummary,
  pairedFiles,
  type FilePair,
} from "./compare-patches";
import "./compare-patches.css";

function Summary({
  row,
  name,
  ownCheck,
  ownBlock,
  usable,
  review,
  use,
}: {
  row: MergeReviewTask;
  name: string;
  /** The two checks or merge targets differ, so each approach states its own. */
  ownCheck: boolean;
  ownBlock: boolean;
  usable: boolean;
  review: () => void;
  use: () => void;
}) {
  const c = row.candidate;
  const verdict = reviewVerdict(row);
  const exit = c?.history[0]?.revision === c?.revision ? c?.history[0]?.exitCode : undefined;
  return (
    <section className="br-approach" aria-label={"Approach " + name}>
      <div>
        <b title={c ? `${row.branch} at ${c.head.slice(0, 8)}` : row.branch}>Approach {name}</b>
        <button type="button" onClick={review}>
          Review {name} <ArrowRight size={13} />
        </button>
        <button
          type="button"
          className="br-primary"
          disabled={!usable}
          title={
            usable && c
              ? `Merge ${c.head.slice(0, 8)} into ${c.baseBranch}`
              : verdict.reason || "Review this approach before merging it."
          }
          onClick={use}
        >
          <GitMerge size={13} /> Use {name}
        </button>
      </div>
      <div className="br-pair-count">
        <b
          data-tone={verdict.tone}
          title={[verdict.reason, exit === undefined ? "" : "Exit code " + exit]
            .filter(Boolean)
            .join(" · ")}
        >
          {verdict.tone === "success" ? (
            <CheckCircle2 size={13} />
          ) : verdict.tone === "attention" ? (
            <AlertCircle size={13} />
          ) : null}
          {verdict.label}
        </b>
        <span>
          {row.diff.files} {row.diff.files === 1 ? "file" : "files"}
        </span>
        <span className="br-stat">
          <span>+{row.diff.additions}</span> −{row.diff.deletions}
        </span>
        {!!c?.pending.length && <span>{c.pending.length} pending</span>}
        {row.agentLabel && <span>{row.agentLabel}</span>}
      </div>
      {ownCheck && c && (
        <p>
          Check <code>{c.command}</code>
        </p>
      )}
      {row.unavailable && <p data-tone="attention">{row.unavailable}</p>}
      {ownBlock && c && <MergeBlock candidate={c} />}
    </section>
  );
}

function FileColumn({
  entry,
  name,
  partial,
}: {
  entry: FilePair["left"];
  name: string;
  partial: boolean;
}) {
  return (
    <section className="br-code wrap" aria-label={"Changes for " + name} tabIndex={0}>
      <b>{name}</b>
      {entry && !entry.binary ? (
        <PatchLines
          path={entry.title}
          text={entry.content}
          split={false}
          hideSpace={false}
          query=""
        />
      ) : (
        <p>
          <Minus size={13} />
          {entry
            ? "Binary change · inspect in your editor."
            : partial
              ? "File missing from this preview."
              : "No changes to this file."}
        </p>
      )}
    </section>
  );
}

export default function ComparePatches({
  rows,
  selected,
  patch,
  peer,
  peerPatch,
  busy,
  onChoose,
  onUse,
}: {
  rows: MergeReviewTask[];
  selected: MergeReviewTask;
  patch?: WorktreeReviewResult;
  /** The alternative shown first. Its patch is read ahead, before this view opens. */
  peer?: MergeReviewTask;
  peerPatch?: WorktreeReviewResult;
  busy: string;
  onChoose: (taskId: string, file?: string) => void;
  onUse: (row: MergeReviewTask) => void;
}) {
  const [partner, setPartner] = useState("");
  const other = rows.find((r) => r.taskId === partner && r.taskId !== selected.taskId) ?? peer;
  const ahead = !!other && other.taskId === peer?.taskId;
  const fetched = usePatch(ahead ? undefined : other);
  const otherPatch = ahead ? peerPatch : fetched;
  const primaryLeft = !!other && rows.indexOf(selected) < rows.indexOf(other);
  const a = primaryLeft ? selected : other,
    b = primaryLeft ? other : selected;
  const left = primaryLeft ? patch : otherPatch,
    right = primaryLeft ? otherPatch : patch;
  const [showPending, setPending] = useState(false);
  const [choice, choose] = useState("");
  const [confirming, setConfirming] = useState<{ taskId: string; revision: string }>();
  const hasPending = !!(left?.pendingDiff || right?.pendingDiff);
  const pending = hasPending && showPending;
  const pairs = useMemo(() => pairedFiles(left, right, pending), [left, right, pending]);
  const index = Math.max(
    0,
    pairs.findIndex((p) => p.file === choice),
  );
  const file = pairs[index];
  const aligned = useMemo(
    () =>
      file?.left && file.right && !file.left.binary && !file.right.binary
        ? alignPatches(file.left.content, file.right.content)
        : undefined,
    [file],
  );
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  const step = (by: number) =>
    choose(pairs[(index + by + pairs.length) % pairs.length]?.file ?? "");
  if (!a || !b)
    return (
      <div role="status">
        Only one approach is available now.{" "}
        <button type="button" onClick={() => onChoose(selected.taskId)}>
          Review branch
        </button>
      </div>
    );
  const nameA = approachName(a, rows),
    nameB = approachName(b, rows);
  const warning = comparisonContext(a, b);
  const missing = !a.candidate || !b.candidate;
  const partial = !!(left?.truncated || right?.truncated);
  const sameBlock = a.candidate?.targetBlock === b.candidate?.targetBlock;
  const usable = (row: MergeReviewTask, content?: WorktreeReviewResult) =>
    !busy && reviewVerdict(row).ready && !!content?.success && !content.truncated;
  const chosen = [a, b].find(
    (row) => row.taskId === confirming?.taskId && row.candidate?.revision === confirming.revision,
  );
  const canUse = !!chosen && usable(chosen, chosen === a ? left : right);
  const summary = (row: MergeReviewTask, name: string, side: "left" | "right") => (
    <Summary
      row={row}
      name={name}
      ownCheck={!!warning}
      ownBlock={!sameBlock}
      usable={usable(row, side === "left" ? left : right)}
      review={() => onChoose(row.taskId, !pending && file?.[side] ? file.file : undefined)}
      use={() =>
        row.candidate && setConfirming({ taskId: row.taskId, revision: row.candidate.revision })
      }
    />
  );
  return (
    <section className="br-dual" aria-label="Compare approaches">
      <div className="br-title">
        <h2 tabIndex={0} ref={title}>
          Compare approaches
        </h2>
        {rows.length > 2 && (
          <select
            aria-label="Compare with"
            value={other?.taskId}
            onChange={(event) => {
              setPartner(event.target.value);
              setConfirming(undefined);
              choose("");
            }}
          >
            {rows
              .filter((r) => r.taskId !== selected.taskId)
              .map((r) => (
                <option key={r.taskId} value={r.taskId}>
                  Approach {approachName(r, rows)} · {r.branch}
                </option>
              ))}
          </select>
        )}
      </div>
      {warning ? (
        <p data-tone="attention">{warning}</p>
      ) : (
        <p title={a.candidate?.environment}>
          Same starting commit <code>{a.candidate?.startingCommit.slice(0, 8)}</code> · merges into{" "}
          <code>{a.candidate?.baseBranch}</code> · check <code>{a.candidate?.command}</code>
        </p>
      )}
      {sameBlock && a.candidate && <MergeBlock candidate={a.candidate} />}
      <div className="br-dual-grid">
        {summary(a, nameA, "left")}
        {summary(b, nameB, "right")}
      </div>
      {chosen?.candidate && (
        <div className="br-confirm" role="group" aria-label="Confirm branch action">
          <p>
            {mergeConfirmation(chosen, chosen.candidate)} Approach {chosen === a ? nameB : nameA}{" "}
            stays on its own branch.
          </p>
          <div>
            <button type="button" onClick={() => setConfirming(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className="br-primary"
              disabled={!canUse}
              onClick={() => {
                setConfirming(undefined);
                onUse(chosen);
              }}
            >
              Merge {chosen.candidate.head.slice(0, 8)}
            </button>
          </div>
        </div>
      )}
      {!missing &&
        (!left || !right ? (
          <p role="status" className="br-dual-wait">
            Reading both patches…
          </p>
        ) : !left.success || !right.success ? (
          <p role="alert">
            {!left.success ? left.message : right.message} Refresh branches and inspect the new
            revisions.
          </p>
        ) : (
          <>
            <div className="br-tools">
              {hasPending && (
                <div className="br-segments">
                  <button
                    type="button"
                    aria-pressed={!pending}
                    onClick={() => {
                      setPending(false);
                      choose("");
                    }}
                  >
                    Committed
                  </button>
                  <button
                    type="button"
                    aria-pressed={pending}
                    onClick={() => {
                      setPending(true);
                      choose("");
                    }}
                  >
                    Pending edits
                  </button>
                </div>
              )}
              {file && pairs.length === 1 && (
                <span className="br-only-file">
                  <FileDiff size={14} />
                  <code>{file.file}</code>
                </span>
              )}
              {file && pairs.length > 1 && (
                <>
                  <div className="br-choice">
                    <FileDiff size={14} />
                    <select
                      aria-label="Compare file"
                      value={file.file}
                      onChange={(event) => choose(event.target.value)}
                    >
                      {pairs.map((p) => (
                        <option value={p.file} key={p.file}>
                          {p.file}
                          {partial
                            ? ""
                            : p.left && p.right
                              ? " · Both"
                              : " · " + (p.left ? nameA : nameB) + " only"}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={12} />
                  </div>
                  <span aria-live="polite">
                    {index + 1} of {pairs.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Previous file in comparison"
                    onClick={() => step(-1)}
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="Next file in comparison"
                    onClick={() => step(1)}
                  >
                    <ArrowRight size={14} />
                  </button>
                </>
              )}
              {file && !partial && (
                <span className="br-differences">
                  {differenceSummary(file, aligned, nameA, nameB)}
                </span>
              )}
            </div>
            {partial && (
              <p data-tone="attention">
                Partial preview. Check both complete patches before deciding.
              </p>
            )}
            {!file ? (
              <p>No changes in this view.</p>
            ) : aligned ? (
              <AlignedPatches
                key={file.file}
                path={file.file}
                patch={aligned}
                names={["Approach " + nameA, "Approach " + nameB]}
              />
            ) : (
              <div className="br-dual-grid br-pair-files" key={file.file}>
                <FileColumn name={"Approach " + nameA} entry={file.left} partial={partial} />
                <FileColumn name={"Approach " + nameB} entry={file.right} partial={partial} />
              </div>
            )}
          </>
        ))}
    </section>
  );
}
