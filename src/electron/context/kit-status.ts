import { ensureWorkspaceDirectory } from "../utils/workspace-directory";
import fs from "fs";
import { promises as fsp } from "fs";
import path from "path";
import {
  GAME_BRIEF_REL_PATH,
  summarizeGameBrief,
  type GameBriefStatus,
} from "../../shared/game-brief";
import type { WorkspaceKitStatus } from "../../shared/types";
import { readGameBriefFile, rootGameDocPresent } from "./game-brief-file";
import {
  WORKSPACE_HEALTH_FILES,
  WORKSPACE_KIT_CONTRACTS,
  WORKSPACE_OPTIONAL_KIT_FILES,
} from "./kit-contracts";
import { lintKitDoc, isKitDocStale } from "./kit-linter";
import { parseKitDocument, parseKitDocumentFromString } from "./kit-parser";
import {
  getKitRevisionCount,
  getKitSnapshotRoot,
  type KitRevisionPathGuard,
} from "./kit-revisions";

export const KIT_DIR_NAME = ".cowork";
const WORKSPACE_STATE_FILE_NAME = "workspace-state.json";
const WORKSPACE_STATE_VERSION = 1;

export type KitWorkspaceState = {
  version: number;
  bootstrapSeededAt?: number;
  onboardingCompletedAt?: number;
};

export const TRACKED_KIT_DIRECTORIES = [
  path.join(KIT_DIR_NAME, "memory"),
  path.join(KIT_DIR_NAME, "memory", "hourly"),
  path.join(KIT_DIR_NAME, "memory", "weekly"),
  path.join(KIT_DIR_NAME, "projects"),
  path.join(KIT_DIR_NAME, "agents"),
] as const;

export function resolveWorkspaceStatePath(workspacePath: string): string {
  return path.join(workspacePath, KIT_DIR_NAME, WORKSPACE_STATE_FILE_NAME);
}

export async function readWorkspaceKitState(workspacePath: string): Promise<KitWorkspaceState> {
  const statePath = resolveWorkspaceStatePath(workspacePath);
  try {
    const raw = await fsp.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<KitWorkspaceState>;
    return {
      version: WORKSPACE_STATE_VERSION,
      bootstrapSeededAt:
        typeof parsed.bootstrapSeededAt === "number" ? parsed.bootstrapSeededAt : undefined,
      onboardingCompletedAt:
        typeof parsed.onboardingCompletedAt === "number" ? parsed.onboardingCompletedAt : undefined,
    };
  } catch {
    return {
      version: WORKSPACE_STATE_VERSION,
    };
  }
}

async function writeWorkspaceKitState(
  workspacePath: string,
  state: KitWorkspaceState,
): Promise<void> {
  const statePath = resolveWorkspaceStatePath(workspacePath);
  await ensureWorkspaceDirectory(workspacePath, path.dirname(statePath));
  await fsp.writeFile(statePath, JSON.stringify(state, null, 2), "utf8");
}

export async function ensureBootstrapLifecycleState(
  workspacePath: string,
  state?: KitWorkspaceState,
  pathGuard?: KitRevisionPathGuard,
): Promise<{
  state: KitWorkspaceState;
  bootstrapPresent: boolean;
}> {
  pathGuard?.(resolveWorkspaceStatePath(workspacePath), "read");
  pathGuard?.(path.join(workspacePath, KIT_DIR_NAME, "BOOTSTRAP.md"), "read");
  const current = state || (await readWorkspaceKitState(workspacePath));
  const bootstrapPath = path.join(workspacePath, KIT_DIR_NAME, "BOOTSTRAP.md");
  const bootstrapPresent = fs.existsSync(bootstrapPath);
  const next: KitWorkspaceState = { ...current, version: WORKSPACE_STATE_VERSION };
  let dirty = false;
  const now = Date.now();

  if (bootstrapPresent && !next.bootstrapSeededAt) {
    next.bootstrapSeededAt = now;
    dirty = true;
  }

  if (!bootstrapPresent && next.bootstrapSeededAt && !next.onboardingCompletedAt) {
    next.onboardingCompletedAt = now;
    dirty = true;
  }

  if (dirty) {
    pathGuard?.(resolveWorkspaceStatePath(workspacePath), "write");
    await writeWorkspaceKitState(workspacePath, next);
  }

  return { state: next, bootstrapPresent };
}

export async function computeWorkspaceKitStatus(
  workspacePath: string,
  workspaceId = workspacePath,
  options: { readOnly?: boolean; pathGuard?: KitRevisionPathGuard } = {},
): Promise<WorkspaceKitStatus> {
  const kitRoot = path.join(workspacePath, KIT_DIR_NAME);
  options.pathGuard?.(kitRoot, "read");
  options.pathGuard?.(resolveWorkspaceStatePath(workspacePath), "read");
  options.pathGuard?.(path.join(kitRoot, "BOOTSTRAP.md"), "read");
  const lifecycle = options.readOnly
    ? {
        state: await readWorkspaceKitState(workspacePath),
        bootstrapPresent: fs.existsSync(path.join(kitRoot, "BOOTSTRAP.md")),
      }
    : await ensureBootstrapLifecycleState(workspacePath, undefined, options.pathGuard);
  const trackedHealthPaths = new Set(
    WORKSPACE_HEALTH_FILES.map((fileName) => path.join(KIT_DIR_NAME, fileName)),
  );
  const trackedDirectoryPaths = new Set(TRACKED_KIT_DIRECTORIES);

  const files: WorkspaceKitStatus["files"] = [];
  let missingCount = 0;

  for (const fileName of WORKSPACE_HEALTH_FILES) {
    const contract = WORKSPACE_KIT_CONTRACTS[fileName];
    if (!contract) continue;

    const relPath = path.join(KIT_DIR_NAME, fileName);
    const absPath = path.join(workspacePath, relPath);

    options.pathGuard?.(absPath, "read");
    options.pathGuard?.(path.join(getKitSnapshotRoot(absPath), "revisions.jsonl"), "read");
    try {
      const stat = await fsp.stat(absPath);
      const parsed = parseKitDocument(absPath, contract, relPath.replace(/\\/g, "/"));
      const issues = parsed ? lintKitDoc(parsed, contract) : [];
      const stale = parsed ? isKitDocStale(parsed, contract) : false;
      files.push({
        relPath,
        exists: true,
        sizeBytes: stat.isFile() ? stat.size : undefined,
        modifiedAt: stat.mtimeMs,
        title: contract.title,
        stale,
        issues,
        revisionCount: getKitRevisionCount(absPath),
        specialHandling: contract.specialHandling,
      });
    } catch {
      missingCount += 1;
      files.push({
        relPath,
        exists: false,
        title: contract.title,
        issues: [],
        revisionCount: 0,
        specialHandling: contract.specialHandling,
      });
    }
  }

  // Optional kit files (GAME.md) are listed only when present and never counted missing.
  // They are read through the confined reader: no symbolic links, capped size.
  let gameBrief: GameBriefStatus | undefined;
  for (const fileName of WORKSPACE_OPTIONAL_KIT_FILES) {
    const contract = WORKSPACE_KIT_CONTRACTS[fileName];
    if (!contract) continue;

    const relPath = path.join(KIT_DIR_NAME, fileName);
    const absPath = path.join(workspacePath, relPath);
    options.pathGuard?.(absPath, "read");
    options.pathGuard?.(path.join(getKitSnapshotRoot(absPath), "revisions.jsonl"), "read");

    const read = readGameBriefFile(workspacePath);
    const rootGuidePresent = (() => {
      try {
        options.pathGuard?.(path.join(workspacePath, fileName), "read");
        return rootGameDocPresent(workspacePath);
      } catch {
        return false;
      }
    })();

    if (read.kind === "absent" || read.kind === "denied") {
      gameBrief = { present: false, relPath: GAME_BRIEF_REL_PATH, rootGuidePresent };
      continue;
    }

    if (read.kind === "ok") {
      const parsed = parseKitDocumentFromString(read.raw, contract, fileName, GAME_BRIEF_REL_PATH);
      files.push({
        relPath,
        exists: true,
        optional: true,
        sizeBytes: read.sizeBytes,
        modifiedAt: read.mtimeMs,
        title: contract.title,
        stale: false,
        issues: parsed ? lintKitDoc(parsed, contract) : [],
        revisionCount: getKitRevisionCount(absPath),
        specialHandling: contract.specialHandling,
      });
      gameBrief = {
        present: true,
        relPath: GAME_BRIEF_REL_PATH,
        summary: summarizeGameBrief(parsed?.rawBody ?? "", read.sizeBytes),
        rootGuidePresent,
      };
      continue;
    }

    const unreadableMessage =
      read.kind === "symlink"
        ? "symbolic link not followed"
        : read.kind === "too_large"
          ? "over 64 KB, not read"
          : "could not be read";
    files.push({
      relPath,
      exists: true,
      optional: true,
      ...(read.sizeBytes !== undefined ? { sizeBytes: read.sizeBytes } : {}),
      title: contract.title,
      stale: false,
      issues: [{ level: "warning", code: "game_unreadable", message: unreadableMessage }],
      revisionCount: 0,
      specialHandling: contract.specialHandling,
    });
    gameBrief = {
      present: true,
      relPath: GAME_BRIEF_REL_PATH,
      unreadable: read.kind,
      rootGuidePresent,
    };
  }

  for (const relPath of TRACKED_KIT_DIRECTORIES) {
    const absPath = path.join(workspacePath, relPath);
    options.pathGuard?.(absPath, "read");
    try {
      const stat = await fsp.stat(absPath);
      files.push({
        relPath,
        exists: true,
        modifiedAt: stat.mtimeMs,
      });
    } catch {
      missingCount += 1;
      files.push({ relPath, exists: false });
    }
  }

  const lintWarningCount = files.reduce(
    (sum, entry) => sum + (entry.issues?.filter((issue) => issue.level === "warning").length || 0),
    0,
  );
  const lintErrorCount = files.reduce(
    (sum, entry) => sum + (entry.issues?.filter((issue) => issue.level === "error").length || 0),
    0,
  );

  const hasTrackedKitContent =
    lifecycle.state.bootstrapSeededAt !== undefined ||
    files.some(
      (entry) =>
        entry.exists &&
        (trackedHealthPaths.has(entry.relPath) || trackedDirectoryPaths.has(entry.relPath)),
    );

  const hasKitDir = (() => {
    try {
      return fs.existsSync(kitRoot) && hasTrackedKitContent;
    } catch {
      return false;
    }
  })();

  return {
    workspaceId,
    workspacePath,
    hasKitDir,
    files,
    missingCount,
    lintWarningCount,
    lintErrorCount,
    onboarding: {
      bootstrapSeededAt: lifecycle.state.bootstrapSeededAt,
      onboardingCompletedAt: lifecycle.state.onboardingCompletedAt,
      bootstrapPresent: lifecycle.bootstrapPresent,
    },
    ...(gameBrief ? { gameBrief } : {}),
  };
}
