import type { CreateLiveSessionHost } from "./host";
import { LiveSessionController } from "./controller/LiveSessionController";
import { createLiveControllerEnv } from "./controller/environment";

export type * from "./host";
export { LiveSessionStartError } from "./controller/LiveSessionController";

/** The live-session host: one controller per app, created by the main process. */
export const createLiveSessionHost: CreateLiveSessionHost = (deps) =>
  new LiveSessionController(
    deps,
    createLiveControllerEnv({ daemon: deps.daemon, workspaceRepo: deps.workspaceRepo }),
  );
