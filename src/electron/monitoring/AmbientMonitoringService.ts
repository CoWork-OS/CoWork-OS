import chokidar, { type FSWatcher } from "chokidar";
import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { createHash } from "crypto";
import { GoogleWorkspaceSettingsManager } from "../settings/google-workspace-manager";
import { googleCalendarRequest } from "../utils/google-calendar-api";
import type { ActivityType } from "../../shared/types";
import type { TriggerEvent } from "../triggers/types";
import {
  FileChangeGatherer,
  summarizeFileChanges,
  type FileChangeBatch,
  type FileChangeType,
} from "./file-changes";

const execFileAsync = promisify(execFile);
const GIT_POLL_MS = 5 * 60 * 1000;
const CALENDAR_POLL_MS = 10 * 60 * 1000;
const ROOT_WATCH_DEPTH = 2;
const TARGET_WATCH_DEPTH = 6;
const MAX_MONITORED_WORKSPACES = 6;
/** Up to this many files changed together are listed one by one; more become one entry. */
const MAX_FILES_LISTED = 5;
/** Paths kept with the entry of a larger change, as examples. */
const SAMPLE_PATHS = 20;
const CANDIDATE_WATCH_DIRS = [
  ".cowork",
  "src",
  "app",
  "apps",
  "frontend",
  "backend",
  "server",
  "client",
  "lib",
  "packages",
  "scripts",
  "docs",
  "config",
];
const ROOT_PROJECT_MARKERS = [
  ".git",
  ".cowork",
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
];
const BLOCKED_ROOT_PATHS = new Set(
  [
    "/Applications",
    os.homedir(),
    path.join(os.homedir(), "Desktop"),
    path.join(os.homedir(), "Downloads"),
    path.join(os.homedir(), "Documents"),
  ].map((entry) => path.resolve(entry)),
);
const BLOCKED_ROOT_BASENAMES = new Set(["applications", "desktop", "downloads", "documents"]);

export interface AmbientWorkspaceContext {
  workspaceId: string;
  workspacePath: string;
  name?: string;
}

export interface AmbientMonitoringServiceDeps {
  listWorkspaces: () => AmbientWorkspaceContext[];
  getDefaultWorkspaceId: () => string | undefined;
  recordActivity: (params: {
    workspaceId: string;
    activityType: ActivityType;
    title: string;
    description?: string;
    metadata?: Record<string, unknown>;
  }) => void;
  /** Events that arrived together, in order. */
  emitTriggers: (events: TriggerEvent[]) => void;
  /** Files changed: memories saved from them may be out of date. Paths are relative. */
  recheckSources: (params: { workspaceId: string; workspacePath: string; paths: string[] }) => void;
  /** `workspaceId` and `category` let Heartbeat merge wakes whose text embeds paths. */
  wakeHeartbeats: (params: {
    text: string;
    mode?: "now" | "next-heartbeat";
    workspaceId?: string;
    category?: string;
  }) => void;
  captureAwarenessEvent?: (params: {
    source: "files" | "git" | "calendar";
    workspaceId?: string;
    title: string;
    summary: string;
    sensitivity?: "low" | "medium" | "high";
    payload?: Record<string, unknown>;
    tags?: string[];
  }) => void;
  log?: (...args: unknown[]) => void;
}

type GitSnapshot = {
  branch: string;
  dirtyCount: number;
  fingerprint: string;
};

export class AmbientMonitoringService {
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly gitSnapshots = new Map<string, GitSnapshot>();
  private readonly blockedRootSkips = new Set<string>();
  private readonly noProjectMarkerSkips = new Set<string>();
  private skipSummaryLogged = false;
  private calendarFingerprint = "";
  private gitTimer: NodeJS.Timeout | null = null;
  private calendarTimer: NodeJS.Timeout | null = null;
  private readonly workspaces = new Map<string, AmbientWorkspaceContext>();
  private readonly fileChanges = new FileChangeGatherer((workspaceId, batch) => {
    const workspace = this.workspaces.get(workspaceId);
    if (workspace) this.reportFileChanges(workspace, batch);
  });

  constructor(private readonly deps: AmbientMonitoringServiceDeps) {}

  async start(): Promise<void> {
    this.startFileWatchers();
    void this.pollGit().catch(() => {});
    void this.pollCalendars().catch(() => {});
    this.gitTimer = setInterval(() => {
      void this.pollGit().catch(() => {});
    }, GIT_POLL_MS);
    this.calendarTimer = setInterval(() => {
      void this.pollCalendars().catch(() => {});
    }, CALENDAR_POLL_MS);
  }

  async stop(): Promise<void> {
    for (const watcher of this.watchers.values()) {
      await watcher.close().catch(() => {});
    }
    this.watchers.clear();
    this.fileChanges.flush();
    if (this.gitTimer) clearInterval(this.gitTimer);
    if (this.calendarTimer) clearInterval(this.calendarTimer);
    this.gitTimer = null;
    this.calendarTimer = null;
  }

  private startFileWatchers(): void {
    // Reset skip-tracking so each invocation produces an accurate summary of
    // paths skipped during that specific call (rather than accumulating across
    // multiple startFileWatchers calls when workspaces are added dynamically).
    this.blockedRootSkips.clear();
    this.noProjectMarkerSkips.clear();
    this.skipSummaryLogged = false;

    for (const workspace of this.getMonitoredWorkspaces()) {
      if (!workspace.workspacePath || this.watchers.has(workspace.workspaceId)) continue;
      const watchTargets = this.resolveWatchTargets(workspace.workspacePath);
      if (!watchTargets || watchTargets.paths.length === 0) continue;
      const watcher = chokidar.watch(watchTargets.paths, {
        ignoreInitial: true,
        depth: watchTargets.depth,
        ignorePermissionErrors: true,
        ignored: [
          /(^|[/\\])\../,
          /node_modules/,
          /dist/,
          /release/,
          /coverage/,
          /\.next/,
          /\.turbo/,
          /\.cache/,
          /\.git/,
          /\.cowork[/\\]memory/,
        ],
      });
      watcher.on("add", (filePath) => this.handleFileChange(workspace, "file_created", filePath));
      watcher.on("change", (filePath) =>
        this.handleFileChange(workspace, "file_modified", filePath),
      );
      watcher.on("unlink", (filePath) =>
        this.handleFileChange(workspace, "file_deleted", filePath),
      );
      watcher.on("error", (error) => {
        this.deps.log?.(
          `[AmbientMonitoring] File watcher disabled for ${workspace.workspacePath}: ${error instanceof Error ? error.message : String(error)}`,
        );
        void watcher.close().catch(() => {});
        this.watchers.delete(workspace.workspaceId);
      });
      this.watchers.set(workspace.workspaceId, watcher);
    }
    this.logSkipSummary();
  }

  private getMonitoredWorkspaces(): AmbientWorkspaceContext[] {
    const candidates = this.deps
      .listWorkspaces()
      .filter((workspace) => this.shouldMonitorWorkspace(workspace));
    if (candidates.length <= MAX_MONITORED_WORKSPACES) {
      return candidates;
    }

    const selected: AmbientWorkspaceContext[] = [];
    const seenIds = new Set<string>();
    const defaultWorkspaceId = this.deps.getDefaultWorkspaceId();

    const push = (workspace: AmbientWorkspaceContext | undefined) => {
      if (!workspace || seenIds.has(workspace.workspaceId)) return;
      seenIds.add(workspace.workspaceId);
      selected.push(workspace);
    };

    push(candidates.find((workspace) => workspace.workspaceId === defaultWorkspaceId));
    for (const workspace of candidates) {
      if (selected.length >= MAX_MONITORED_WORKSPACES) break;
      push(workspace);
    }

    return selected;
  }

  private shouldMonitorWorkspace(workspace: AmbientWorkspaceContext): boolean {
    const workspacePath = workspace.workspacePath?.trim();
    if (!workspacePath) return false;
    const normalized = path.resolve(workspacePath);
    if (this.isBlockedRootPath(normalized)) {
      this.blockedRootSkips.add(normalized);
      return false;
    }
    try {
      return fs.existsSync(normalized);
    } catch {
      return false;
    }
  }

  private isBlockedRootPath(workspacePath: string): boolean {
    const normalized = path.resolve(workspacePath);
    if (BLOCKED_ROOT_PATHS.has(normalized)) return true;

    const base = path.basename(normalized).toLowerCase();
    if (BLOCKED_ROOT_BASENAMES.has(base)) {
      return true;
    }

    return (
      base === "documents" &&
      normalized.includes(path.join("Mobile Documents", "com~apple~CloudDocs"))
    );
  }

  private resolveWatchTargets(workspacePath: string): { paths: string[]; depth: number } | null {
    const paths = CANDIDATE_WATCH_DIRS.map((entry) => path.join(workspacePath, entry)).filter(
      (entry) => {
        try {
          return fs.existsSync(entry);
        } catch {
          return false;
        }
      },
    );

    if (paths.length > 0) {
      return {
        paths,
        depth: TARGET_WATCH_DEPTH,
      };
    }

    const hasProjectMarker = ROOT_PROJECT_MARKERS.some((entry) => {
      try {
        return fs.existsSync(path.join(workspacePath, entry));
      } catch {
        return false;
      }
    });

    if (!hasProjectMarker) {
      this.noProjectMarkerSkips.add(path.resolve(workspacePath));
      return null;
    }

    return {
      paths: [workspacePath],
      depth: ROOT_WATCH_DEPTH,
    };
  }

  private logSkipSummary(): void {
    if (this.skipSummaryLogged) return;
    this.skipSummaryLogged = true;

    if (this.blockedRootSkips.size > 0) {
      const blockedRoots = Array.from(this.blockedRootSkips).sort();
      this.deps.log?.(
        `[AmbientMonitoring] Skipped ${blockedRoots.length} broad workspace root(s): ${blockedRoots.join(", ")}`,
      );
    }

    if (this.noProjectMarkerSkips.size > 0) {
      const skippedRoots = Array.from(this.noProjectMarkerSkips).sort();
      this.deps.log?.(
        `[AmbientMonitoring] Skipped ${skippedRoots.length} root-level workspace watch(es) with no project markers: ${skippedRoots.join(", ")}`,
      );
    }
  }

  private handleFileChange(
    workspace: AmbientWorkspaceContext,
    type: FileChangeType,
    filePath: string,
  ): void {
    this.workspaces.set(workspace.workspaceId, workspace);
    this.fileChanges.add(workspace.workspaceId, {
      type,
      path: path.relative(workspace.workspacePath, filePath) || path.basename(filePath),
    });
  }

  private reportFileChanges(
    { workspaceId, workspacePath, name }: AmbientWorkspaceContext,
    { seen, net }: FileChangeBatch,
  ): void {
    // Rules and waiting agents match on the path, so they get every change.
    this.deps.emitTriggers(
      seen.map((change) => ({
        source: "file_change",
        timestamp: change.at,
        fields: { workspaceId, path: change.path, eventType: change.type },
      })),
    );
    if (net.length === 0) return;
    this.deps.recheckSources({ workspaceId, workspacePath, paths: net.map(({ path }) => path) });

    let wake: string;
    if (net.length <= MAX_FILES_LISTED) {
      for (const change of net) {
        const verb = change.type.replace("file_", "");
        this.deps.recordActivity({
          workspaceId,
          activityType: change.type,
          title: `Workspace file ${verb}`,
          description: change.path,
          metadata: { path: change.path },
        });
        this.deps.captureAwarenessEvent?.({
          source: "files",
          workspaceId,
          title: `File ${verb}`,
          summary: change.path,
          sensitivity: "low",
          payload: { path: change.path, eventType: change.type },
          tags: ["context"],
        });
      }
      wake = net.map((change) => `${change.type} ${change.path}`).join(", ");
    } else {
      const { activityType, title, description, counts } = summarizeFileChanges(net);
      const paths = net.slice(0, SAMPLE_PATHS).map((change) => change.path);
      this.deps.recordActivity({
        workspaceId,
        activityType,
        title,
        description,
        metadata: { count: net.length, ...counts, paths },
      });
      this.deps.captureAwarenessEvent?.({
        source: "files",
        workspaceId,
        title,
        summary: description,
        sensitivity: "low",
        payload: { path: paths[0], eventType: activityType, count: net.length },
        tags: ["context"],
      });
      wake = `${title}: ${description}`;
    }
    this.deps.wakeHeartbeats({
      text: `Workspace file change detected in ${name || workspaceId}: ${wake}`,
      mode: "next-heartbeat",
      workspaceId,
      category: "file_change",
    });
  }

  private async pollGit(): Promise<void> {
    for (const workspace of this.getMonitoredWorkspaces()) {
      const snapshot = await this.getGitSnapshot(workspace.workspacePath);
      if (!snapshot) continue;
      const prev = this.gitSnapshots.get(workspace.workspaceId);
      this.gitSnapshots.set(workspace.workspaceId, snapshot);
      if (!prev || prev.fingerprint === snapshot.fingerprint) continue;

      const description = `${snapshot.branch} | ${snapshot.dirtyCount} changed file(s)`;
      this.deps.recordActivity({
        workspaceId: workspace.workspaceId,
        activityType: "info",
        title: "Git workspace state changed",
        description,
        metadata: { branch: snapshot.branch, dirtyCount: snapshot.dirtyCount },
      });
      this.deps.emitTriggers([
        {
          source: "connector_event",
          timestamp: Date.now(),
          fields: {
            workspaceId: workspace.workspaceId,
            kind: "git",
            branch: snapshot.branch,
            dirtyCount: snapshot.dirtyCount,
          },
        },
      ]);
      this.deps.wakeHeartbeats({
        text: `Git state changed in ${workspace.name || workspace.workspaceId}: ${description}`,
        mode: "next-heartbeat",
        workspaceId: workspace.workspaceId,
        category: "git",
      });
      this.deps.captureAwarenessEvent?.({
        source: "git",
        workspaceId: workspace.workspaceId,
        title: "Git state changed",
        summary: description,
        sensitivity: "low",
        payload: { branch: snapshot.branch, dirtyCount: snapshot.dirtyCount },
        tags: ["context"],
      });
    }
  }

  private async getGitSnapshot(workspacePath: string): Promise<GitSnapshot | null> {
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["-C", workspacePath, "status", "--short", "--branch"],
        {
          timeout: 10_000,
          maxBuffer: 256 * 1024,
        },
      );
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length === 0) return null;
      const branchLine = lines[0].replace(/^##\s*/, "").trim();
      const dirtyCount = Math.max(0, lines.length - 1);
      const fingerprint = createHash("sha1").update(stdout).digest("hex");
      return { branch: branchLine, dirtyCount, fingerprint };
    } catch {
      return null;
    }
  }

  private async pollCalendars(): Promise<void> {
    const workspaceId = this.deps.getDefaultWorkspaceId();
    if (!workspaceId) return;

    const snapshots = await Promise.all([
      this.getGoogleCalendarSnapshot(),
      this.getAppleCalendarSnapshot(),
    ]);
    const combined = snapshots.filter(Boolean).join("\n");
    if (!combined) return;
    const fingerprint = createHash("sha1").update(combined).digest("hex");
    if (!this.calendarFingerprint) {
      this.calendarFingerprint = fingerprint;
      return;
    }
    if (this.calendarFingerprint === fingerprint) return;
    this.calendarFingerprint = fingerprint;

    this.deps.recordActivity({
      workspaceId,
      activityType: "info",
      title: "Calendar events changed",
      description: "Upcoming events were updated in connected calendars.",
      metadata: { providers: ["google-calendar", "apple-calendar"] },
    });
    this.deps.emitTriggers([
      {
        source: "connector_event",
        timestamp: Date.now(),
        fields: {
          workspaceId,
          kind: "calendar",
          providers: "google-calendar,apple-calendar",
        },
      },
    ]);
    this.deps.wakeHeartbeats({
      text: "Calendar events changed across connected calendars.",
      mode: "next-heartbeat",
      category: "calendar",
    });
    this.deps.captureAwarenessEvent?.({
      source: "calendar",
      workspaceId,
      title: "Calendar events changed",
      summary: "Upcoming events were updated in connected calendars.",
      sensitivity: "medium",
      payload: { providers: ["google-calendar", "apple-calendar"] },
      tags: ["deadline"],
    });
  }

  private async getGoogleCalendarSnapshot(): Promise<string> {
    try {
      const settings = GoogleWorkspaceSettingsManager.loadSettings();
      if (!settings.enabled) return "";
      const now = new Date();
      const later = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const result = await googleCalendarRequest(settings, {
        method: "GET",
        path: "/calendars/primary/events",
        query: {
          timeMin: now.toISOString(),
          timeMax: later.toISOString(),
          maxResults: 10,
          singleEvents: true,
          orderBy: "startTime",
        },
      });
      return JSON.stringify(result?.data?.items || []);
    } catch {
      return "";
    }
  }

  private async getAppleCalendarSnapshot(): Promise<string> {
    if (os.platform() !== "darwin") return "";
    const script = `
      tell application "Calendar"
        set nowDate to current date
        set endDate to nowDate + (24 * hours)
        set outRows to {}
        repeat with c in calendars
          try
            set evs to (every event of c whose start date >= nowDate and start date <= endDate)
            repeat with e in evs
              set end of outRows to ((name of c) & "|" & (summary of e) & "|" & ((start date of e) as string))
            end repeat
          end try
        end repeat
        return outRows as string
      end tell
    `;
    try {
      const { stdout } = await execFileAsync("osascript", ["-e", script], {
        timeout: 15_000,
        maxBuffer: 256 * 1024,
      });
      return stdout.trim();
    } catch {
      return "";
    }
  }
}
