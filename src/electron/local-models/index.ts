/** The one instance of "Run a model on this computer", for the window and for the model provider. */
import * as path from "node:path";
import { getUserDataDir } from "../utils/user-data-dir";
import { engineBuildFor, LOCAL_MODEL_CATALOGUE } from "./catalogue";
import { detectHardware } from "./hardware";
import { LocalModels, type LocalModelsDeps } from "./service";

/**
 * Set by the desktop app. Without a window nothing is set up, so nothing is selected either. It is
 * not imported here because it needs the provider factory, which imports this file.
 */
let selection: LocalModelsDeps["selection"] = {
  get: () => null,
  add: () => undefined,
  remove: () => undefined,
};
let instance: LocalModels | null = null;

export function setLocalModelSelection(next: LocalModelsDeps["selection"]): void {
  selection = next;
}

export function localModels(): LocalModels {
  instance ??= new LocalModels({
    root: () => path.join(getUserDataDir(), "local-models"),
    models: LOCAL_MODEL_CATALOGUE,
    engineBuild: engineBuildFor,
    detectHardware,
    selection: {
      get: () => selection.get(),
      add: (model) => selection.add(model),
      remove: (id) => selection.remove(id),
    },
  });
  return instance;
}

/** Ends the server if one was ever started. Without this it ends with the process all the same. */
export async function closeLocalModels(): Promise<void> {
  await instance?.close();
}
