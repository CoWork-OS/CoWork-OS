import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArtifactRepository } from "../../database/repository-facades";
import { FileHubService } from "../FileHubService";

describe("Library task artifacts", () => {
  let db: Database.Database;
  let service: FileHubService;

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL);
      CREATE TABLE artifacts (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, path TEXT NOT NULL,
        mime_type TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO workspaces VALUES ('w1', '/project', 'Sales'), ('w2', '/finance', 'Finance');
      INSERT INTO tasks VALUES ('t1', 'w1', 'Annual planning'), ('t2', 'w2', 'Budget review');
      INSERT INTO artifacts VALUES ('a1', 't1', '/project/FÖRECAST_%.pdf', 'application/pdf', 'hash', 20, 10);
      INSERT INTO artifacts VALUES ('a2', 't2', '/finance/FÖRECAST_%.pdf', 'application/pdf', 'hash', 30, 10);
    `);
    const artifacts = new ArtifactRepository(db);
    service = new FileHubService({
      getWorkspacePath: () => "/project",
      getArtifacts: ({ limit, ...filter }) => artifacts.findRecent(limit, filter),
      getConnectedSources: () => [],
    });
  });
  afterEach(() => db.close());

  it("searches filenames before limiting and identifies both source tasks and workspaces", async () => {
    const insert = db.prepare(
      "INSERT INTO artifacts VALUES (?, 't1', ?, 'text/plain', 'hash', 1, 20)",
    );
    for (let i = 0; i < 201; i++) insert.run(`noise-${i}`, `/project/FÖRECAST_%/note-${i}.txt`);
    const mixed = await service.searchFiles("förecast_%", ["artifacts"], "w1");
    expect(mixed.map((hit) => hit.file.metadata)).toEqual([
      {
        artifactId: "a2",
        taskId: "t2",
        taskTitle: "Budget review",
        workspaceId: "w2",
        workspaceName: "Finance",
        workspacePath: "/finance",
      },
      {
        artifactId: "a1",
        taskId: "t1",
        taskTitle: "Annual planning",
        workspaceId: "w1",
        workspaceName: "Sales",
        workspacePath: "/project",
      },
    ]);
    const scoped = await service.listLibraryArtifacts({ workspaceId: "w1", query: "förecast_%" });
    expect(scoped.files.map((file) => file.id)).toEqual(["artifact:a1"]);
    expect(scoped.nextCursor).toBeNull();
    expect((await service.listLibraryArtifacts({ workspaceId: "missing" })).files).toEqual([]);
  });

  it("pages same-timestamp rows without duplicating them after concurrent inserts", async () => {
    const first = await service.listLibraryArtifacts({ limit: 1 });
    expect(first.nextCursor).toEqual({ createdAt: 10, id: "a2" });
    db.exec(
      "INSERT INTO artifacts VALUES ('new', 't1', '/project/new.txt', 'text/plain', 'hash', 1, 30)",
    );
    const second = await service.listLibraryArtifacts({ limit: 1, cursor: first.nextCursor! });
    expect(second.files.map((file) => file.id)).toEqual(["artifact:a1"]);
    expect(second.nextCursor).toBeNull();
  });

  it("finds the files of one kind behind any number of others, page by page", async () => {
    const insert = db.prepare("INSERT INTO artifacts VALUES (?, 't1', ?, '', 'hash', 1, ?)");
    for (const [index, name] of ["cut.MP4", "music.wav", "film.mov", "NOTES"].entries())
      insert.run(`k${index}`, `/project/${name}`, 100 + index);
    const first = await service.listLibraryArtifacts({ kind: "video", limit: 1 });
    expect(first.files.map((file) => file.name)).toEqual(["film.mov"]);
    const second = await service.listLibraryArtifacts({ kind: "video", cursor: first.nextCursor! });
    expect(second.files.map((file) => file.name)).toEqual(["cut.MP4"]);
    expect(second.nextCursor).toBeNull();
    const other = await service.listLibraryArtifacts({ kind: "other", query: "note" });
    expect(other.files.map((file) => file.name)).toEqual(["NOTES"]);
  });

  it("lists a file that was saved several times once, with its newest record", async () => {
    db.exec(`
      INSERT INTO artifacts VALUES ('a3', 't1', '/project/FÖRECAST_%.pdf', 'application/pdf', 'newer', 25, 40);
      INSERT INTO artifacts VALUES ('a4', 't2', '/project/FÖRECAST_%.pdf', 'application/pdf', 'other', 25, 30);
    `);
    const { files } = await service.listLibraryArtifacts({});
    expect(files.map((file) => file.id)).toEqual(["artifact:a3", "artifact:a4", "artifact:a2"]);
  });

  it("moves only this session's records of a renamed file", async () => {
    db.exec(
      "INSERT INTO artifacts VALUES ('a3', 't2', '/project/FÖRECAST_%.pdf', 'application/pdf', 'other', 1, 5)",
    );
    const from = "/project/FÖRECAST_%.pdf";
    await new ArtifactRepository(db).move({ taskId: "t1", from, to: "/project/final.pdf" });
    const { files } = await service.listLibraryArtifacts({});
    expect(files.map((file) => file.name).sort()).toEqual([
      "FÖRECAST_%.pdf",
      "FÖRECAST_%.pdf",
      "final.pdf",
    ]);
  });

  it("limits both returned rows and cursor to the server-authorized tasks", async () => {
    const single = await service.listLibraryArtifacts({ limit: 1 }, ["t1"]);
    expect(single.files.map((file) => file.id)).toEqual(["artifact:a1"]);
    expect(single.nextCursor).toBeNull();
    expect(await service.listLibraryArtifacts({}, [])).toEqual({ files: [], nextCursor: null });
    expect(await service.searchFiles("pdf", ["artifacts"], undefined, [])).toEqual([]);
  });
});
