/**
 * "Run a model on this computer": what the window sees and may ask for. It names a model by its
 * catalogue id only. Addresses, file names and commands stay in the main process
 * (src/electron/local-models/).
 */

export const LOCAL_MODELS_IPC_CHANNELS = {
  GET_STATE: "localModels:getState",
  /** Download what is missing, start the model and select it. Also resumes a paused download. */
  SET_UP: "localModels:setUp",
  PAUSE: "localModels:pause",
  CANCEL: "localModels:cancel",
  REMOVE: "localModels:remove",
  /** Delete the files of models that are no longer offered. */
  REMOVE_OLD: "localModels:removeOld",
  /** Free the memory now instead of after the idle time. */
  UNLOAD: "localModels:unload",
  STATE_CHANGED: "localModels:stateChanged",
} as const;

/** The model provider these models belong to. */
export const LOCAL_MODELS_PROVIDER = "this-computer" as const;

/**
 * Whether a small model on this computer answers. It reads long prompts slowly, so a task offers
 * it fewer tools, keeps tool results shorter and waits longer for it.
 */
export const isSmallLocalProvider = (providerType: string | undefined): boolean =>
  providerType === "ollama" || providerType === LOCAL_MODELS_PROVIDER;

/**
 * How long a task waits for one answer. A model on this computer can need minutes only to read a
 * request (a plan is about 27,000 tokens) and sends nothing before the whole answer is there.
 */
export const answerTimeoutMs = (providerType: string | undefined, timeoutMs: number): number =>
  providerType === LOCAL_MODELS_PROVIDER ? Math.max(timeoutMs, 10 * 60_000) : timeoutMs;

export const LOCAL_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{0,79}$/;

/** The model leaves memory after this long without a request. */
export const LOCAL_MODEL_IDLE_MINUTES = 15;

export type LocalModelStep =
  /** Not on this computer. */
  | "absent"
  | "downloading"
  | "paused"
  /** Comparing the file with its known checksum. */
  | "checking"
  /** Loading for the first time, to know that it runs here. */
  | "starting"
  /** On this computer and has run here. */
  | "ready";

export interface LocalModelView {
  id: string;
  name: string;
  maker: string;
  /** One line on what it is good for. */
  summary: string;
  licence: { name: string; url: string };
  /** The page the file comes from. */
  sourceUrl: string;
  sizeBytes: number;
  /** Memory it needs on this computer with `contextTokens`, or with the smallest usable context. */
  memoryBytes: number;
  /** How much text it can keep in view here; null when it doesn't fit. */
  contextTokens: number | null;
  /** Our own tool-use test, which it passed. */
  test: { passed: number; total: number; date: string };
  step: LocalModelStep;
  downloadedBytes: number;
  /** Why the last attempt stopped. */
  error?: string;
}

export interface LocalModelsState {
  /** Null when this computer can run models from CoWork, otherwise why not. */
  unsupported: string | null;
  computer: {
    /** For example "Apple M3 Max". */
    chip: string;
    memoryBytes: number;
    freeDiskBytes: number | null;
  };
  models: LocalModelView[];
  /** The best model that fits, or null when none does. */
  recommendedId: string | null;
  /** The model new tasks use, when it is one of these. */
  selectedId: string | null;
  /** The model in memory now. */
  loadedId: string | null;
  /** The engine is not here yet, or an update of CoWork needs a newer one. */
  needsEngine: boolean;
  /** How often a click made a model run and selected it, since CoWork OS started. */
  setUps: number;
  /** What models take on the disk that this version no longer offers. */
  oldModelsBytes: number;
}
