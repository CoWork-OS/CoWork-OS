/**
 * The film's code and notes between this computer and an agent's server: send them there, or
 * bring back what changed. Nothing here is replaced before the person says so for those files.
 * Frames are not part of it; they are copied with their render job.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Upload } from "lucide-react";
import type {
  StudioPullResult,
  StudioRemoteFile,
  StudioRemoteFiles,
  StudioSeat,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { ConfirmDialog } from "../ConfirmDialog";
import { formatBytes } from "./format";
import {
  Button,
  Checkbox,
  Chip,
  Dialog,
  EmptyState,
  Field,
  InlineError,
  LoadingNote,
  Segmented,
} from "./primitives";
import "./crew.css";

export interface ServerFilesDialogProps {
  filmId: string;
  /** An agent on a server. */
  seat: StudioSeat;
  project?: boolean;
  folder?: string;
  actions: StudioActions;
  onClose: () => void;
}

/** What one direction puts into the dialog, which stays the same for both. */
interface Side {
  body: ReactNode;
  footer: ReactNode;
  submit: () => void;
}

export function ServerFilesDialog(props: ServerFilesDialogProps) {
  const { seat, onClose } = props;
  const [direction, setDirection] = useState<"send" | "fetch">("send");
  const [asking, setAsking] = useState<{ paths: string[]; replace: () => void } | null>(null);
  const send = useSendSide(props);
  const fetch = useFetchSide(props, direction === "fetch", (paths, replace) =>
    setAsking({ paths, replace }),
  );
  const side = direction === "send" ? send : fetch;
  return (
    <>
      <Dialog
        title={`Files of @${seat.handle}`}
        description={[seat.runtimeLabel, props.folder].filter(Boolean).join(" · ")}
        onClose={onClose}
        onSubmit={side.submit}
        footer={side.footer}
      >
        <Segmented
          label="Direction"
          value={direction}
          options={[
            { value: "send", label: "Send to the server", icon: Upload },
            { value: "fetch", label: "Bring back changes", icon: Download },
          ]}
          onChange={setDirection}
        />
        {side.body}
      </Dialog>
      {asking && (
        <ConfirmDialog
          title={`Replace ${formatCount(asking.paths.length, "file")} on this computer?`}
          message="Your own changes in them are lost. The server's copies take their place."
          confirmLabel="Replace"
          danger
          onConfirm={() => {
            setAsking(null);
            asking.replace();
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  );
}

const asPaths = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

function useSendSide({ filmId, seat, actions, onClose, project }: ServerFilesDialogProps): Side {
  const [only, setOnly] = useState("");
  const [sent, setSent] = useState<{ files: number; bytes: number; skipped: string[] } | null>(
    null,
  );
  const key = `seat-push:${seat.id}`;
  const error = actions.errorOf(key);
  const paths = asPaths(only);
  const send = async () => {
    if (project && !paths.length) return;
    setSent(null);
    const answer = await actions.request(key, "seats.pushFiles", {
      filmId,
      seatId: seat.id,
      paths,
    });
    if (answer.ok) setSent(answer.value);
  };
  return {
    submit: () => void send(),
    footer: (
      <>
        <Button onClick={onClose}>Close</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={project && !paths.length}
          pending={actions.isPending(key)}
        >
          {paths.length > 0
            ? `Send ${formatCount(paths.length, "path")}`
            : project
              ? "Send selected paths"
              : "Send film code"}
        </Button>
      </>
    ),
    body: (
      <>
        <p className="fs-quiet">
          {project
            ? "Pick files or folders explicitly. Folders send supported text files up to 5 MiB. Select other files individually. Private names and files changed on the server are skipped."
            : "Copies code, notes and other text files up to 5 MB. Folder uploads skip names that suggest keys. Files changed on the server stay as they are."}
        </p>
        <Field
          label={project ? "Project paths" : "Only these"}
          optional={!project}
          hint={
            project
              ? "One path per line relative to the project folder."
              : "One path per line. Naming a file can include it even if its name suggests a key. Leave blank for the film's code."
          }
        >
          {(control) => (
            <textarea
              {...control}
              className="fs-input fs-mono"
              rows={3}
              spellCheck={false}
              placeholder={project ? "notes.md" : "src/scene.py"}
              value={only}
              onChange={(event) => setOnly(event.target.value)}
            />
          )}
        </Field>
        {sent && (
          <div role="status">
            <p>
              {sent.files > 0
                ? `Sent ${formatCount(sent.files, "file")}, ${formatBytes(sent.bytes)}.`
                : sent.skipped.length > 0
                  ? "No file was sent."
                  : "No new or changed files to send."}
            </p>
            <PathList title="Not sent" paths={sent.skipped} />
          </div>
        )}
        {error && <InlineError onDismiss={() => actions.clearError(key)}>{error}</InlineError>}
      </>
    ),
  };
}

const CHANGE: Record<StudioRemoteFile["change"], string> = {
  new: "New",
  changed: "Changed",
  both: "Changed on both sides",
};

type JobFilesProps = {
  job: import("../../../shared/studio").StudioJob;
  actions: StudioActions;
  onClose: () => void;
};
export function JobFilesDialog(props: JobFilesProps) {
  const [replace, setReplace] = useState<{ paths: string[]; run: () => void } | null>(null);
  const side = useFetchSide(props, true, (paths, run) => setReplace({ paths, run }));
  return (
    <>
      <Dialog
        title="Server files"
        description={
          "Changed files in the shared project folder on " +
          props.job.machineName +
          ". These may include work from other jobs and agents. Select the files to retrieve."
        }
        onClose={props.onClose}
        onSubmit={side.submit}
        footer={side.footer}
      >
        {side.body}
      </Dialog>
      {replace && (
        <ConfirmDialog
          title={"Replace " + formatCount(replace.paths.length, "file") + " on this computer?"}
          message="Your local edits to the selected conflicting files will be lost."
          danger
          confirmLabel="Replace"
          onCancel={() => setReplace(null)}
          onConfirm={() => {
            setReplace(null);
            replace.run();
          }}
        />
      )}
    </>
  );
}

function useFetchSide(
  source: ServerFilesDialogProps | JobFilesProps,
  shown: boolean,
  /** Asks the person before files here are replaced. */
  askToReplace: (paths: string[], replace: () => void) => void,
): Side {
  const [listed, setListed] = useState<StudioRemoteFiles | null>(null);
  const files = listed?.files ?? null;
  const more = listed?.more ?? 0;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<StudioPullResult | null>(null);
  const { actions, onClose } = source;
  const job = "job" in source;
  const prefix = job ? "job" : "seat";
  const id = job ? source.job.id : source.seat.id;
  const listKey = prefix + "-files:" + id;
  const pullKey = prefix + "-pull:" + id;
  const listError = actions.errorOf(listKey);
  const pullError = actions.errorOf(pullKey);
  const listing = actions.isPending(listKey);
  const pulling = actions.isPending(pullKey);

  const list = async () => {
    setResult(null);
    const answer = job
      ? await actions.request(listKey, "jobs.remoteFiles", {
          projectId: source.job.filmId,
          jobId: id,
        })
      : await actions.request(listKey, "seats.remoteFiles", { filmId: source.filmId, seatId: id });
    if (!answer.ok) return;
    setListed(answer.value);
    // What changed here too is picked by hand.
    setPicked(
      job || source.project
        ? new Set()
        : new Set(answer.value.files.filter((f) => f.change !== "both").map((f) => f.path)),
    );
  };
  const pull = async (paths: string[], reviewId?: string) => {
    setResult(null);
    const selection = { paths, replace: !!reviewId, ...(reviewId ? { reviewId } : {}) };
    const answer = job
      ? await actions.request(pullKey, "jobs.pullFiles", {
          projectId: source.job.filmId,
          jobId: id,
          ...selection,
        })
      : await actions.request(pullKey, "seats.pullFiles", {
          filmId: source.filmId,
          seatId: id,
          ...selection,
        });
    if (!answer.ok) {
      if (reviewId) await list();
      return;
    }
    await list();
    setResult(answer.value);
  };
  const first = useRef(list);
  useEffect(() => {
    if (shown) void first.current();
  }, [shown]);

  const conflicts = result?.conflicts ?? [];
  const all = files !== null && files.length > 0 && picked.size === files.length;
  return {
    submit: () => {
      if (picked.size > 0) void pull([...picked]);
    },
    footer: (
      <>
        <Button className="fs-footer-start" pending={listing} onClick={() => void list()}>
          Look again
        </Button>
        <Button onClick={onClose}>Close</Button>
        <Button type="submit" variant="primary" disabled={picked.size === 0} pending={pulling}>
          {picked.size === 0 ? "Bring back" : `Bring back ${formatCount(picked.size, "file")}`}
        </Button>
      </>
    ),
    body: (
      <>
        {listError && <InlineError onRetry={() => void list()}>{listError}</InlineError>}
        {files === null && !listError && <LoadingNote>Comparing with the server…</LoadingNote>}
        {files?.length === 0 && (
          <EmptyState title="Nothing to bring back">
            No newer files were found among the supported formats.
          </EmptyState>
        )}
        {files !== null && files.length > 0 && (
          <div className="fs-files">
            <AllFiles
              count={files.length}
              more={more}
              both={files.some(({ change }) => change === "both")}
              checked={all}
              onChange={(checked) =>
                setPicked(new Set(checked ? files.map((file) => file.path) : []))
              }
            />
            <ul className="fs-list" aria-label="Files that differ">
              {files.map((file) => (
                <li key={file.path}>
                  <Checkbox
                    checked={picked.has(file.path)}
                    onChange={(checked) =>
                      setPicked((current) => {
                        const next = new Set(current);
                        if (checked) next.add(file.path);
                        else next.delete(file.path);
                        return next;
                      })
                    }
                  >
                    <span className="fs-mono">{file.path}</span>
                  </Checkbox>
                  <Chip tone={file.change === "both" ? "attention" : "neutral"}>
                    {CHANGE[file.change]}
                  </Chip>
                  <span className="fs-quiet fs-num">{formatBytes(file.bytes)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {result && (
          <div role="status">
            <p>Brought back {formatCount(result.files, "file")}.</p>
            {!!result.incomplete?.length && (
              <PathList
                title="Could not retrieve these files. Check the server before ending the machine."
                paths={result.incomplete}
              />
            )}
            {conflicts.length > 0 && (
              <>
                <PathList title="Changed here too, so nothing was replaced" paths={conflicts} />
                {result.reviewId ? (
                  <Button
                    size="sm"
                    variant="danger"
                    pending={pulling}
                    onClick={() =>
                      askToReplace(conflicts, () => void pull(conflicts, result.reviewId))
                    }
                  >
                    Replace {formatCount(conflicts.length, "file")} here…
                  </Button>
                ) : (
                  <p>
                    Files changed during transfer. Select the files again to compare both copies.
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {pullError && (
          <InlineError onDismiss={() => actions.clearError(pullKey)}>{pullError}</InlineError>
        )}
      </>
    ),
  };
}

/** The check mark for the whole list, which may not hold every file that differs. */
export function AllFiles({
  count,
  more,
  both = false,
  checked,
  onChange,
}: {
  count: number;
  more: number;
  /** Some of the files here were changed on both sides, so they stay until they are replaced. */
  both?: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <>
      <Checkbox checked={checked} onChange={onChange}>
        {more > 0 ? "The first" : "All"} {formatCount(count, "file")}
      </Checkbox>
      {more > 0 && (
        <p className="fs-quiet">
          {formatCount(more, "more file")} {more === 1 ? "differs" : "differ"} on the server. Bring
          these back first, then look again for the rest.
          {both && " Files changed on both sides stay in this list until you replace them here."}
        </p>
      )}
    </>
  );
}

const PATHS_SHOWN = 12;

function PathList({ title, paths }: { title: string; paths: readonly string[] }) {
  if (paths.length === 0) return null;
  const more = paths.length - PATHS_SHOWN;
  return (
    <>
      <p className="fs-quiet">{title}</p>
      <ul className="fs-paths fs-mono">
        {paths.slice(0, PATHS_SHOWN).map((path) => (
          <li key={path}>{path}</li>
        ))}
        {more > 0 && <li>and {more} more</li>}
      </ul>
    </>
  );
}
