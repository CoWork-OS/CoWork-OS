/**
 * Confined readers for the workspace game brief (`.cowork/GAME.md`) and the two root
 * files game tasks only look at (`GAME.md`, `NEXT.md`).
 *
 * The brief is read without following symbolic links anywhere in its path and with a
 * hard size cap. Root `GAME.md` and `NEXT.md` are never opened: CoWork only notes that
 * they exist (and, for NEXT.md, when it last changed).
 */
import fs from "node:fs";
import path from "node:path";
import { GAME_BRIEF_MAX_READ_BYTES, GAME_BRIEF_REL_PATH } from "../../shared/game-brief";
import {
  ConfinedFileTooLargeError,
  confinedFilePath,
  readConfinedFileSync,
} from "../utils/confined-file";
import { createLogger } from "../utils/logger";

const logger = createLogger("GameBrief");

const ROOT_GAME_DOC = "GAME.md";
const ROOT_HANDOFF_DOC = "NEXT.md";

export type GameBriefRead =
  | { kind: "absent" }
  | { kind: "denied" }
  | { kind: "ok"; raw: string; sizeBytes: number; mtimeMs: number }
  | { kind: "symlink" | "too_large" | "error"; sizeBytes?: number };

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function isSymlinkRefusal(error: unknown): boolean {
  if (errorCode(error) === "ELOOP") return true;
  return error instanceof Error && /symbolic link/i.test(error.message);
}

function guardAllows(
  readGuard: ((absPath: string) => boolean) | undefined,
  absPath: string,
): boolean {
  if (!readGuard) return true;
  try {
    return readGuard(absPath) === true;
  } catch (error) {
    logger.debug("Read guard threw; treating the path as denied", error);
    return false;
  }
}

/** Read `.cowork/GAME.md` under the workspace, refusing links and files over the cap. */
export function readGameBriefFile(
  workspacePath: string,
  readGuard?: (absPath: string) => boolean,
): GameBriefRead {
  if (!workspacePath) return { kind: "absent" };
  const absPath = path.join(path.resolve(workspacePath), GAME_BRIEF_REL_PATH);
  if (!guardAllows(readGuard, absPath)) return { kind: "denied" };

  let target: string;
  try {
    target = confinedFilePath(workspacePath, GAME_BRIEF_REL_PATH);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { kind: "absent" };
    if (isSymlinkRefusal(error)) return { kind: "symlink" };
    logger.debug("Could not resolve the game brief path", error);
    return { kind: "error" };
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(target);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { kind: "absent" };
    logger.debug("Could not stat the game brief", error);
    return { kind: "error" };
  }
  if (stat.isSymbolicLink()) return { kind: "symlink" };
  if (!stat.isFile()) return { kind: "error" };
  if (stat.size > GAME_BRIEF_MAX_READ_BYTES) return { kind: "too_large", sizeBytes: stat.size };

  try {
    const raw = readConfinedFileSync(workspacePath, GAME_BRIEF_REL_PATH, {
      maxBytes: GAME_BRIEF_MAX_READ_BYTES,
    });
    return { kind: "ok", raw, sizeBytes: Buffer.byteLength(raw, "utf8"), mtimeMs: stat.mtimeMs };
  } catch (error) {
    if (error instanceof ConfinedFileTooLargeError) {
      return { kind: "too_large", sizeBytes: error.sizeBytes };
    }
    if (errorCode(error) === "ENOENT") return { kind: "absent" };
    if (isSymlinkRefusal(error)) return { kind: "symlink" };
    logger.debug("Could not read the game brief", error);
    return { kind: "error" };
  }
}

/**
 * Whether a game brief may exist, failing closed: only a clean "not found" is false. A
 * linked `.cowork`, a permission error or anything unexpected counts as present, so the
 * paid-generation gate stays on when CoWork cannot tell.
 */
export function gameBriefExistsFailClosed(workspacePath: string): boolean {
  if (!workspacePath) return false;
  try {
    fs.lstatSync(confinedFilePath(workspacePath, GAME_BRIEF_REL_PATH));
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    logger.debug("Game brief presence is unclear; treating it as present", error);
    return true;
  }
}

function regularFileStat(
  workspacePath: string,
  fileName: string,
  readGuard?: (absPath: string) => boolean,
): fs.Stats | null {
  if (!workspacePath) return null;
  const absPath = path.join(path.resolve(workspacePath), fileName);
  if (!guardAllows(readGuard, absPath)) return null;
  try {
    const stat = fs.lstatSync(absPath);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

/** A regular `GAME.md` at the workspace root (links ignored). The file is never read. */
export function rootGameDocPresent(
  workspacePath: string,
  readGuard?: (absPath: string) => boolean,
): boolean {
  return regularFileStat(workspacePath, ROOT_GAME_DOC, readGuard) !== null;
}

function localDate(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Local `YYYY-MM-DD` of the last change to a regular root `NEXT.md`, or null. CoWork
 * never reads the handoff note itself.
 */
export function nextHandoffDate(
  workspacePath: string,
  readGuard?: (absPath: string) => boolean,
): string | null {
  const stat = regularFileStat(workspacePath, ROOT_HANDOFF_DOC, readGuard);
  return stat ? localDate(stat.mtimeMs) : null;
}
