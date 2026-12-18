/**
 * A shallow look at the workspace root for signs of a game project.
 *
 * One root directory listing (names and entry types only), a few `lstat` calls and, at
 * most, one bounded read of a root `package.json`. It never recurses, never follows a
 * symbolic link and asks the task's read guard before touching any path. Any error
 * gives the empty probe, so a broken workspace never turns game mode on.
 */
import fs from "node:fs";
import path from "node:path";
import { gameBriefExistsFailClosed, rootGameDocPresent } from "../../context/game-brief-file";
import { GAME_BRIEF_REL_PATH } from "../../../shared/game-brief";
import { readConfinedFileSync } from "../../utils/confined-file";
import { createLogger } from "../../utils/logger";

const logger = createLogger("GameWorkspaceProbe");

export interface GameWorkspaceProbe {
  marker: "native" | "web" | "weak" | "none";
  /** Engine or framework name, for native and web markers. */
  engine?: string;
  /** Where the engine was seen, e.g. "project.godot at the workspace root". */
  engineEvidence?: string;
  briefPresent: boolean;
  rootGuidePresent: boolean;
  hasRootHtml: boolean;
  rootEntryCount: number;
}

/** Root entries looked at; a larger root is still listed, only the first ones count. */
const MAX_ROOT_ENTRIES = 500;
/** A root package.json above this size is not parsed. */
export const GAME_PROBE_PACKAGE_JSON_MAX_BYTES = 256 * 1024;

/** Dependencies that make a web game project. */
const WEB_GAME_DEPENDENCIES: ReadonlyArray<readonly [string, string]> = [
  ["phaser", "Phaser"],
  ["pixi.js", "PixiJS"],
  ["kaboom", "Kaboom"],
  ["kaplay", "KAPLAY"],
  ["excalibur", "Excalibur"],
  ["@babylonjs/core", "Babylon.js"],
];

/**
 * Dependencies common in games but also in ordinary apps (CoWork itself uses three), so
 * they never activate game mode on their own.
 */
const WEAK_GAME_DEPENDENCIES: readonly string[] = [
  "three",
  "@react-three/fiber",
  "matter-js",
  "cannon-es",
  "howler",
];

/** File names put in prompt text must be plain; anything else is described generically. */
const SAFE_FILE_NAME = /^[A-Za-z0-9 _.-]{1,60}$/;

function emptyProbe(): GameWorkspaceProbe {
  return {
    marker: "none",
    briefPresent: false,
    rootGuidePresent: false,
    hasRootHtml: false,
    rootEntryCount: 0,
  };
}

function guardAllows(
  readGuard: ((absPath: string) => boolean) | undefined,
  absPath: string,
): boolean {
  if (!readGuard) return true;
  try {
    return readGuard(absPath) === true;
  } catch {
    return false;
  }
}

function isRegularFile(absPath: string): boolean {
  try {
    return fs.lstatSync(absPath).isFile();
  } catch {
    return false;
  }
}

function dependencyNames(root: string, readGuard?: (absPath: string) => boolean): Set<string> {
  const names = new Set<string>();
  const absPath = path.join(root, "package.json");
  if (!guardAllows(readGuard, absPath)) return names;
  let raw: string;
  try {
    raw = readConfinedFileSync(root, "package.json", {
      maxBytes: GAME_PROBE_PACKAGE_JSON_MAX_BYTES,
    });
  } catch {
    // Missing, linked, too large or unreadable: no dependency signal.
    return names;
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const key of ["dependencies", "devDependencies"]) {
      const deps = parsed?.[key];
      if (deps && typeof deps === "object" && !Array.isArray(deps)) {
        for (const name of Object.keys(deps)) names.add(name);
      }
    }
  } catch {
    // Not JSON: no dependency signal.
  }
  return names;
}

function probeRoot(
  root: string,
  readGuard: ((absPath: string) => boolean) | undefined,
  probe: GameWorkspaceProbe,
): void {
  if (!guardAllows(readGuard, root)) return;
  const entries = fs.readdirSync(root, { withFileTypes: true }).slice(0, MAX_ROOT_ENTRIES);
  probe.rootEntryCount = entries.length;

  const files = new Set<string>();
  const dirs = new Set<string>();
  let uproject: string | undefined;
  for (const entry of entries) {
    // Dirent types come from the directory listing itself, so links are never followed.
    if (entry.isFile()) {
      files.add(entry.name);
      const lower = entry.name.toLowerCase();
      if (lower.endsWith(".html") || lower.endsWith(".htm")) probe.hasRootHtml = true;
      if (lower.endsWith(".uproject") && !uproject) uproject = entry.name;
    } else if (entry.isDirectory()) {
      dirs.add(entry.name);
    }
  }

  if (files.has("project.godot") && guardAllows(readGuard, path.join(root, "project.godot"))) {
    probe.marker = "native";
    probe.engine = "Godot";
    probe.engineEvidence = "project.godot at the workspace root";
    return;
  }
  if (uproject && guardAllows(readGuard, path.join(root, uproject))) {
    probe.marker = "native";
    probe.engine = "Unreal";
    probe.engineEvidence = SAFE_FILE_NAME.test(uproject)
      ? `${uproject} at the workspace root`
      : "a .uproject file at the workspace root";
    return;
  }
  if (dirs.has("ProjectSettings") && dirs.has("Assets")) {
    const versionFile = path.join(root, "ProjectSettings", "ProjectVersion.txt");
    if (guardAllows(readGuard, versionFile) && isRegularFile(versionFile)) {
      probe.marker = "native";
      probe.engine = "Unity";
      probe.engineEvidence = "ProjectSettings/ProjectVersion.txt and Assets/ at the workspace root";
      return;
    }
  }

  if (!files.has("package.json")) return;
  const deps = dependencyNames(root, readGuard);
  for (const [dependency, engine] of WEB_GAME_DEPENDENCIES) {
    if (deps.has(dependency)) {
      probe.marker = "web";
      probe.engine = engine;
      probe.engineEvidence = `${dependency} in package.json`;
      return;
    }
  }
  if (WEAK_GAME_DEPENDENCIES.some((dependency) => deps.has(dependency))) {
    probe.marker = "weak";
  }
}

/** Look at the workspace root for an engine project, a game brief and a root guide. */
export function probeGameWorkspace(
  workspacePath: string | undefined,
  readGuard?: (absPath: string) => boolean,
): GameWorkspaceProbe {
  const probe = emptyProbe();
  if (!workspacePath) return probe;
  try {
    const root = path.resolve(workspacePath);
    probeRoot(root, readGuard, probe);
    probe.briefPresent =
      guardAllows(readGuard, path.join(root, GAME_BRIEF_REL_PATH)) &&
      gameBriefExistsFailClosed(root);
    probe.rootGuidePresent = rootGameDocPresent(root, readGuard);
    return probe;
  } catch (error) {
    logger.debug("Game workspace probe failed; treating the workspace as not a game", error);
    return emptyProbe();
  }
}
