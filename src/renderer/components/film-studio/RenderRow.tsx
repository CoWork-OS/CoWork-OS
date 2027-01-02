/**
 * A render on a machine as a row of 56 px: what and where, finished frames, time and cost, state.
 * Opened, it shows the newest frame, the end of the log and what can be done. Everything in it is
 * counted by CoWork on the machine; "–" is what could not be counted.
 */
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowDownToLine, ChevronRight, RotateCw, Square } from "lucide-react";
import { pickedFrames, type StudioJob, type StudioSeat } from "../../../shared/studio";
import { useThrottledValue } from "../../hooks/useThrottledValue";
import { JobFilesDialog } from "./ServerFilesDialog";
import { useStudioNow, type StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import { isJobOpen, isJobRunning } from "./film-model";
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatRange,
  formatUsd,
  JOB_STATE,
} from "./format";
import {
  describeHere,
  describeSent,
  describeSync,
  formatPrice,
  jobFramesText,
  jobFrameTotal,
  neverStarted,
  SLOWER_JOB,
} from "./machine-model";
import {
  AgentName,
  Button,
  Chip,
  CopyButton,
  InlineError,
  LoadingNote,
  ProgressBar,
} from "./primitives";
import { useStudioAnswer } from "./use-answer";

/** Each reading of a log or a frame is a connection to the machine. */
const LOG_EVERY_MS = 5_000;
const FRAME_EVERY_MS = 10_000;
const PREVIEW_WIDTH = 640;
const CONFLICTS_SHOWN = 3;

export interface RenderRowProps {
  job: StudioJob;
  /** Code of its shot, such as `s4`. */
  shotCode: string | undefined;
  /** Who started it; null for the person. */
  seat: Pick<StudioSeat, "handle" | "color"> | null;
  /** On the page of all films. */
  filmName?: string;
  /** Price of its machine, for what goes on costing after a stop. */
  hourlyUsd?: number;
  /** It was ended or taken off the list; what is not here is lost. */
  machineGone?: boolean;
  /** A closing machine can still have files to retrieve. */
  startBlocked?: string;
  /** Another run of the same render is still at work. */
  again?: boolean;
  actions: StudioActions;
  open: boolean;
  onToggle: (jobId: string) => void;
  /** The command was started again as another render. */
  onAgain?: (from: string, jobId: string) => void;
  /** Fills in a new render from one that never started. Absent outside its film. */
  onPrepare?: (job: StudioJob) => void;
}

export const RenderRow = memo(function RenderRow({
  job,
  shotCode,
  seat,
  filmName,
  hourlyUsd,
  machineGone = false,
  startBlocked,
  again = false,
  actions,
  open,
  onToggle,
  onAgain,
  onPrepare,
}: RenderRowProps) {
  const id = useId();
  // A short render is over before the usual clock moves.
  const now = useStudioNow(isJobRunning(job) ? 1_000 : undefined);
  const total = jobFrameTotal(job);
  const state = job.slower ? SLOWER_JOB : JOB_STATE[job.state];
  const sync = describeSync(job, machineGone);
  const seconds = ((job.endedAt ?? now) - job.startedAt) / 1_000;
  const count = jobFramesText(job) || "Command";
  const label = job.stalled && isJobRunning(job) ? "No new frames" : state.label;
  const error = ["stop", "sync", "again"]
    .map((action) => actions.errorOf(`job-${action}:${job.id}`))
    .find(Boolean);
  return (
    <li className="fs-render" data-job-id={job.id} data-open={open}>
      <div className="fs-render-row">
        <button
          type="button"
          className="fs-render-open"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          title={job.name}
          aria-label={`${job.name} on ${job.machineName}, ${label}, ${total === null ? "" : `${count} frames`}`}
          onClick={() => onToggle(job.id)}
        />
        <ChevronRight size={16} className="fs-render-chevron" aria-hidden="true" />
        <div className="fs-render-name">
          <strong className="fs-truncate">{job.name}</strong>
          <span className="fs-quiet fs-truncate">
            {[filmName, shotCode, job.machineName].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="fs-render-frames">
          <span className="fs-num">
            <span>{count}</span>
            {sync && (
              <span className="fs-quiet" title={sync.text}>
                {describeHere(job)}
              </span>
            )}
          </span>
          {total !== null && !pickedFrames(job) && (
            <ProgressBar
              label={`Frames of ${job.name}`}
              done={job.framesDone ?? null}
              total={total}
              tone={job.sync.state === "verified" ? "success" : "accent"}
            />
          )}
        </div>
        <div className="fs-render-cost fs-num">
          <span>
            {job.state === "finished" && seconds >= 0 && seconds < 1
              ? "<1 s"
              : formatDuration(seconds)}
          </span>
          {job.costUsd !== undefined && (
            <span
              className="fs-quiet"
              title="Estimated cost for job time only. Machine charges may continue between jobs."
            >
              {job.costUsd === 0 ? "<$0.01" : formatUsd(job.costUsd)}
            </span>
          )}
        </div>
        <Chip tone={job.stalled && isJobRunning(job) ? "warning" : state.tone}>{label}</Chip>
      </div>
      {error && <InlineError>{error}</InlineError>}
      {open && (
        <div id={id} className="fs-render-detail">
          <RenderDetail
            job={job}
            seat={seat}
            hourlyUsd={hourlyUsd}
            machineGone={machineGone}
            startBlocked={startBlocked}
            again={again}
            actions={actions}
            onAgain={onAgain}
            onPrepare={onPrepare}
          />
        </div>
      )}
    </li>
  );
});

type DetailProps = Pick<
  RenderRowProps,
  | "job"
  | "seat"
  | "hourlyUsd"
  | "machineGone"
  | "startBlocked"
  | "again"
  | "actions"
  | "onAgain"
  | "onPrepare"
>;

function RenderDetail({ seat, ...rest }: DetailProps) {
  const { job, machineGone } = rest;
  const now = useStudioNow();
  const total = jobFrameTotal(job);
  const running = isJobRunning(job);
  const left = job.limitSeconds - (now - job.startedAt) / 1_000;
  /** Without its machine or its first line there is nothing to read. */
  const readable = !machineGone && !neverStarted(job);
  // A finished job can outlive SSH by several minutes during termination.
  const closing = Boolean(rest.startBlocked) && !isJobOpen(job);
  const [readLog, setReadLog] = useState(false);
  return (
    <>
      {total !== null && readable && !closing && <NewestFrame job={job} />}
      <div className="fs-render-main">
        <RenderActions {...rest} />
        {job.error && <p data-tone="error">{job.error}</p>}
        {job.state === "unreachable" && (
          <p className="fs-quiet">
            {job.machineName} does not answer. The job may still be running. CoWork OS will check
            again.
          </p>
        )}
        {job.stalled && running && (
          <p className="fs-quiet">
            It still runs, but no new frame came for much longer than usual. The log may say why.
          </p>
        )}
        {job.slower && (
          <p className="fs-quiet">
            A frame takes about {Math.round(job.slower.now)} s now. Before it was{" "}
            {Math.max(1, Math.round(job.slower.before))} s. Other work on the same machine can be
            the reason.
          </p>
        )}
        <dl className="fs-facts">
          <dt>Name</dt>
          <dd>{job.name}</dd>
          <dt>Started</dt>
          <dd className="fs-row">
            <AgentName seat={seat} />
            <span className="fs-quiet fs-num">
              {new Date(job.startedAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
          </dd>
          {job.frames && (
            <>
              <dt>Frames</dt>
              <dd>
                <span className="fs-num">{formatRange([job.frames.start, job.frames.end])}</span>
                <span className="fs-quiet"> in </span>
                <span className="fs-mono">{job.frames.remoteDir}</span>
              </dd>
            </>
          )}
          <dt>GPU IDs</dt>
          <dd className="fs-num">{job.gpus.length > 0 ? job.gpus.join(", ") : "All it finds"}</dd>
          {running && (
            <>
              <dt>Time limit</dt>
              <dd className="fs-num">
                {formatDuration(job.limitSeconds)}
                <span className="fs-quiet">
                  {left > 0 ? `, ${formatDuration(left)} left` : ", reached"}
                </span>
              </dd>
            </>
          )}
          {!isJobOpen(job) && job.exitCode !== undefined && (
            <>
              <dt>Exit code</dt>
              <dd className="fs-num">{job.exitCode}</dd>
            </>
          )}
          <dt>Files sent</dt>
          <dd>{describeSent(job) || "None"}</dd>
          <dt>Command</dt>
          <dd className="fs-render-command">
            <code className="fs-mono">{job.command}</code>
            <CopyButton text={job.command} label="Copy command" />
          </dd>
        </dl>
        {readable && (!closing || readLog) ? (
          <JobLog job={job} />
        ) : (
          ((machineGone && job.lastLine) || (closing && readable)) && (
            <>
              <div className="fs-row">
                {job.lastLine && <span className="fs-quiet">Last saved log line</span>}
                {readable && (
                  <Button size="sm" onClick={() => setReadLog(true)}>
                    Read log from server
                  </Button>
                )}
              </div>
              {job.lastLine && <LogText log={job.lastLine} name={job.name} />}
            </>
          )
        )}
      </div>
    </>
  );
}

// ---- What can be done ------------------------------------------------------------------------

function RenderActions({
  job,
  hourlyUsd,
  machineGone = false,
  startBlocked,
  again = false,
  actions,
  onAgain,
  onPrepare,
}: Omit<DetailProps, "seat">) {
  const [files, setFiles] = useState(false);
  const [asking, setAsking] = useState<"stop" | "replace" | null>(null);
  const ids = { filmId: job.filmId, jobId: job.id };
  const keys = {
    stop: `job-stop:${job.id}`,
    sync: `job-sync:${job.id}`,
    again: `job-again:${job.id}`,
  };
  const sync = describeSync(job, machineGone);
  const total = jobFrameTotal(job);
  const running = isJobRunning(job);
  const over = !isJobOpen(job);
  const unstarted = neverStarted(job);
  /** What kept it from starting may be something to change first. */
  const prepares = unstarted && onPrepare !== undefined;
  const sent = job.sendCode || job.upload.length > 0;
  const conflicts = job.sync.conflicts;
  const picked = pickedFrames(job);
  const missing =
    total !== null && !picked && job.framesDone !== undefined && job.framesDone < total;
  const rest = job.sync.same > 0 && !(picked && job.sync.same >= picked.done);
  const repeating = actions.isPending(keys.again);
  const runAgain = async () => {
    const answer = await actions.request(keys.again, "jobs.again", ids);
    if (answer.ok) onAgain?.(job.id, answer.value.id);
  };
  const canBringBack =
    sync !== null &&
    !machineGone &&
    !unstarted &&
    job.framesDone !== 0 &&
    !["verified", "copying"].includes(job.sync.state) &&
    job.state !== "starting";
  const bringBack = (replace: boolean) =>
    void actions.request(keys.sync, "jobs.sync", { ...ids, replace });
  return (
    <>
      {sync && (
        <div className="fs-render-sync">
          <p data-tone={sync.tone}>{sync.text}</p>
          {conflicts.length > 0 && (
            <p className="fs-quiet fs-mono">
              {conflicts.slice(0, CONFLICTS_SHOWN).join(", ")}
              {conflicts.length > CONFLICTS_SHOWN &&
                ` and ${conflicts.length - CONFLICTS_SHOWN} more`}
            </p>
          )}
          {job.sync.error && <p className="fs-quiet">{job.sync.error}</p>}
        </div>
      )}
      <div className="fs-row">
        {!job.frames && !machineGone && !unstarted && (
          <Button size="sm" icon={ArrowDownToLine} onClick={() => setFiles(true)}>
            Server files
          </Button>
        )}
        {files && <JobFilesDialog job={job} actions={actions} onClose={() => setFiles(false)} />}
        {canBringBack && (
          <Button
            size="sm"
            icon={ArrowDownToLine}
            pending={actions.isPending(keys.sync)}
            onClick={() => bringBack(false)}
          >
            {rest ? "Bring back the rest" : "Bring frames back"}
          </Button>
        )}
        {conflicts.length > 0 && !machineGone && (
          <Button
            size="sm"
            pending={actions.isPending(keys.sync)}
            onClick={() => setAsking("replace")}
          >
            Use the machine's frames…
          </Button>
        )}
        {over && prepares && (
          <Button
            size="sm"
            icon={RotateCw}
            title="Opens a new job with the same command and files."
            onClick={() => onPrepare?.(job)}
          >
            Start it anew…
          </Button>
        )}
        {over && !prepares && startBlocked && <span className="fs-quiet">{startBlocked}</span>}
        {over && !prepares && !machineGone && !startBlocked && (!again || repeating) && (
          <Button
            size="sm"
            icon={RotateCw}
            title={`Sends ${sent ? "its files as they are now" : "no files"} and runs the same command again.`}
            pending={repeating}
            onClick={() => void runAgain()}
          >
            {unstarted ? "Start it again" : missing ? "Draw what is missing" : "Run it again"}
          </Button>
        )}
        {over && !prepares && again && !repeating && (
          <span className="fs-quiet">
            {job.frames ? "Another run of this render is at work." : "This job is running again."}
          </span>
        )}
        {running && !machineGone && (
          <Button
            size="sm"
            variant="danger"
            icon={Square}
            pending={actions.isPending(keys.stop)}
            onClick={() => setAsking("stop")}
          >
            {job.frames ? "Stop render…" : "Stop job…"}
          </Button>
        )}
      </div>
      {asking === "stop" && (
        <ConfirmDialog
          title={`Stop ${job.name}?`}
          message={[
            job.frames
              ? "Finished frames stay on the machine. Incomplete frames may be lost."
              : "Stopping can leave incomplete files on the machine.",
            hourlyUsd
              ? `${job.machineName} goes on costing ${formatPrice(hourlyUsd)} an hour until you end it.`
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
          confirmLabel={job.frames ? "Stop render" : "Stop job"}
          danger
          onConfirm={() => {
            setAsking(null);
            void actions.request(keys.stop, "jobs.stop", ids);
          }}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking === "replace" && (
        <ConfirmDialog
          title={`Use the machine's ${conflicts.length === 1 ? "frame" : `${formatNumber(conflicts.length)} frames`}?`}
          message={`The ${formatCount(conflicts.length, "file")} here ${conflicts.length === 1 ? "is" : "are"} not deleted. CoWork OS moves them to a folder beside the shot's folder and puts the machine's frames in their place.`}
          confirmLabel="Move mine and use the machine's"
          onConfirm={() => {
            setAsking(null);
            bringBack(true);
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  );
}

// ---- Newest frame and log --------------------------------------------------------------------

function NewestFrame({ job }: { job: StudioJob }) {
  const version = useThrottledValue(job.newestFrame ?? -1, FRAME_EVERY_MS);
  const { data, error, loading } = useStudioAnswer(
    "jobs.frame",
    job.newestFrame === undefined
      ? null
      : { filmId: job.filmId, jobId: job.id, width: PREVIEW_WIDTH },
    version,
  );
  const picture = data && "dataUrl" in data ? data : null;
  const problem = error ?? (data && "problem" in data ? data.problem : null);
  return (
    <figure className="fs-render-frame">
      <span className="fs-frame" data-empty={picture ? undefined : true}>
        {picture && <img src={picture.dataUrl} alt={`Frame ${picture.frame} of ${job.name}`} />}
        {!picture && (
          <span className={`fs-frame-note${loading ? " loading-note" : ""}`}>
            {job.newestFrame === undefined
              ? "No finished frame yet"
              : (problem ?? "Fetching the newest frame…")}
          </span>
        )}
      </span>
      {picture && <figcaption className="fs-num">Frame {picture.frame}</figcaption>}
    </figure>
  );
}

function JobLog({ job }: { job: StudioJob }) {
  const version = useThrottledValue(`${job.state}/${job.lastLine ?? ""}`, LOG_EVERY_MS);
  const { data, error, loading, reading, refresh } = useStudioAnswer(
    "jobs.log",
    job.state === "starting" ? null : { filmId: job.filmId, jobId: job.id },
    version,
  );
  if (job.state === "starting") {
    return <p className="fs-quiet">{job.lastLine || "The log begins when the command runs."}</p>;
  }
  return (
    <>
      {error && (
        <InlineError onRetry={() => void refresh()} retryLabel={reading ? "Trying…" : "Try again"}>
          The log can't be read. {error}
        </InlineError>
      )}
      {loading && <LoadingNote>Reading the log…</LoadingNote>}
      {data && <LogText log={data.log} bytes={data.bytes} name={job.name} />}
      {!data && !loading && job.lastLine && <LogText log={job.lastLine} name={job.name} />}
    </>
  );
}

/**
 * Follows the end of the log unless the person scrolled up. While they mark text in it, newer
 * lines wait: replacing the text would take the marking away.
 */
export function LogText({ log, bytes, name }: { log: string; bytes?: number; name: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const [shown, setShown] = useState(log);
  useEffect(() => {
    if (shown === log) return;
    const show = () => {
      if (!isMarked(ref.current)) setShown(log);
    };
    show();
    document.addEventListener("selectionchange", show);
    return () => document.removeEventListener("selectionchange", show);
  }, [log, shown]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [shown]);
  if (!shown.trim()) return <p className="fs-quiet">The command has written nothing yet.</p>;
  return (
    <div className="fs-log">
      <pre
        ref={ref}
        className="fs-mono"
        tabIndex={0}
        role="region"
        aria-label={`Log of ${name}`}
        onScroll={({ currentTarget }) => {
          const { scrollHeight, scrollTop, clientHeight } = currentTarget;
          atEnd.current = scrollHeight - scrollTop - clientHeight < 24;
        }}
      >
        {shown}
      </pre>
      <div className="fs-log-foot">
        <p className="fs-quiet">
          {bytes !== undefined &&
            bytes > log.length * 1.2 &&
            `The end of a log of ${formatBytes(bytes)}`}
        </p>
        <CopyButton text={log} label="Copy log" />
      </div>
    </div>
  );
}

function isMarked(element: HTMLElement | null): boolean {
  const selection = window.getSelection();
  return Boolean(
    element && selection && !selection.isCollapsed && selection.containsNode(element, true),
  );
}
