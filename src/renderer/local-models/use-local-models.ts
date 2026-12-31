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
  if (before.selectedId !== after.selectedId) return true;
  // Chosen again, for example after another model was picked elsewhere.
  const step = (state: LocalModelsState) =>
    state.models.find((model) => model.id === after.selectedId)?.step;
  return step(before) === "starting" && step(after) === "ready";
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
      before = state;
      if (!changed) return;
      // Downloading a model means wanting to use it, so new sessions leave another runtime.
      const settled = state.selectedId ? leaveOwnAgents() : Promise.resolve();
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
    unload: () => act(api.unloadLocalModel!()),
  };
}
