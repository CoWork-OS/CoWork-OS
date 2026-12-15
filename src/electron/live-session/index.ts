import type { CreateLiveSessionHost } from "./host";

export type * from "./host";

/** Replaced by the live-session controller. */
export const createLiveSessionHost: CreateLiveSessionHost = () => {
  throw new Error("Live session is not available in this build.");
};
