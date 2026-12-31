/**
 * "New project" asks one thing: what the person wants done. The folder, the name, the model and
 * the kind are chosen for them; "Options" shows and changes them. Someone who wants to fill in
 * everything goes on from there to NewFilmDialog ("Set it up myself").
 */
import { useId, useState } from "react";
import {
  STUDIO_LIMITS,
  STUDIO_PROFILES,
  type StudioProject,
  type StudioProjectKind,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { useFullAccessConfirmation } from "../FullAccessConfirmationDialog";
import type { SettingsTarget } from "../SettingsNav/settings-pages";
import {
  defaultLeadSource,
  defaultModel,
  leadSources,
  localSources,
  NEW_RUNTIME,
  pickedRuntime,
  providerTypeOf,
} from "./agent-runtime";
import type { ProjectFolder } from "./NewFilmDialog";
import { Button, Dialog, InlineError, LoadingNote } from "./primitives";
import { LEAD_KEY, START_KEY, startProject } from "./start-project";
import { useAgentSources, useProviderModels } from "./use-agent-sources";
import { useDialogActive, useFreshStart } from "./use-answer";
import { useSeatAccess } from "./use-seat-access";
import "./crew.css";

const PICK_KEY = "project-folder";
const MODELS: SettingsTarget = { tab: "aimodels", sub: "llm" };

const QUESTION = "What do you want to get done?";
const KINDS = Object.keys(STUDIO_PROFILES) as StudioProjectKind[];

export interface ProjectPlan {
  goal: string;
  kind: StudioProjectKind;
  folder: ProjectFolder | null;
}

/** What was typed before a visit to Settings to connect a model. Coming back opens it again. */
let unfinished: ProjectPlan | null = null;

export const hasUnfinishedProject = (): boolean => unfinished !== null;
export const keepUnfinishedProject = (plan: ProjectPlan): void => {
  unfinished = plan;
};
export const forgetUnfinishedProject = (): void => {
  unfinished = null;
};

export function NewProjectDialog({
  initialFolder,
  actions,
  openSettings,
  onManual,
  onClose,
  onDone,
}: {
  initialFolder?: ProjectFolder;
  actions: StudioActions;
  openSettings: (target: SettingsTarget) => void;
  /** Goes on with the form that asks for everything. */
  onManual: (plan: ProjectPlan) => void;
  onClose: () => void;
  /** The project is there; without an agent its crew is the next thing to look at. */
  onDone: (projectId: string, hasAgent: boolean) => void;
}) {
  const [start] = useState(unfinished);
  const leave = (then: () => void) => {
    forgetUnfinishedProject();
    then();
  };
  const [goal, setGoal] = useState(start?.goal ?? "");
  const [kind, setKind] = useState<StudioProjectKind>(start?.kind ?? "general");
  const [folder, setFolder] = useState<ProjectFolder | null>(
    start ? start.folder : (initialFolder ?? null),
  );
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [options, setOptions] = useState(false);
  const optionsId = useId();
  /** Made already, but its agent could not be added. */
  const [made, setMade] = useState<StudioProject | null>(null);

  const active = useDialogActive();
  useFreshStart(actions, START_KEY);
  useFreshStart(actions, LEAD_KEY);
  useFreshStart(actions, PICK_KEY);

  const sources = useAgentSources();
  const ready = leadSources(sources);
  const source = sourceId
    ? ready.find((entry) => entry.id === sourceId)
    : defaultLeadSource(sources);
  const type = providerTypeOf(source ?? undefined);
  const models = useProviderModels(type);
  const picked = source
    ? pickedRuntime(
        { ...NEW_RUNTIME, source: source.id },
        { sources, accounts: [], models: models.models },
      )
    : null;
  const runtime = picked?.runtime ?? null;
  const access = useSeatAccess(runtime, null);
  const fullAccess = useFullAccessConfirmation();
  const model = type && models.models ? defaultModel(type, models.models, sources.providers) : null;
  const modelName = model && (model.displayName || model.key);

  const none = source === null;
  const ownAgent = localSources(sources).find(
    (entry) => !entry.problem && entry.id.startsWith("agent:"),
  );
  const noModels = models.models && picked?.runtime === null ? picked.problem : null;
  const leadProblem = source ? (models.error ?? noModels ?? access.problem) : null;
  const pending = actions.isPending(START_KEY) || actions.isPending(LEAD_KEY);
  const problem = [START_KEY, LEAD_KEY, PICK_KEY].map(actions.errorOf).find(Boolean);
  const empty = goal.trim() === "";
  /** Nothing can work on it yet, so connecting a model is the one thing to do. */
  const connect = none && !ownAgent && !made;
  const folderName = folder && (folder.folder || folder.workspaceName);

  const pick = async () => {
    const answer = await actions.request(PICK_KEY, "films.pickFolder", {});
    if (active.current && answer.ok && answer.value) setFolder(answer.value);
  };
  const close = () => leave(() => (made ? onDone(made.id, false) : onClose()));
  const run = async () => {
    const lead = runtime
      ? { runtime, ...(access.profileId ? { accessProfileId: access.profileId } : {}) }
      : null;
    const plan = { goal, kind, folder, lead };
    const { project, done } = await startProject(actions, plan, made, () => active.current);
    if (!active.current || !project) return;
    if (done) leave(() => onDone(project.id, lead !== null));
    else setMade(project);
  };
  const submit = () => {
    if (pending) return;
    if (connect) {
      keepUnfinishedProject({ goal, kind, folder });
      openSettings(MODELS);
    } else if (empty) return;
    else if (none) void run();
    else if (runtime && !leadProblem) fullAccess.request(access.isFull, () => void run());
  };

  return (
    <>
      <Dialog
        title={QUESTION}
        dirty={!made && !empty}
        onClose={close}
        onSubmit={submit}
        footer={
          <>
            {made ? (
              <Button className="fs-footer-start" onClick={close}>
                Open without an agent
              </Button>
            ) : (
              <Button
                className="fs-footer-start"
                variant="plain"
                aria-expanded={options}
                aria-controls={optionsId}
                onClick={() => setOptions(!options)}
              >
                Options
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              pending={pending}
              disabled={!connect && (empty || (!none && (!runtime || !!leadProblem)))}
            >
              {made ? "Try again" : connect ? "Connect a model" : none ? "Create project" : "Start"}
            </Button>
          </>
        }
      >
        <textarea
          className="fs-input"
          aria-label={QUESTION}
          rows={4}
          autoFocus
          disabled={!!made}
          value={goal}
          maxLength={STUDIO_LIMITS.brief}
          placeholder="Plan our product launch in March, with a checklist and a draft announcement."
          onChange={(event) => setGoal(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
            event.preventDefault();
            submit();
          }}
        />
        {folderName && !options && <p className="fs-quiet fs-truncate">In {folderName}</p>}
        {!made && (
          <div id={optionsId} className="fs-start-options" hidden={!options}>
            <div className="fs-start-option">
              <span>Folder</span>
              <span className="fs-truncate">{folderName ?? "New folder"}</span>
              {folder && !initialFolder && (
                <Button size="sm" variant="plain" onClick={() => setFolder(null)}>
                  Use a new one
                </Button>
              )}
              <Button size="sm" pending={actions.isPending(PICK_KEY)} onClick={() => void pick()}>
                Choose…
              </Button>
            </div>
            {source && (
              <div className="fs-start-option">
                <span>Model</span>
                {ready.length > 1 ? (
                  <select
                    className="fs-input"
                    aria-label="Model"
                    value={source.id}
                    onChange={(event) => setSourceId(event.target.value)}
                  >
                    {ready.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                        {entry.id === source.id && modelName && ` · ${modelName}`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="fs-truncate">
                    {source.name}
                    {modelName && ` · ${modelName}`}
                  </span>
                )}
              </div>
            )}
            <div className="fs-start-option">
              <span>Type</span>
              <select
                className="fs-input"
                aria-label="Type"
                value={kind}
                onChange={(event) => setKind(event.target.value as StudioProjectKind)}
              >
                {KINDS.map((entry) => (
                  <option key={entry} value={entry}>
                    {STUDIO_PROFILES[entry].label}
                  </option>
                ))}
              </select>
            </div>
            <Button
              size="sm"
              variant="plain"
              disabled={pending}
              onClick={() => leave(() => onManual({ goal: goal.trim(), kind, folder }))}
            >
              Set it up myself
            </Button>
          </div>
        )}
        {source === undefined &&
          (sources.error ? (
            <InlineError onRetry={sources.retry}>{sources.error}</InlineError>
          ) : (
            !empty && <LoadingNote>Looking for your models…</LoadingNote>
          ))}
        {connect && <p className="fs-quiet">An agent needs a model to work with.</p>}
        {none && ownAgent && !made && (
          <p className="fs-quiet">
            {ownAgent.name} needs your yes to Full access. You add it in the next step.
          </p>
        )}
        {leadProblem && (
          <InlineError onRetry={models.error ? models.retry : undefined}>{leadProblem}</InlineError>
        )}
        {made && <p className="fs-quiet">{made.name} is ready, but its agent couldn't start.</p>}
        {problem && <InlineError>{problem}</InlineError>}
      </Dialog>
      {fullAccess.dialog}
    </>
  );
}
