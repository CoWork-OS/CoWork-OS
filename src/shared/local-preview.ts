export type LocalPreviewTemplateId = "npm-dev" | "pnpm-dev" | "yarn-dev" | "bun-dev";

export interface LocalPreviewCommandTemplate {
  id: LocalPreviewTemplateId;
  label: string;
  executable: string;
  args: string[];
  description: string;
}

export interface LocalPreviewStartRequest {
  taskId: string;
  workspaceId: string;
  templateId: LocalPreviewTemplateId;
  workingDirectory?: string;
  port?: number;
  healthPath?: string;
}

export type LocalPreviewProcessStatus = "starting" | "ready" | "stopped" | "failed";

export interface LocalPreviewProcessInfo {
  id: string;
  taskId: string;
  workspaceId: string;
  workspacePath: string;
  workingDirectory: string;
  /** Main-process proof of the checkout present at launch. Never accepted from the UI. */
  checkoutKey?: string;
  branch?: string;
  templateId: LocalPreviewTemplateId;
  command: string;
  host: "127.0.0.1";
  port: number;
  url: string;
  healthUrl: string;
  status: LocalPreviewProcessStatus;
  /** Its packages are being installed before it starts. */
  installing?: boolean;
  pid?: number;
  exitCode?: number | null;
  lastError?: string;
  startedAt: number;
  updatedAt: number;
  logs: string[];
}

export interface LocalPreviewHealthResult {
  previewId: string;
  url: string;
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  error?: string;
  checkedAt: number;
}

export interface LocalPreviewLogEvent {
  previewId: string;
  stream: "stdout" | "stderr";
  output: string;
  timestamp: number;
}

/**
 * Local preview is an opt-in developer surface. A workspace is eligible when
 * its package manifest exposes an explicitly named `dev` script; an already
 * started preview is handled separately by the card so failed/stopped runs
 * remain recoverable.
 */
export function hasLocalPreviewDevScript(manifest: unknown): boolean {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return false;
  const scripts = (manifest as { scripts?: unknown }).scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return false;
  const devScript = (scripts as { dev?: unknown }).dev;
  return typeof devScript === "string" && devScript.trim().length > 0;
}
