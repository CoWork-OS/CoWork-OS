import { randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import { hasHiddenSegment } from "../../shared/answer-surfaces/data";
import { personalAppSourceByteLimit } from "../../shared/personal-app-source";
import type { PersonalAppImportFolder, PersonalAppScope } from "../../shared/personal-apps";
import type { Workspace } from "../../shared/types";
import {
  evaluateWorkspaceFilesystemAccess,
  isAccessPathWithin,
} from "../security/access-profile-paths";
import { getUserDataRootDir } from "../utils/user-data-dir";

type Selection = PersonalAppScope & { expectedRevision: number };
type Candidate = PersonalAppImportFolder["files"][number] & { identity: BigIntStats };
interface Session {
  id: string;
  scope: Selection;
  timer: NodeJS.Timeout;
  directory?: { selected: string; canonical: string; identity: BigIntStats };
  files: Map<string, Candidate>;
  reading: boolean;
}
const idleMs = 30 * 60 * 1000;
const maxFiles = 100;
const maxEntries = 1000;
const unavailable = () =>
  new Error("This folder selection is no longer available. Choose the folder again.");
const changed = () => new Error("The selected file or folder changed. Choose the folder again.");

// Native errors often contain the absolute source path. Keep it inside the host.
async function fileOperation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    throw changed();
  }
}
function sameEntry(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}
function sameFile(original: BigIntStats, current: BigIntStats): boolean {
  return (
    current.isFile() &&
    current.nlink === 1n &&
    sameEntry(original, current) &&
    current.size === original.size &&
    current.ctimeNs === original.ctimeNs &&
    current.mtimeNs === original.mtimeNs
  );
}
function readable(workspace: Workspace, filename: string): boolean {
  // The trusted native selection grants only this folder and its catalogued direct children.
  // A finite profile, deny rule, credential store or app-owned path still wins.
  return (
    !hasHiddenSegment(filename) &&
    !isAccessPathWithin(getUserDataRootDir(), filename) &&
    evaluateWorkspaceFilesystemAccess(workspace, filename, "read", {
      externalApprovalGranted: true,
    }).decision === "allow"
  );
}
function requireReadable(workspace: Workspace, filename: string) {
  if (!readable(workspace, filename))
    throw new Error("Workspace access does not permit this import location.");
}

/** A short-lived grant held by the desktop window. Paths and file identities never cross IPC. */
export class PersonalAppFolderImports {
  private readonly sessions = new Map<number, Session>();
  constructor(private readonly authorize: (scope: Selection) => Promise<Workspace>) {}

  closeOwner(owner: number): void {
    const current = this.sessions.get(owner);
    if (current) clearTimeout(current.timer);
    this.sessions.delete(owner);
  }
  closeWorkspace(workspaceId: string): void {
    for (const [owner, session] of this.sessions) {
      if (session.scope.workspaceId === workspaceId) this.closeOwner(owner);
    }
  }
  close(owner: number, scope: PersonalAppScope, id: string): void {
    const session = this.sessions.get(owner);
    if (
      session?.id === id &&
      session.scope.appId === scope.appId &&
      session.scope.workspaceId === scope.workspaceId
    )
      this.closeOwner(owner);
  }
  private assertCurrent(owner: number, session: Session): void {
    if (this.sessions.get(owner) !== session) throw unavailable();
  }
  private async currentWorkspace(owner: number, session: Session): Promise<Workspace> {
    const workspace = await this.authorize(session.scope).catch((error: unknown) => {
      this.close(owner, session.scope, session.id);
      throw error;
    });
    this.assertCurrent(owner, session);
    return workspace;
  }
  private async verifyDirectory(session: Session, workspace: Workspace) {
    const dir = session.directory;
    if (!dir) throw unavailable();
    const stat = await fileOperation(() => lstat(dir.selected, { bigint: true }));
    if (
      !stat.isDirectory() ||
      !sameEntry(dir.identity, stat) ||
      (await fileOperation(() => realpath(dir.selected))) !== dir.canonical
    )
      throw changed();
    requireReadable(workspace, dir.canonical);
    return dir.canonical;
  }

  async choose(
    owner: number,
    scope: Selection,
    pick: () => Promise<string | null>,
  ): Promise<PersonalAppImportFolder | null> {
    const existing = this.sessions.get(owner);
    if (existing && !existing.directory) throw new Error("A folder picker is already open.");
    this.closeOwner(owner);
    const id = randomUUID();
    const session: Session = {
      id,
      scope,
      files: new Map(),
      reading: false,
      timer: setTimeout(() => this.close(owner, scope, id), idleMs).unref(),
    };
    this.sessions.set(owner, session);
    try {
      await this.currentWorkspace(owner, session);
      const selected = await pick();
      this.assertCurrent(owner, session);
      if (!selected) {
        this.closeOwner(owner);
        return null;
      }
      const workspace = await this.currentWorkspace(owner, session);
      const canonical = await fileOperation(() => realpath(selected));
      const identity = await fileOperation(() => lstat(selected, { bigint: true }));
      if (!identity.isDirectory() || hasHiddenSegment(selected))
        throw new Error("Choose a visible folder directly.");
      session.directory = { selected, canonical, identity };
      await this.verifyDirectory(session, workspace);
      let skipped = 0;
      let scanned = 0;
      let truncated = false;
      await fileOperation(async () => {
        const entries = await opendir(canonical);
        for await (const entry of entries) {
          if (scanned === maxEntries || session.files.size === maxFiles) {
            truncated = true;
            break;
          }
          scanned++;
          const limit = personalAppSourceByteLimit(entry.name);
          if (
            !limit ||
            !entry.isFile() ||
            entry.name.startsWith(".") ||
            /[\\/\u0000-\u001f\u007f]/u.test(entry.name)
          ) {
            skipped++;
            continue;
          }
          const filename = path.join(canonical, entry.name);
          const stat = await lstat(filename, { bigint: true }).catch(() => null);
          if (
            !stat?.isFile() ||
            stat.nlink !== 1n ||
            stat.size > BigInt(limit) ||
            !readable(workspace, filename)
          ) {
            skipped++;
            continue;
          }
          const fileId = randomUUID();
          session.files.set(fileId, {
            id: fileId,
            name: entry.name,
            size: Number(stat.size),
            identity: stat,
          });
        }
      });
      // A policy or directory change while the dialog/scan was open cannot disclose names.
      const latest = await this.currentWorkspace(owner, session);
      await this.verifyDirectory(session, latest);
      for (const [fileId, file] of session.files) {
        const filename = path.join(canonical, file.name);
        const current = await lstat(filename, { bigint: true }).catch(() => null);
        if (!current || !sameFile(file.identity, current) || !readable(latest, filename)) {
          session.files.delete(fileId);
          skipped++;
        }
      }
      this.assertCurrent(owner, session);
      session.timer.refresh();
      const files = Array.from(session.files.values(), ({ id, name, size }) => ({
        id,
        name,
        size,
      }));
      files.sort((a, b) => a.name.localeCompare(b.name));
      return { sessionId: id, folderName: path.basename(canonical), files, truncated, skipped };
    } catch (error) {
      this.close(owner, scope, id);
      throw error;
    }
  }

  async read(owner: number, scope: Selection, id: string, fileId: string): Promise<Uint8Array> {
    const session = this.sessions.get(owner);
    if (
      session?.id !== id ||
      session.scope.workspaceId !== scope.workspaceId ||
      session.scope.appId !== scope.appId ||
      session.scope.expectedRevision !== scope.expectedRevision
    )
      throw unavailable();
    const file = session.files.get(fileId);
    if (!file) throw new Error("This file was not in the folder selection.");
    if (session.reading) throw new Error("Wait for the current file to finish opening.");
    session.reading = true;
    session.timer.refresh();
    try {
      const workspace = await this.currentWorkspace(owner, session);
      const dir = await this.verifyDirectory(session, workspace);
      const filename = path.join(dir, file.name);
      requireReadable(workspace, filename);
      const bytes = await fileOperation(async () => {
        // Bound by the original approved size. Nonblocking + no-follow also prevent a replacement FIFO or link from hanging the host.
        const handle = await open(
          filename,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          if (!sameFile(file.identity, await handle.stat({ bigint: true }))) throw changed();
          const result = new Uint8Array(file.size);
          let offset = 0;
          while (offset < result.byteLength) {
            const { bytesRead } = await handle.read(
              result,
              offset,
              result.byteLength - offset,
              offset,
            );
            if (!bytesRead) throw changed();
            offset += bytesRead;
          }
          if (!sameFile(file.identity, await handle.stat({ bigint: true }))) throw changed();
          return result;
        } finally {
          await handle.close();
        }
      });
      const latest = await this.currentWorkspace(owner, session);
      await this.verifyDirectory(session, latest);
      requireReadable(latest, filename);
      if (!sameFile(file.identity, await fileOperation(() => lstat(filename, { bigint: true }))))
        throw changed();
      this.assertCurrent(owner, session);
      return bytes;
    } finally {
      session.reading = false;
    }
  }
}
