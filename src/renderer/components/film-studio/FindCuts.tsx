/** Videos in the film's folder that are no cuts yet, to be added with check marks. */
import { useMemo, useState } from "react";
import type { StudioCut } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { formatBytes } from "./format";
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  InlineError,
  LoadingNote,
  RelativeTime,
} from "./primitives";
import { useFreshStart, useStudioAnswer } from "./use-answer";

/** What cuts.addPaths takes at once. */
const MOST = 60;

export function FindCutsDialog({
  filmId,
  cuts,
  actions,
  onClose,
}: {
  filmId: string;
  cuts: readonly StudioCut[];
  actions: StudioActions;
  onClose: () => void;
}) {
  const { data, error, loading, refresh } = useStudioAnswer("cuts.detect", { filmId });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const key = `cuts-found:${filmId}`;
  useFreshStart(actions, key);
  const added = useMemo(() => new Set(cuts.map((cut) => cut.path)), [cuts]);
  const files = useMemo(
    () => [...(data ?? [])].sort((a, b) => b.modifiedAt - a.modifiedAt),
    [data],
  );
  const paths = files
    .map((file) => file.path)
    .filter((path) => chosen.has(path) && !added.has(path));
  const problem = actions.errorOf(key);
  const add = async () => {
    if (paths.length === 0) return;
    const answer = await actions.request(key, "cuts.addPaths", {
      filmId,
      paths: paths.slice(0, MOST),
      shotId: null,
    });
    if (answer.ok) onClose();
  };
  return (
    <Dialog
      title="Videos in the film's folder"
      description="Files stay where they are."
      onClose={onClose}
      onSubmit={() => void add()}
      footer={
        <>
          <Button onClick={onClose}>{paths.length > 0 ? "Cancel" : "Close"}</Button>
          {paths.length > 0 && (
            <Button type="submit" variant="primary" pending={actions.isPending(key)}>
              Add {formatCount(Math.min(paths.length, MOST), "cut")}
            </Button>
          )}
        </>
      }
    >
      {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
      {loading && <LoadingNote>Looking for videos…</LoadingNote>}
      {data?.length === 0 && (
        <EmptyState title="No videos yet">
          CoWork OS looks for video files in the film's folder.
        </EmptyState>
      )}
      {files.length > 0 && (
        <ul className="fs-list fs-found" aria-label="Videos">
          {files.map((file) => {
            const known = added.has(file.path);
            const name = file.path.split("/").at(-1) ?? file.path;
            return (
              <li key={file.path}>
                <Checkbox
                  checked={known || chosen.has(file.path)}
                  disabled={known}
                  onChange={(on) => {
                    const next = new Set(chosen);
                    if (on) next.add(file.path);
                    else next.delete(file.path);
                    setChosen(next);
                  }}
                >
                  <strong className="fs-truncate">{name}</strong>
                  <span className="fs-num">{formatBytes(file.bytes)}</span>
                  <small className="fs-truncate" title={file.path}>
                    {file.path}
                  </small>
                  <small>{known ? "In the list" : <RelativeTime at={file.modifiedAt} />}</small>
                </Checkbox>
              </li>
            );
          })}
        </ul>
      )}
      {paths.length > MOST && (
        <p className="fs-quiet">At most {MOST} are added at once; add the others after that.</p>
      )}
      {problem && <InlineError>{problem}</InlineError>}
    </Dialog>
  );
}
