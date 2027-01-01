import type { LocalPreviewProcessInfo } from "./local-preview";

/** Starting the app of a project from its session. Stop and Open are the local preview's own. */
export const PROJECT_APP_CHANNELS = {
  FIND: "projectApp:find",
  RUN: "projectApp:run",
} as const;

export interface ProjectApp {
  /** Folder below the session's checkout, with `/` between names; empty for the checkout itself. */
  folder: string;
  name: string;
  /** What starts it, as in a terminal. */
  command: string;
  /** Set while its packages are missing: what installs them. */
  install?: string;
  /** Title of another session that already runs the app from this very folder. */
  runningIn?: string;
}

export interface ProjectAppRunRequest {
  taskId: string;
  folder: string;
  /** Install its packages first. Only a click on a button that says so sets it. */
  install?: boolean;
  /** Stop the one that another session runs from this folder. */
  replace?: boolean;
}

export interface ProjectAppApi {
  find(taskId: string): Promise<ProjectApp[]>;
  run(request: ProjectAppRunRequest): Promise<LocalPreviewProcessInfo>;
}

/** Which of the found apps a preview runs: its folder as `ProjectApp.folder` writes it. */
export function folderOfPreview(
  info: Pick<LocalPreviewProcessInfo, "workspacePath" | "workingDirectory">,
): string {
  const below = info.workingDirectory.startsWith(info.workspacePath)
    ? info.workingDirectory.slice(info.workspacePath.length)
    : "";
  return below.replaceAll("\\", "/").replace(/^\/+/, "");
}

const MAX_OUTPUT = 6_000;

/** The request that hands a failed start to the session's agent. */
export function failedStartMessage(
  info: Pick<LocalPreviewProcessInfo, "command" | "logs" | "lastError">,
  folder: string,
): string {
  const output = info.logs.join("\n").slice(-MAX_OUTPUT).trim();
  // Longer than any run of backticks in the output, so the output can't end the block.
  const longest = Math.max(2, ...(output.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return [
    `I pressed Run and the app didn't start. The command was \`${info.command}\`${folder ? ` in \`${folder}\`` : ""}.`,
    ...(info.lastError ? [info.lastError] : []),
    ...(output ? [`The end of its output:\n\n${fence}\n${output}\n${fence}`] : []),
    "Find the cause and fix it.",
  ].join("\n\n");
}
