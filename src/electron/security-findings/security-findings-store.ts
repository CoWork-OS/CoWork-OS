import { constants as fsConstants, promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { isProtectedWorkspacePath } from "../security/access-profile-paths";
import {
  FINDING_FINGERPRINT_RE,
  SECURITY_TRIAGE_FILE,
  applyTriageDecision,
  emptyTriage,
  isSecurityFindingsPath,
  isTriageStatus,
  parseAuditRun,
  parseSecurityFindings,
  parseTriage,
  type SecurityFindingsResult,
  type SecurityTriage,
  type SecurityTriageResult,
  type TriageStatus,
} from "../../shared/security-findings";

const MAX_FINDINGS_BYTES = 10 * 1024 * 1024;
const MAX_SIDE_FILE_BYTES = 1024 * 1024;
const MAX_STORE_BYTES = 8 * 1024 * 1024;
/** Findings files whose decisions are kept; the ones decided longest ago go first. */
const MAX_STORED_FILES = 300;
const STORE_FILE = "triage.json";

export interface SecurityFindingsDeps {
  /** Paths of the workspaces the person has set up. Only files inside one are read or written. */
  listWorkspacePaths: () => Promise<string[]>;
  /**
   * The app's own folder for the person's decisions (in its user data, outside every
   * workspace). It is the record the workbench trusts; the triage.json written beside the
   * findings is only a copy for the next audit to read.
   */
  storeDir: string;
}

interface ResolvedFindingsFile {
  /** Real path of findings.json. */
  findingsPath: string;
  folder: string;
  workspaceRoot: string;
  relativePath: string;
}

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await fs.realpath(target);
  } catch {
    return null;
  }
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Read a regular file without following a link at its name and without blocking on a pipe,
 * up to `maxBytes`. Returns null when it is missing, not a plain file or too large.
 */
async function readRegularFile(target: string, maxBytes: number): Promise<string | null> {
  const flags =
    fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(target, flags);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * The findings file the renderer named, checked: the workspace must be one the person set up,
 * the file must resolve (links followed) to `security-audit/findings.json` inside it, and it
 * must not be in a protected folder such as `.git` or `.cowork/policy`.
 *
 * The workbench is the person's own UI acting on their own workspace, so this checks the
 * workspace list directly rather than an agent's task scope or access profile.
 */
async function resolveFindingsFile(
  deps: SecurityFindingsDeps,
  filePath: unknown,
  workspacePath: unknown,
): Promise<ResolvedFindingsFile | { error: string }> {
  if (typeof filePath !== "string" || !filePath.trim() || filePath.length > 4096) {
    return { error: "A findings file is required." };
  }
  if (typeof workspacePath !== "string" || !workspacePath.trim()) {
    return { error: "A workspace is required." };
  }
  const requestedRoot = await realpathOrNull(path.resolve(workspacePath));
  if (!requestedRoot) return { error: "The workspace folder doesn't exist." };
  const known = await Promise.all(
    (await deps.listWorkspacePaths()).map((candidate) =>
      candidate ? realpathOrNull(path.resolve(candidate)) : Promise.resolve(null),
    ),
  );
  if (!known.includes(requestedRoot)) return { error: "That folder isn't one of your workspaces." };

  const lexical = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(requestedRoot, filePath);
  const findingsPath = await realpathOrNull(lexical);
  if (!findingsPath || !isWithin(requestedRoot, findingsPath)) {
    return { error: "The findings file isn't inside this workspace." };
  }
  if (!isSecurityFindingsPath(findingsPath)) {
    return { error: "Only a security audit's findings.json can be opened here." };
  }
  if (isProtectedWorkspacePath(requestedRoot, findingsPath)) {
    return { error: "This folder is protected." };
  }
  return {
    findingsPath,
    folder: path.dirname(findingsPath),
    workspaceRoot: requestedRoot,
    relativePath: path.relative(requestedRoot, findingsPath).split(path.sep).join("/"),
  };
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readFindings(resolved: ResolvedFindingsFile) {
  const text = await readRegularFile(resolved.findingsPath, MAX_FINDINGS_BYTES);
  if (text === null) return { error: "The findings file couldn't be read, or is too large." };
  const json = parseJson(text);
  if (json === null) return { error: "The findings file isn't valid JSON." };
  return parseSecurityFindings(json);
}

// ---- The person's decisions, kept in the app's own folder ----

interface StoreFile {
  version: 1;
  files: Record<string, SecurityTriage>;
}

function storePath(deps: SecurityFindingsDeps): string {
  return path.join(deps.storeDir, STORE_FILE);
}

async function readStore(deps: SecurityFindingsDeps): Promise<StoreFile> {
  const json = parseJson(await readRegularFile(storePath(deps), MAX_STORE_BYTES));
  const store: StoreFile = { version: 1, files: {} };
  if (typeof json !== "object" || json === null || Array.isArray(json)) return store;
  const files = (json as { files?: unknown }).files;
  if (typeof files !== "object" || files === null || Array.isArray(files)) return store;
  for (const [key, value] of Object.entries(files)) {
    if (path.isAbsolute(key) && isSecurityFindingsPath(key)) store.files[key] = parseTriage(value);
  }
  return store;
}

function latestDecision(triage: SecurityTriage): string {
  return Object.values(triage.decisions).reduce(
    (latest, decision) => (decision.decidedAt > latest ? decision.decidedAt : latest),
    "",
  );
}

/** Write a JSON file in `folder` through a new temp file and a rename (never through a link). */
async function writeJsonAtomically(folder: string, name: string, value: unknown): Promise<void> {
  const target = path.join(folder, name);
  try {
    if (!(await fs.lstat(target)).isFile()) throw new Error(`${name} isn't a plain file`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }
  const temp = path.join(folder, `.${name}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx", mode: 0o644 });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function writeStore(deps: SecurityFindingsDeps, store: StoreFile): Promise<void> {
  const entries = Object.entries(store.files).filter(
    ([, triage]) => Object.keys(triage.decisions).length > 0,
  );
  entries.sort((a, b) => latestDecision(b[1]).localeCompare(latestDecision(a[1])));
  const kept: StoreFile = {
    version: 1,
    files: Object.fromEntries(entries.slice(0, MAX_STORED_FILES)),
  };
  await fs.mkdir(deps.storeDir, { recursive: true, mode: 0o700 });
  await writeJsonAtomically(deps.storeDir, STORE_FILE, kept);
}

/**
 * Copy the decisions beside the findings for the next audit to read. The folder is checked
 * again right before writing, in case it was swapped for a link since the first check.
 */
async function exportTriage(resolved: ResolvedFindingsFile, triage: SecurityTriage) {
  const folder = await realpathOrNull(resolved.folder);
  if (
    folder !== resolved.folder ||
    !isWithin(resolved.workspaceRoot, folder) ||
    isProtectedWorkspacePath(resolved.workspaceRoot, path.join(folder, SECURITY_TRIAGE_FILE))
  ) {
    throw new Error("The findings folder changed.");
  }
  await writeJsonAtomically(folder, SECURITY_TRIAGE_FILE, triage);
}

// One store write at a time, so two quick clicks don't lose a decision.
let storeQueue: Promise<unknown> = Promise.resolve();

export async function loadSecurityFindings(
  deps: SecurityFindingsDeps,
  input: { filePath?: unknown; workspacePath?: unknown },
): Promise<SecurityFindingsResult> {
  try {
    const resolved = await resolveFindingsFile(deps, input?.filePath, input?.workspacePath);
    if ("error" in resolved) return { success: false, error: resolved.error };
    const parsed = await readFindings(resolved);
    if ("error" in parsed) return { success: false, error: parsed.error };
    const [runText, store, report] = await Promise.all([
      readRegularFile(path.join(resolved.folder, "run.json"), MAX_SIDE_FILE_BYTES),
      readStore(deps),
      fs
        .lstat(path.join(resolved.folder, "REPORT.md"))
        .then((stat) => stat.isFile())
        .catch(() => false),
    ]);
    const triage = Object.prototype.hasOwnProperty.call(store.files, resolved.findingsPath)
      ? store.files[resolved.findingsPath]
      : emptyTriage();
    return {
      success: true,
      data: {
        relativePath: resolved.relativePath,
        findings: parsed.findings,
        skipped: parsed.skipped,
        run: parseAuditRun(parseJson(runText)),
        triage,
        hasReport: report,
      },
    };
  } catch {
    return { success: false, error: "Could not read the findings." };
  }
}

/** Record the person's decision about one finding, and copy the decisions beside the findings. */
export async function setSecurityFindingTriage(
  deps: SecurityFindingsDeps,
  input: {
    filePath?: unknown;
    workspacePath?: unknown;
    fingerprint?: unknown;
    status?: unknown;
  },
): Promise<SecurityTriageResult> {
  const fingerprint = typeof input?.fingerprint === "string" ? input.fingerprint : "";
  if (!FINDING_FINGERPRINT_RE.test(fingerprint)) {
    return { success: false, error: "Unknown finding." };
  }
  const status = input?.status;
  if (status !== "open" && !isTriageStatus(status)) {
    return { success: false, error: "Unknown decision." };
  }
  try {
    const resolved = await resolveFindingsFile(deps, input?.filePath, input?.workspacePath);
    if ("error" in resolved) return { success: false, error: resolved.error };
    const parsed = await readFindings(resolved);
    if ("error" in parsed) return { success: false, error: parsed.error };
    if (!parsed.findings.some((finding) => finding.fingerprint === fingerprint)) {
      return { success: false, error: "That finding isn't in this file." };
    }
    const run = storeQueue.then(async () => {
      const store = await readStore(deps);
      const current = Object.prototype.hasOwnProperty.call(store.files, resolved.findingsPath)
        ? store.files[resolved.findingsPath]
        : emptyTriage();
      const next = applyTriageDecision(current, fingerprint, status as TriageStatus | "open");
      store.files[resolved.findingsPath] = next;
      await writeStore(deps, store);
      return next;
    });
    storeQueue = run.catch(() => undefined);
    const triage = await run;
    // The copy beside the findings is a convenience for the next audit; the decision stands
    // even if it can't be written.
    await exportTriage(resolved, triage).catch(() => undefined);
    return { success: true, triage };
  } catch {
    return { success: false, error: "Could not save the decision." };
  }
}
