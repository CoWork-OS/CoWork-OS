import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { GITHUB_WORK_CHANNELS as C } from "../../shared/github-work";
import type { Workspace } from "../../shared/types";
import type { GitHubSessionRow } from "../database/github-sessions-sql";
import { GitHubWorkReader } from "../git/github-work";
import { runGlab } from "../git/gitlab";
import { runGh } from "../git/pull-request-status";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const readSchema = z.object({ force: z.boolean().optional() }).strict();

/** The list covers every project and is read with the owner's own sign-in, so it is theirs. */
export function setupGitHubWorkHandlers(deps: {
  workspaces(): Promise<Workspace[]>;
  sessions(): Promise<GitHubSessionRow[]>;
  isOwner(event: IpcMainInvokeEvent): boolean;
}): GitHubWorkReader {
  const reader = new GitHubWorkReader({
    workspaces: deps.workspaces,
    sessions: deps.sessions,
    run: runGh,
    runGlab,
  });
  function handle(channel: string, perform: (raw: unknown) => unknown) {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(raw);
    });
  }
  handle(C.PROJECTS, () => reader.projects());
  handle(C.READ, (raw) =>
    reader.read(validateInput(readSchema, raw, "GitHub work request").force === true),
  );
  return reader;
}
