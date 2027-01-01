import { useEffect, useRef, useState } from "react";
import type { LocalModelsState, LocalModelView } from "../../shared/local-models";
import { leaveOwnAgents } from "../components/Onboarding/first-task-access";
import { hasHostMethods } from "../host/browser-capabilities";
import { ipcErrorMessage } from "../utils/ipc-error-message";

export const localModelsAvailable = (): boolean =>
  hasHostMethods("getLocalModels", "setUpLocalModel", "onLocalModelsChanged");

/** Whether a model just became the one new sessions use, or stopped being it. */
export function selectionChanged(
  before: LocalModelsState | null,
  after: LocalModelsState,
): boolean {
  if (!before) return false;
  // Set up again counts too, for example after another model was picked elsewhere.
  return before.selectedId !== after.selectedId || wasJustSetUp(before, after);
}

/** Whether the person's click on a model is what selected it, and not a choice in another menu. */
export function wasJustSetUp(before: LocalModelsState | null, after: LocalModelsState): boolean {
  // Counted, because a model that is in memory already is ready before this window hears of it.
  return before !== null && after.setUps > before.setUps;
}

/** The model the first line is about: the one being worked on, in use, here, or recommended. */
export function modelInFocus(state: LocalModelsState): LocalModelView | null {
  const { models, selectedId, recommendedId } = state;
  return (
    models.find((model) => ["downloading", "checking", "starting"].includes(model.step)) ??
    models.find((model) => model.id === selectedId) ??
    models.find((model) => model.error || model.step === "paused") ??
    models.find((model) => model.step === "ready") ??
    models.find((model) => model.id === recommendedId) ??
    null
  );
}

/** Calls back after every change of the model new sessions use, wherever the person is by then. */
export function useLocalModelSelection(onChanged: (selectedId: string | null) => void): void {
  const latest = useRef(onChanged);
  latest.current = onChanged;
  useEffect(() => {
    if (!localModelsAvailable()) return;
    let before: LocalModelsState | null = null;
    let isOpen = true;
    void window.electronAPI.getLocalModels!()
      .then((state) => (before ??= state))
      .catch(() => undefined);
    const stop = window.electronAPI.onLocalModelsChanged!((state) => {
      const changed = selectionChanged(before, state);
      const isSetUp = wasJustSetUp(before, state);
      before = state;
      if (!changed) return;
      // Downloading a model means wanting to use it, so new sessions leave another runtime.
      const settled = isSetUp ? leaveOwnAgents() : Promise.resolve();
      void settled.catch(() => undefined).then(() => isOpen && latest.current(state.selectedId));
    });
    return () => {
      isOpen = false;
      stop();
    };
  }, []);
}

export interface LocalModelsControl {
  state: LocalModelsState | null;
  /** Why the state could not be read, or why the last click did nothing. */
  error: string;
  hasFailed: boolean;
  setUp: (id: string) => void;
  pause: (id: string) => void;
  cancel: (id: string) => void;
  remove: (id: string) => void;
  removeOld: () => void;
  unload: () => void;
}

export function useLocalModels(): LocalModelsControl {
  const [state, setState] = useState<LocalModelsState | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!localModelsAvailable()) return;
    let isOpen = true;
    window.electronAPI.getLocalModels!()
      .then((read) => isOpen && setState(read))
      .catch(() => isOpen && setHasFailed(true));
    const stop = window.electronAPI.onLocalModelsChanged!(setState);
    return () => {
      isOpen = false;
      stop();
    };
  }, []);

  const act = (action: Promise<LocalModelsState>) => {
    setError("");
    action.then(setState).catch((reason: unknown) => setError(ipcErrorMessage(reason)));
  };
  const api = window.electronAPI;
  return {
    state,
    error,
    hasFailed,
    setUp: (id) => act(api.setUpLocalModel!(id)),
    pause: (id) => act(api.pauseLocalModel!(id)),
    cancel: (id) => act(api.cancelLocalModel!(id)),
    remove: (id) => act(api.removeLocalModel!(id)),
    removeOld: () => act(api.removeOldLocalModels!()),
    unload: () => act(api.unloadLocalModel!()),
  };
}
