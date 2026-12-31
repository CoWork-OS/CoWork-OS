/**
 * Makes a film out of a folder, or edits one (`film`).
 *
 * New: 1. folder, name, picture size, frames per second, brief; 2. the shots found in the folder.
 * The film exists after step 1, so closing step 2 opens it without shots instead of losing it.
 */
import { useState } from "react";
import { FolderOpen } from "lucide-react";
import {
  STUDIO_LIMITS,
  STUDIO_PROFILES,
  isFilmProject,
  type StudioFilm,
  type StudioProject,
  type StudioProjectKind,
  type StudioProjectInput,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { projectNameFrom } from "./start-project";
import { addFoundShots, FoundShots, useFoundShots } from "./FindShots";
import { Button, Dialog, Field, InlineError, Segmented } from "./primitives";
import { useDialogActive, useFocusProblem, useFreshStart } from "./use-answer";

const SIZES = {
  wide: { label: "16:9", width: 1920, height: 1080 },
  tall: { label: "9:16", width: 1080, height: 1920 },
  uhd: { label: "4K", width: 3840, height: 2160 },
} as const;
type SizeId = keyof typeof SIZES | "own";

const MAX_SIDE = 16_384;
const MAX_FPS = 240;

function sizeOf(film: Pick<StudioFilm, "width" | "height">): SizeId {
  const ids = Object.keys(SIZES) as Array<keyof typeof SIZES>;
  return (
    ids.find((id) => SIZES[id].width === film.width && SIZES[id].height === film.height) ?? "own"
  );
}

/** A whole number from a text field, or null when it is none or outside the range. */
export function wholeNumber(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

export interface ProjectFolder {
  workspaceId: string;
  workspaceName: string;
  folder: string;
}

const NO_SHOTS: [] = [];

export function NewFilmDialog({
  film,
  projectMode = false,
  initialFolder,
  initialKind,
  initialBrief,
  actions,
  onClose,
  onDone,
}: {
  /** Edits this film instead of making a new one. */
  film?: StudioProject & { workspaceName?: string };
  projectMode?: boolean;
  initialFolder?: ProjectFolder;
  /** Carried over from NewProjectDialog, together with the folder. */
  initialKind?: StudioProjectKind;
  initialBrief?: string;
  actions: StudioActions;
  /** Closed without a new film. */
  onClose: () => void;
  /** The film is saved; for a new one, open it. */
  onDone: (filmId: string) => void;
}) {
  const [created, setCreated] = useState<StudioFilm | null>(null);
  if (created) return <FoundStep film={created} actions={actions} onDone={onDone} />;
  return (
    <FilmForm
      film={film}
      projectMode={projectMode}
      initialFolder={initialFolder}
      initialKind={initialKind}
      initialBrief={initialBrief}
      actions={actions}
      onClose={onClose}
      onSaved={(saved) => (film || !isFilmProject(saved) ? onDone(saved.id) : setCreated(saved))}
    />
  );
}

function FilmForm({
  film,
  projectMode,
  initialFolder,
  initialKind = projectMode ? "general" : "film",
  initialBrief = "",
  actions,
  onClose,
  onSaved,
}: {
  film?: StudioProject & { workspaceName?: string };
  projectMode?: boolean;
  initialFolder?: ProjectFolder;
  initialKind?: StudioProjectKind;
  initialBrief?: string;
  actions: StudioActions;
  onClose: () => void;
  onSaved: (film: StudioProject) => void;
}) {
  // A refresh while editing must not replace the version these fields came from.
  const [original] = useState(() =>
    film ? { id: film.id, expectedUpdatedAt: film.updatedAt } : undefined,
  );
  const [kind, setKind] = useState<StudioProjectKind>(film ? (film.kind ?? "film") : initialKind);
  const movie = kind === "film";
  const media = film && isFilmProject(film) ? film : undefined;
  const [folder, setFolder] = useState<ProjectFolder | null>(
    film
      ? {
          workspaceId: film.workspaceId,
          workspaceName: film.workspaceName ?? "",
          folder: film.folder,
        }
      : (initialFolder ?? null),
  );
  const [name, setName] = useState(
    film?.name ??
      (initialFolder
        ? initialFolder.folder.split("/").at(-1) || initialFolder.workspaceName
        : projectNameFrom(initialBrief)),
  );
  const [nameTyped, setNameTyped] = useState(Boolean(film));
  const [size, setSize] = useState<SizeId>(media ? sizeOf(media) : "wide");
  const [width, setWidth] = useState(String(media?.width ?? 1920));
  const [height, setHeight] = useState(String(media?.height ?? 1080));
  const [fps, setFps] = useState(String(media?.fps ?? 24));
  const [brief, setBrief] = useState(film?.brief ?? initialBrief);
  const [checked, setChecked] = useState(false);

  const active = useDialogActive();
  const saveKey = `film-save:${film?.id ?? "new"}`;
  const pickKey = "film-folder";
  useFreshStart(actions, saveKey);
  useFreshStart(actions, pickKey);
  const showProblem = useFocusProblem();
  const typed = [
    kind,
    folder?.workspaceId,
    folder?.folder,
    name,
    size,
    width,
    height,
    fps,
    brief,
  ].join("\n");
  const [atFirst] = useState(typed);
  const problem = actions.errorOf(saveKey) ?? actions.errorOf(pickKey);
  const sides =
    size === "own"
      ? { width: wholeNumber(width, 16, MAX_SIDE), height: wholeNumber(height, 16, MAX_SIDE) }
      : SIZES[size];
  const rate = wholeNumber(fps, 1, MAX_FPS);
  const errors = {
    folder: folder ? null : "Choose a project folder first.",
    name: name.trim() ? null : "Give the project a name.",
    width: sides.width ? null : `Use whole pixels from 16 to ${MAX_SIDE}.`,
    height: sides.height ? null : `Use whole pixels from 16 to ${MAX_SIDE}.`,
    fps: rate ? null : `Use a whole number from 1 to ${MAX_FPS}.`,
  };

  const pick = async () => {
    const answer = await actions.request(pickKey, "films.pickFolder", {});
    if (!answer.ok || !answer.value) return;
    setFolder(answer.value);
    if (!nameTyped) setName(answer.value.suggestedName.slice(0, STUDIO_LIMITS.name));
  };

  const save = async () => {
    setChecked(true);
    if (!folder || !name.trim()) {
      showProblem();
      return;
    }
    const common = {
      ...original,
      workspaceId: folder.workspaceId,
      folder: folder.folder,
      name: name.trim(),
      brief: brief.trim(),
    };
    let input: StudioProjectInput;
    if (kind === "film") {
      if (!rate || !sides.width || !sides.height) {
        showProblem();
        return;
      }
      input = { ...common, kind, fps: rate, width: sides.width, height: sides.height };
    } else input = { ...common, kind };
    const answer = await actions.request(saveKey, "projects.save", input);
    if (answer.ok && active.current) onSaved(answer.value);
  };

  return (
    <Dialog
      title={
        film ? (movie ? "Edit film" : "Edit project") : projectMode ? "New project" : "New film"
      }
      description={film ? undefined : "Use an existing folder. Your files stay where they are."}
      dirty={typed !== atFirst || initialBrief !== ""}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" pending={actions.isPending(saveKey)}>
            {film ? "Save" : movie ? "Make film" : "Create project"}
          </Button>
        </>
      }
    >
      {projectMode && !film && (
        <div className="fs-field">
          <span className="fs-field-label">Project type</span>
          <Segmented<StudioProjectKind>
            label="Project type"
            value={kind}
            onChange={setKind}
            options={(Object.keys(STUDIO_PROFILES) as StudioProjectKind[]).map((value) => ({
              value,
              label: STUDIO_PROFILES[value].label,
            }))}
          />
          <p className="fs-field-note">{STUDIO_PROFILES[kind].description}</p>
        </div>
      )}
      <div className="fs-field">
        <div className="fs-folder-pick">
          <div>
            {folder ? (
              <>
                <div className="fs-truncate">{folder.folder || "The whole folder"}</div>
                <div className="fs-quiet fs-truncate">{folder.workspaceName}</div>
              </>
            ) : (
              <span className="fs-quiet">No folder chosen</span>
            )}
          </div>
          {!film && (
            <Button
              icon={FolderOpen}
              variant={folder ? "quiet" : "primary"}
              autoFocus
              data-invalid={(checked && errors.folder) || undefined}
              pending={actions.isPending(pickKey)}
              onClick={() => void pick()}
            >
              {folder ? "Change" : "Choose folder"}
            </Button>
          )}
        </div>
        {checked && errors.folder && (
          <p className="fs-field-note" data-error="true" role="alert">
            {errors.folder}
          </p>
        )}
      </div>
      <Field label="Name" error={checked ? errors.name : null}>
        {(control) => (
          <input
            {...control}
            className="fs-input"
            value={name}
            maxLength={STUDIO_LIMITS.name}
            autoFocus={Boolean(film)}
            onChange={(event) => {
              setName(event.target.value);
              setNameTyped(true);
            }}
          />
        )}
      </Field>
      {movie && (
        <>
          <div className="fs-row" style={{ gap: "18px 24px", alignItems: "flex-end" }}>
            <div className="fs-field">
              <span className="fs-field-label">Picture</span>
              <Segmented<SizeId>
                label="Picture size"
                value={size}
                onChange={setSize}
                options={[
                  ...(Object.keys(SIZES) as Array<keyof typeof SIZES>).map((id) => ({
                    value: id,
                    label: SIZES[id].label,
                  })),
                  { value: "own", label: "Own size" },
                ]}
              />
            </div>
            <Field
              label="Frames per second"
              className="fs-field-fps"
              error={checked ? errors.fps : null}
            >
              {(control) => (
                <input
                  {...control}
                  className="fs-input fs-num"
                  inputMode="numeric"
                  value={fps}
                  onChange={(event) => setFps(event.target.value)}
                />
              )}
            </Field>
          </div>
          {size === "own" ? (
            <div className="fs-form-columns">
              <Field label="Width" error={checked ? errors.width : null}>
                {(control) => (
                  <input
                    {...control}
                    className="fs-input fs-num"
                    inputMode="numeric"
                    value={width}
                    onChange={(event) => setWidth(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Height" error={checked ? errors.height : null}>
                {(control) => (
                  <input
                    {...control}
                    className="fs-input fs-num"
                    inputMode="numeric"
                    value={height}
                    onChange={(event) => setHeight(event.target.value)}
                  />
                )}
              </Field>
            </div>
          ) : (
            <p className="fs-quiet fs-num">
              {SIZES[size].width} × {SIZES[size].height} pixels
            </p>
          )}
        </>
      )}
      <Field label="Brief" optional hint={STUDIO_PROFILES[kind].brief + " Every agent reads it."}>
        {(control) => (
          <textarea
            {...control}
            className="fs-input"
            rows={4}
            value={brief}
            maxLength={STUDIO_LIMITS.brief}
            onChange={(event) => setBrief(event.target.value)}
          />
        )}
      </Field>
      {problem && <InlineError>{problem}</InlineError>}
    </Dialog>
  );
}

function FoundStep({
  film,
  actions,
  onDone,
}: {
  film: StudioFilm;
  actions: StudioActions;
  onDone: (filmId: string) => void;
}) {
  const active = useDialogActive();
  const state = useFoundShots(film.id, NO_SHOTS);
  const key = `shots-add:${film.id}`;
  useFreshStart(actions, key);
  const error = actions.errorOf(key);
  const count = state.chosen.size;
  const found = state.found?.length ?? 0;
  const open = () => onDone(film.id);
  return (
    <Dialog
      title={found ? `Found ${formatCount(found, "shot")}` : film.name}
      description={
        found ? "Choose the folders that belong to the film. You can add others later." : undefined
      }
      onClose={open}
      onSubmit={() => {
        void addFoundShots(actions, film.id, state, NO_SHOTS).then((added) => {
          if (added && active.current) open();
        });
      }}
      footer={
        <>
          {count > 0 && <Button onClick={open}>Open without shots</Button>}
          <Button type="submit" variant="primary" pending={actions.isPending(key)}>
            {count > 0 ? `Add ${formatCount(count, "shot")}` : "Open film"}
          </Button>
        </>
      }
    >
      <FoundShots state={state} shots={NO_SHOTS} />
      {error && <InlineError>{error}</InlineError>}
    </Dialog>
  );
}
