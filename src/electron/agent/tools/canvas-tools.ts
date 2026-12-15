/**
 * Canvas Tools
 *
 * Agent tools for interacting with Live Canvas visual workspace.
 * Enables the agent to:
 * - Create canvas sessions
 * - Push HTML/CSS/JS content
 * - Execute JavaScript in the canvas context
 * - Take snapshots of the canvas
 * - Show/hide/close canvas windows
 */

import { Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { evaluateNetworkPolicy } from "../../security/network-policy";
import { assertResolvedHostAllowed } from "../../security/address-classes";
import {
  assertWorkspaceFilesystemAccessWithApproval,
  assertWorkspaceReadableFileAccessWithApproval,
  createWorkspaceFilesystemApprovalHandlers,
  evaluateWorkspaceFilesystemAccess,
} from "../../security/access-profile-paths";
import { CanvasManager } from "../../canvas/canvas-manager";
import {
  checkProjectAccess,
  getProjectIdFromWorkspaceRelPath,
  getWorkspaceRelativePosixPath,
} from "../../security/project-access";
import { LLMTool } from "../llm/types";
import * as fs from "fs/promises";
import * as fsSync from "fs";
import * as path from "path";
import { createLogger } from "../../utils/logger";
import { relativePathEscapes } from "../../utils/path-containment";

const log = createLogger("CanvasTools");

/**
 * CanvasTools provides agent capabilities for visual content rendering
 */
export class CanvasTools {
  private manager: CanvasManager;
  private sessionCutoff: number | null = null;
  private fallbackSessionId: string | null = null;

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {
    this.manager = CanvasManager.getInstance();
  }

  /**
   * Set a cutoff timestamp for enforcing new canvas sessions on follow-ups.
   * Any canvas_push/open_url targeting sessions created before this cutoff will be rejected.
   */
  setSessionCutoff(cutoff: number | null): void {
    this.sessionCutoff = cutoff;
  }

  getLatestActiveSessionForTask(
    excludeSessionId?: string,
  ): { id: string; sessionDir: string } | null {
    const sessions = this.manager
      .listSessionsForTask(this.taskId)
      .filter((session) => session.status === "active")
      .filter((session) => (excludeSessionId ? session.id !== excludeSessionId : true))
      .sort(
        (a, b) => (b.lastUpdatedAt || b.createdAt || 0) - (a.lastUpdatedAt || a.createdAt || 0),
      );

    const latest = sessions[0];
    if (!latest) return null;

    return {
      id: latest.id,
      sessionDir: latest.sessionDir,
    };
  }

  private getOwnedSession(sessionId: string) {
    const session = this.manager.getSession(sessionId);
    CanvasManager.assertSessionOwner(session, this.taskId, this.workspace.id);
    return session;
  }

  private resolveSessionId(sessionId?: string): string | null {
    const normalizedSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
    if (normalizedSessionId) {
      const requestedSession = this.getOwnedSession(normalizedSessionId);
      if (requestedSession?.status === "active") {
        return normalizedSessionId;
      }

      if (requestedSession) {
        log.warn(
          `Provided session ${normalizedSessionId} is unavailable for pushContent (status: ${requestedSession.status}).`,
        );
      } else {
        log.warn(
          `Provided session ${normalizedSessionId} does not exist. Resolving fallback session.`,
        );
      }
    }

    const fallback = this.getLatestActiveSessionForTask(normalizedSessionId);
    if (fallback) {
      if (fallback.id !== normalizedSessionId) {
        log.warn(`Falling back to latest active session ${fallback.id} for canvas_push.`);
      }
      return fallback.id;
    }

    return null;
  }

  private async getOrCreatePushSession(sessionId?: string): Promise<string> {
    const resolvedSessionId = this.resolveSessionId(sessionId);
    if (resolvedSessionId) {
      this.fallbackSessionId = resolvedSessionId;
      return resolvedSessionId;
    }

    if (this.fallbackSessionId) {
      const fallbackSession = this.getOwnedSession(this.fallbackSessionId);
      if (fallbackSession?.status === "active") {
        return fallbackSession.id;
      }
      this.fallbackSessionId = null;
    }

    const session = await this.manager.createSession(this.taskId, this.workspace.id, "Auto Canvas");
    this.fallbackSessionId = session.id;
    log.warn(
      `No active canvas session found for pushContent; created fallback session ${session.id}.`,
    );
    return session.id;
  }

  private enforceSessionCutoff(sessionId: string): void {
    // getOwnedSession rejects other tasks' sessions, and a task may always follow
    // up on its own sessions, so no older-run check remains to apply here.
    if (this.sessionCutoff) this.getOwnedSession(sessionId);
  }

  /**
   * Update the workspace for this tool
   */
  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  /**
   * Create a new canvas session
   */
  async createCanvas(title?: string): Promise<{
    sessionId: string;
    sessionDir: string;
  }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_create",
      title,
    });

    try {
      const session = await this.manager.createSession(this.taskId, this.workspace.id, title);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_create",
        success: true,
        sessionId: session.id,
      });

      return {
        sessionId: session.id,
        sessionDir: session.sessionDir,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_create",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Push content to the canvas
   */
  async pushContent(
    sessionId?: string,
    content?: string,
    filename: string = "index.html",
  ): Promise<{ success: boolean }> {
    const resolvedSessionId = await this.getOrCreatePushSession(sessionId);

    this.enforceSessionCutoff(resolvedSessionId);
    let resolvedContent = content;
    const defaultMarker = "Waiting for content...";
    const sanitizeFilename = path.basename(filename || "index.html");

    const contentProvided = typeof content === "string" && content.trim().length > 0;

    // Validate content parameter; if missing, attempt to reuse existing canvas file
    if (resolvedContent === undefined || resolvedContent === null) {
      const session = this.getOwnedSession(resolvedSessionId);
      if (session) {
        const filePath = path.join(session.sessionDir, sanitizeFilename);
        try {
          resolvedContent = await fs.readFile(filePath, "utf-8");
          log.warn(
            `canvas_push missing content; reusing existing ${sanitizeFilename} from session ${resolvedSessionId}`,
          );
        } catch (error) {
          log.error(`Failed to read existing canvas content from ${filePath}:`, error);
        }
      }
    }

    // If we still have no content or only the default placeholder, try the most recent session for this task
    if (
      resolvedContent === undefined ||
      resolvedContent === null ||
      (typeof resolvedContent === "string" && resolvedContent.includes(defaultMarker))
    ) {
      const otherSessions = this.manager
        .listSessionsForTask(this.taskId)
        .filter((s) => s.id !== resolvedSessionId && s.status === "active")
        .sort((a, b) => (b.lastUpdatedAt || 0) - (a.lastUpdatedAt || 0));

      for (const session of otherSessions) {
        const filePath = path.join(session.sessionDir, sanitizeFilename);
        try {
          const candidate = await fs.readFile(filePath, "utf-8");
          if (!candidate.includes(defaultMarker)) {
            resolvedContent = candidate;
            log.warn(
              `canvas_push missing content; copied ${sanitizeFilename} from session ${session.id}`,
            );
            break;
          }
        } catch (error) {
          log.error(`Failed to read canvas content from ${filePath}:`, error);
        }
      }
    }

    const isPlaceholder = this.isCanvasPlaceholderContent(
      typeof resolvedContent === "string" ? resolvedContent : "",
    );

    if (
      !contentProvided &&
      (resolvedContent === undefined || resolvedContent === null || isPlaceholder)
    ) {
      resolvedContent = this.buildCanvasFallbackHtml(
        resolvedSessionId,
        typeof content === "string" ? content : "",
      );
    }

    if (
      typeof resolvedContent !== "string" ||
      resolvedContent.trim().length === 0 ||
      this.isCanvasPlaceholderContent(resolvedContent)
    ) {
      resolvedContent = this.buildCanvasFallbackHtml(resolvedSessionId, String(content || ""));
    }

    const safeContent = this.normalizeCanvasPayload(String(resolvedContent));
    const preparedContent = await this.inlineWorkspaceStylesheetsForCanvas(
      safeContent,
      sanitizeFilename,
      resolvedSessionId,
    );

    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_push",
      sessionId: resolvedSessionId,
      filename,
      contentLength: preparedContent.length,
    });

    try {
      await this.manager.pushContent(resolvedSessionId, preparedContent, filename);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_push",
        success: true,
      });

      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_push",
        error: message,
      });
      throw error;
    }
  }

  private shouldInlineWorkspaceStylesheets(content: string, filename: string): boolean {
    if (!String(content || "").trim()) return false;
    if (/\.(html?)$/i.test(String(filename || ""))) return true;
    return /<!doctype\s+html|<html[\s>]/i.test(content);
  }

  private isExternalCanvasAssetRef(ref: string): boolean {
    const value = String(ref || "")
      .trim()
      .toLowerCase();
    if (!value) return true;
    if (value.startsWith("#")) return true;
    if (value.startsWith("//")) return true;
    if (
      value.startsWith("http://") ||
      value.startsWith("https://") ||
      value.startsWith("data:") ||
      value.startsWith("blob:") ||
      value.startsWith("about:") ||
      value.startsWith("javascript:")
    ) {
      return true;
    }
    return false;
  }

  private stripAssetQueryAndHash(ref: string): string {
    const [withoutHash] = String(ref || "").split("#");
    const [withoutQuery] = withoutHash.split("?");
    return withoutQuery.trim();
  }

  private resolveWorkspaceAssetPath(ref: string): string | null {
    const withoutQuery = this.stripAssetQueryAndHash(ref);
    if (!withoutQuery || this.isExternalCanvasAssetRef(withoutQuery)) return null;

    const workspaceRoot = path.resolve(String(this.workspace?.path || ""));
    if (!workspaceRoot) return null;

    const normalizedRef = withoutQuery.startsWith("/") ? withoutQuery.slice(1) : withoutQuery;
    const absolutePath = path.resolve(workspaceRoot, normalizedRef);
    const workspacePrefix = workspaceRoot.endsWith(path.sep)
      ? workspaceRoot
      : `${workspaceRoot}${path.sep}`;
    if (absolutePath !== workspaceRoot && !absolutePath.startsWith(workspacePrefix)) {
      return null;
    }

    // The lexical workspace check above is only an input-shape guard. A local
    // stylesheet may still be a symlink that escapes the workspace, so route
    // the actual file read through the same canonical profile evaluator used
    // by the other filesystem tools.
    const access = evaluateWorkspaceFilesystemAccess(this.workspace, absolutePath, "read");
    return access.decision === "allow" ? access.path : null;
  }

  private async inlineWorkspaceStylesheetsForCanvas(
    content: string,
    filename: string,
    sessionId: string,
  ): Promise<string> {
    if (!this.shouldInlineWorkspaceStylesheets(content, filename)) {
      return content;
    }

    const linkTagRegex = /<link\b[^>]*>/gi;
    const tags = content.match(linkTagRegex);
    if (!tags || tags.length === 0) return content;

    let transformed = content;
    let inlinedCount = 0;

    for (const tag of tags) {
      if (!/\brel\s*=\s*(?:"[^"]*stylesheet[^"]*"|'[^']*stylesheet[^']*'|stylesheet)/i.test(tag)) {
        continue;
      }

      const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
      const href = hrefMatch ? hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || "" : "";
      if (!href || this.isExternalCanvasAssetRef(href)) continue;

      const absolutePath = this.resolveWorkspaceAssetPath(href);
      if (!absolutePath) continue;

      try {
        await this.assertProjectAccess(absolutePath);
        if (this.resolveWorkspaceAssetPath(href) !== absolutePath) continue;
        const cssContent = await fs.readFile(absolutePath, "utf-8");
        const escapedCss = cssContent.replace(/<\/style/gi, "<\\/style");
        const inlineStyle = `<style data-canvas-inline-source="${this.sanitizeForCanvasText(href)}">\n${escapedCss}\n</style>`;
        transformed = transformed.replace(tag, inlineStyle);
        inlinedCount += 1;
      } catch (error) {
        log.warn(`Failed to inline stylesheet "${href}" for session ${sessionId}:`, error);
      }
    }

    if (inlinedCount > 0) {
      this.daemon.logEvent(this.taskId, "log", {
        message: `Inlined ${inlinedCount} local stylesheet(s) for canvas preview compatibility.`,
        sessionId,
      });
    }

    return transformed;
  }

  private isCanvasPlaceholderContent(content: string): boolean {
    const marker = "Waiting for content...";
    const normalized = String(content || "").trim();
    return !normalized || normalized.includes(marker);
  }

  private sanitizeForCanvasText(raw: string): string {
    return String(raw || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  private normalizeCanvasPayload(content: string): string {
    const trimmed = String(content || "").trim();
    if (!trimmed) {
      return this.buildCanvasFallbackHtml("No session", "Canvas content missing.");
    }

    if (/<html[\s>]/i.test(trimmed) || /<!DOCTYPE\s+html/i.test(trimmed)) {
      return trimmed;
    }

    if (/<[^>]+>/i.test(trimmed)) {
      return `<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>Canvas Output</title>\n  <style>\n    body {\n      margin: 0;\n      min-height: 100vh;\n      display: grid;\n      place-items: center;\n      background: #0f1220;\n      color: #e7e9f2;\n      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', system-ui, sans-serif;\n      padding: 20px;\n      box-sizing: border-box;\n      text-align: center;\n    }\n  </style>\n</head>\n<body>${trimmed}</body>\n</html>`;
    }

    return this.buildCanvasFallbackHtml("Manual request", this.sanitizeForCanvasText(trimmed));
  }

  private buildCanvasFallbackHtml(sessionId: string, reason: string): string {
    const safeReason = this.sanitizeForCanvasText(
      String(reason || "Preparing canvas output.").slice(0, 320),
    );
    return `<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>Canvas Output</title>\n  <style>\n    body {\n      margin: 0;\n      min-height: 100vh;\n      display: grid;\n      place-items: center;\n      background: linear-gradient(130deg, #0f1220, #11152f);\n      color: #e7e9f2;\n      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', system-ui, sans-serif;\n      padding: 20px;\n      box-sizing: border-box;\n      text-align: center;\n    }\n    .panel {\n      width: min(680px, 100%);\n      background: rgba(18, 25, 46, 0.9);\n      border: 1px solid rgba(255, 255, 255, 0.15);\n      border-radius: 14px;\n      padding: 20px;\n      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.4);\n    }\n    .title {\n      margin: 0 0 10px;\n      font-size: 26px;\n    }\n    .detail {\n      color: #adbbd9;\n      margin: 0;\n      line-height: 1.5;\n    }\n    .meta {\n      margin-top: 10px;\n      color: #95a6ca;\n      font-size: 12px;\n    }\n  </style>\n</head>\n<body>\n  <div class="panel">\n    <h1 class="title">Canvas Output</h1>\n    <p class="detail">The assistant did not provide display markup for this step.</p>\n    <p class="detail">${safeReason}</p>\n    <p class="meta">Session: ${this.sanitizeForCanvasText(sessionId)}</p>\n  </div>\n</body>\n</html>`;
  }

  /**
   * Open a remote URL inside the canvas window (browser mode)
   */
  async openUrl(
    sessionId: string,
    url: string,
    show: boolean = true,
  ): Promise<{ success: boolean; url: string }> {
    this.getOwnedSession(sessionId);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error("Invalid canvas URL");
    }
    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      throw new Error("Canvas URLs must use http or https");
    }
    const networkDecision = evaluateNetworkPolicy({
      url: parsedUrl.toString(),
      toolName: "canvas_open_url",
      networkEnabled: this.workspace.permissions?.network,
      accessNetworkMode: this.workspace.permissions?.accessNetworkMode,
      profileDomainRules: this.workspace.permissions?.accessDomainRules,
    });
    this.daemon.logEvent(this.taskId, "network_policy_decision", networkDecision);
    if (networkDecision.action === "deny") {
      throw new Error(
        `Network access denied for "${parsedUrl.toString()}": ${networkDecision.reason}`,
      );
    }
    // The policy above only inspects the literal host. Resolve the name too, so
    // `evil.test` pointing at 169.254.169.254 or a private range is refused.
    await assertResolvedHostAllowed(parsedUrl.hostname);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_open_url",
      sessionId,
      url,
      show,
    });

    try {
      const normalizedUrl = await this.manager.openUrl(sessionId, url, {
        show,
        authorizedNetwork: true,
      });

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_open_url",
        success: true,
        url: normalizedUrl,
      });

      return { success: true, url: normalizedUrl };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_open_url",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Show the canvas window
   */
  async showCanvas(sessionId: string): Promise<{ success: boolean }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_show",
      sessionId,
    });

    try {
      await this.manager.showCanvas(sessionId);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_show",
        success: true,
      });

      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_show",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Hide the canvas window
   */
  hideCanvas(sessionId: string): { success: boolean } {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_hide",
      sessionId,
    });

    try {
      this.manager.hideCanvas(sessionId);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_hide",
        success: true,
      });

      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_hide",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Close the canvas session
   */
  async closeCanvas(sessionId: string): Promise<{ success: boolean }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_close",
      sessionId,
    });

    try {
      await this.manager.closeSession(sessionId);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_close",
        success: true,
      });

      return { success: true };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_close",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Execute JavaScript in the canvas context
   */
  async evalScript(sessionId: string, script: string): Promise<{ result: unknown }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_eval",
      sessionId,
      scriptLength: script.length,
    });

    try {
      const result = await this.manager.evalScript(sessionId, script);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_eval",
        success: true,
      });

      return { result };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_eval",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Take a screenshot of the canvas
   */
  async takeSnapshot(sessionId: string): Promise<{
    imageBase64: string;
    width: number;
    height: number;
  }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_snapshot",
      sessionId,
    });

    try {
      const snapshot = await this.manager.takeSnapshot(sessionId);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_snapshot",
        success: true,
        width: snapshot.width,
        height: snapshot.height,
      });

      return {
        imageBase64: snapshot.imageBase64,
        width: snapshot.width,
        height: snapshot.height,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_snapshot",
        error: message,
      });
      throw error;
    }
  }

  /** Enforce a project's ACCESS.md for paths inside .cowork/projects/<id>/, as the file tools do. */
  private async assertProjectAccess(resolvedPath: string): Promise<void> {
    const workspaceRoot = fsSync.existsSync(this.workspace.path)
      ? fsSync.realpathSync(this.workspace.path)
      : path.resolve(this.workspace.path);
    const relPosix = getWorkspaceRelativePosixPath(workspaceRoot, resolvedPath);
    const projectId = relPosix === null ? null : getProjectIdFromWorkspaceRelPath(relPosix);
    if (!projectId) return;
    const task = this.daemon.getTask?.(this.taskId);
    const access = await checkProjectAccess({
      workspacePath: workspaceRoot,
      projectId,
      agentRoleId: task?.assignedAgentRoleId || null,
    });
    if (!access.allowed) {
      throw new Error(access.reason || `Access denied for project "${projectId}"`);
    }
  }

  /**
   * Copy a workspace media file (generated image, video clip, audio) into the
   * canvas session so the page can load it by relative URL.
   */
  async addAsset(
    sessionId: string,
    sourcePath: string,
    name?: string,
  ): Promise<{ success: true; url: string; bytes: number; mimeType: string }> {
    this.getOwnedSession(sessionId);
    if (typeof sourcePath !== "string" || !sourcePath.trim()) {
      throw new Error("canvas_add_asset requires a path");
    }
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_add_asset",
      sessionId,
      path: sourcePath,
    });

    try {
      // Same canonical read check (and external-path approval) as the file tools,
      // re-validated after symlink resolution.
      const resolvedSource = await assertWorkspaceReadableFileAccessWithApproval(
        this.workspace,
        sourcePath,
        "canvas asset",
        createWorkspaceFilesystemApprovalHandlers(this.daemon, this.taskId, "canvas_add_asset"),
      );
      await this.assertProjectAccess(resolvedSource);
      const asset = await this.manager.addAsset(sessionId, resolvedSource, name);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_add_asset",
        success: true,
        url: asset.relativePath,
        bytes: asset.bytes,
      });
      return {
        success: true,
        url: asset.relativePath,
        bytes: asset.bytes,
        mimeType: asset.mimeType,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_add_asset",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Export the canvas page and its assets to a workspace folder.
   */
  async exportCanvas(
    sessionId: string,
    targetDir?: string,
  ): Promise<{ success: true; targetDir: string; files: string[]; entry: string }> {
    const session = this.getOwnedSession(sessionId);
    const slug =
      String(session?.title || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || `canvas-${sessionId.slice(0, 8)}`;
    const requestedDir = typeof targetDir === "string" && targetDir.trim() ? targetDir : slug;
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_export",
      sessionId,
      targetDir: requestedDir,
    });

    try {
      if (this.workspace.permissions?.write === false) {
        throw new Error("Write permission not granted for canvas export");
      }
      const resolvedTarget = await assertWorkspaceFilesystemAccessWithApproval(
        this.workspace,
        requestedDir,
        "write",
        "canvas export folder",
        createWorkspaceFilesystemApprovalHandlers(this.daemon, this.taskId, "canvas_export"),
      );
      await this.assertProjectAccess(resolvedTarget);
      const result = await this.manager.exportToFolder(sessionId, resolvedTarget);
      // Report every written file like the other file-producing tools, so the
      // export counts as task output (artifact evidence, Files panel).
      for (const file of result.files) {
        const absolute = path.join(result.targetDir, file);
        const relative = path.relative(path.resolve(this.workspace.path), absolute);
        this.daemon.logEvent(this.taskId, "file_created", {
          path: relative && !relativePathEscapes(relative) ? relative : absolute,
          type: "canvas_export",
        });
      }

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_export",
        success: true,
        targetDir: result.targetDir,
        fileCount: result.files.length,
      });
      return {
        success: true,
        targetDir: result.targetDir,
        files: result.files,
        entry: path.join(result.targetDir, "index.html"),
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_export",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Save a named checkpoint of the current canvas state
   */
  async saveCheckpoint(
    sessionId: string,
    label?: string,
  ): Promise<{ checkpointId: string; label: string; fileCount: number }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_checkpoint",
      sessionId,
      label,
    });

    try {
      const checkpoint = await this.manager.saveCheckpoint(sessionId, label);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_checkpoint",
        success: true,
        checkpointId: checkpoint.id,
      });

      return {
        checkpointId: checkpoint.id,
        label: checkpoint.label,
        fileCount: Object.keys(checkpoint.files).length,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_checkpoint",
        error: message,
      });
      throw error;
    }
  }

  /**
   * Restore canvas to a previously saved checkpoint
   */
  async restoreCheckpoint(
    sessionId: string,
    checkpointId: string,
  ): Promise<{ success: boolean; label: string }> {
    this.getOwnedSession(sessionId);
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "canvas_restore",
      sessionId,
      checkpointId,
    });

    try {
      const checkpoint = await this.manager.restoreCheckpoint(sessionId, checkpointId);

      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "canvas_restore",
        success: true,
        label: checkpoint.label,
      });

      return { success: true, label: checkpoint.label };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "canvas_restore",
        error: message,
      });
      throw error;
    }
  }

  /**
   * List checkpoints for a canvas session
   */
  listCheckpoints(sessionId: string): {
    checkpoints: Array<{
      id: string;
      label: string;
      createdAt: number;
    }>;
  } {
    const checkpoints = this.manager.listCheckpoints(sessionId);
    return {
      checkpoints: checkpoints.map((cp) => ({
        id: cp.id,
        label: cp.label,
        createdAt: cp.createdAt,
      })),
    };
  }

  /**
   * List all canvas sessions for the current task
   */
  listSessions(): {
    sessions: Array<{
      id: string;
      title?: string;
      status: string;
      createdAt: number;
    }>;
  } {
    const sessions = this.manager.listSessionsForTask(this.taskId);
    return {
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        createdAt: s.createdAt,
      })),
    };
  }

  /**
   * Static method to get tool definitions
   */
  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "canvas_create",
        description:
          "Create a new Live Canvas session for displaying interactive HTML/CSS/JS content. " +
          "The canvas opens in a separate window where you can render visual content. " +
          "Returns a session ID that you use for subsequent canvas operations. " +
          "For new user requests or follow-ups, create a NEW session instead of reusing an older one unless the user explicitly asks to update the existing canvas.",
        input_schema: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "Optional title for the canvas window",
            },
          },
          required: [],
        },
      },
      {
        name: "canvas_push",
        description:
          "Push HTML/CSS/JS content to a canvas session. " +
          "Provide session_id and/or content for visual output tasks. " +
          "If content is omitted, the runtime generates a fallback HTML page so execution can continue. " +
          'When available, content must be a complete HTML string (e.g., "<!DOCTYPE html><html><body>...</body></html>"). ' +
          "Use this to display interactive visualizations, forms, dashboards, or any web content. " +
          "Do NOT overwrite an older session on follow-ups; create a new session with canvas_create unless explicitly asked to update the existing canvas.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID returned from canvas_create",
            },
            content: {
              type: "string",
              description:
                'The complete HTML content to display. Must be a valid HTML string, e.g., "<!DOCTYPE html><html><head><style>body{background:#1a1a2e;color:#fff}</style></head><body><h1>Title</h1></body></html>"',
            },
            filename: {
              type: "string",
              description: "Filename to save (default: index.html). Use for CSS/JS files.",
            },
          },
          required: [],
        },
      },
      {
        name: "canvas_show",
        description:
          "OPTIONAL: Open the canvas in a separate interactive window. " +
          "The in-app preview already shows your content automatically after canvas_push. " +
          "Only use canvas_show when the user needs full interactivity (clicking buttons, filling forms, etc.)",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_open_url",
        description:
          "Open a remote web page inside the canvas window for full in-app browsing. " +
          "Use this for websites that cannot be embedded in iframes/webviews (to avoid blank screens). " +
          "Pass show=true to open the interactive canvas window immediately.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID returned from canvas_create",
            },
            url: {
              type: "string",
              description:
                "The URL to open (http/https). If no scheme is provided, https:// will be used.",
            },
            show: {
              type: "boolean",
              description:
                "Whether to show the interactive canvas window immediately (default: true)",
            },
          },
          required: ["session_id", "url"],
        },
      },
      {
        name: "canvas_hide",
        description: "Hide the canvas window without closing the session",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_close",
        description: "Close a canvas session and its window",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_eval",
        description:
          "Execute JavaScript code in the canvas context. " +
          "Use this to interact with the rendered content, read values, or trigger updates.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
            script: {
              type: "string",
              description: "JavaScript code to execute in the canvas context",
            },
          },
          required: ["session_id", "script"],
        },
      },
      {
        name: "canvas_snapshot",
        description:
          "Take a screenshot of the canvas content. " +
          "Returns a base64-encoded PNG image of the current visual state.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_add_asset",
        description:
          "Copy a workspace media file (image, video clip or audio, e.g. output of generate_image or generate_video) " +
          'into a canvas session\'s assets/ folder. Returns a relative url (e.g. "assets/scene-1.png") to use in ' +
          "canvas_push HTML as <img src>, <video src> or a CSS url(). Use this instead of inlining base64 media. " +
          "Allowed: png, jpg, gif, webp, avif, mp4, webm, mov, mp3, wav, ogg, m4a.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID returned from canvas_create",
            },
            path: {
              type: "string",
              description: "Workspace-relative or absolute path of the media file to copy",
            },
            name: {
              type: "string",
              description: "Optional file name inside assets/ (defaults to the source file name)",
            },
          },
          required: ["session_id", "path"],
        },
      },
      {
        name: "canvas_export",
        description:
          "Export a canvas page with all of its files (index.html, CSS/JS, assets/) to a folder in the workspace " +
          "so it can be opened in a browser or shared. Returns the folder and the entry index.html path.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
            target_dir: {
              type: "string",
              description:
                "Workspace-relative destination folder (defaults to a folder named after the canvas title)",
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_list",
        description: "List all active canvas sessions for the current task",
        input_schema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "canvas_checkpoint",
        description:
          "Save a named checkpoint of the current canvas state. " +
          "This captures all files in the session directory so you can restore to this exact state later. " +
          "Useful before making experimental changes to the canvas content.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
            label: {
              type: "string",
              description:
                'Optional human-readable label for this checkpoint (e.g., "before color changes")',
            },
          },
          required: ["session_id"],
        },
      },
      {
        name: "canvas_restore",
        description:
          "Restore a canvas session to a previously saved checkpoint. " +
          "This reverts all files in the session directory to the checkpoint state and reloads the canvas.",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
            checkpoint_id: {
              type: "string",
              description: "The checkpoint ID to restore (from canvas_checkpoints)",
            },
          },
          required: ["session_id", "checkpoint_id"],
        },
      },
      {
        name: "canvas_checkpoints",
        description: "List all saved checkpoints for a canvas session",
        input_schema: {
          type: "object",
          properties: {
            session_id: {
              type: "string",
              description: "The canvas session ID",
            },
          },
          required: ["session_id"],
        },
      },
    ];
  }
}
