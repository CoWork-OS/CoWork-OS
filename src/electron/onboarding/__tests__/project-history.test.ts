import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codexLimits, describeRemote, findProjects, sessionFolder } from "../project-history";

const NOW = Date.UTC(2027, 0, 10);
const DAY = 24 * 60 * 60 * 1000;
let base: string;
let home: string;

async function write(file: string, text: string, ageInDays = 0) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
  const at = new Date(NOW - ageInDays * DAY);
  await fs.utimes(file, at, at);
}
const claude = (folder: string, cwd: string, age = 0, name = "a") =>
  write(
    path.join(home, ".claude/projects", folder, `${name}.jsonl`),
    `{"type":"summary","text":"x"}\n${JSON.stringify({ type: "user", cwd })}\n`,
    age,
  );
const codex = (name: string, cwd: string, age = 0, more = "") =>
  write(
    path.join(home, ".codex/sessions/2027/01/05", `rollout-${name}.jsonl`),
    `${JSON.stringify({ type: "session_meta", payload: { cwd } })}\n${more}`,
    age,
  );
async function repo(name: string, url?: string) {
  const root = path.join(home, name);
  await write(path.join(root, ".git/config"), url ? `[remote "origin"]\n\turl = ${url}\n` : "");
  return root;
}
const find = (options = {}) =>
  findProjects({
    env: {},
    homedir: home,
    tmpdir: path.join(base, "tmp"),
    now: NOW,
    includeUsage: true,
    ...options,
  });

describe("projects from session history", () => {
  beforeEach(async () => {
    base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-history-")));
    home = path.join(base, "home");
    await fs.mkdir(home);
  });
  afterEach(() => fs.rm(base, { recursive: true, force: true }));

  it("groups the sessions of both agents by repository, newest first", async () => {
    const app = await repo("work/app", "https://me:secret@github.com/acme/app.git");
    await fs.mkdir(path.join(app, "src"));
    const notes = path.join(home, "notes");
    await fs.mkdir(notes);
    await claude("one", path.join(app, "src"), 3);
    await claude("two", notes, 9);
    await codex("one", app, 1);

    const found = await find();
    expect(found.projects).toEqual([
      {
        path: app,
        name: "app",
        remote: "github.com/acme/app",
        lastUsedAt: NOW - DAY,
        agents: expect.arrayContaining(["claude", "codex"]),
      },
      { path: notes, name: "notes", lastUsedAt: NOW - 9 * DAY, agents: ["claude"] },
    ]);
    expect(JSON.stringify(found)).not.toContain("secret");
    expect(found).toMatchObject({ incomplete: false, alreadyAdded: 0 });
    expect(found.usage).toEqual(
      expect.arrayContaining([
        { agent: "claude", sessionsLastWeek: 1 },
        { agent: "codex", sessionsLastWeek: 1 },
      ]),
    );
  });

  it("counts a linked worktree as its main repository", async () => {
    const app = await repo("app", "git@github.com:acme/app.git");
    const tree = path.join(home, "app-feature");
    await write(path.join(tree, ".git"), `gitdir: ${app}/.git/worktrees/feature\n`);
    await claude("tree", tree);
    expect((await find()).projects).toMatchObject([{ path: app, remote: "github.com/acme/app" }]);
  });

  it("leaves out folders that are gone, too broad, hidden, temporary or known", async () => {
    const known = await repo("known");
    const temporary = path.join(base, "tmp/scratch");
    for (const dir of ["Downloads", ".codex/scratch", "Library/App"]) {
      await fs.mkdir(path.join(home, dir), { recursive: true });
    }
    await fs.mkdir(temporary, { recursive: true });
    const folders = [
      home,
      base,
      "/",
      "/usr/bin",
      "relative",
      path.join(home, "gone"),
      path.join(home, "Downloads"),
      path.join(home, ".codex/scratch"),
      path.join(home, "Library/App"),
      temporary,
      known,
    ];
    for (const [index, folder] of folders.entries()) await claude(`f${index}`, folder);
    expect(await find({ known: [known] })).toMatchObject({ projects: [], alreadyAdded: 1 });
  });

  it("never opens a sign-in file, and copes with no history", async () => {
    await write(path.join(home, ".codex/auth.json"), "secret");
    await write(path.join(home, ".claude/.credentials.json"), "secret");
    await fs.chmod(path.join(home, ".codex/auth.json"), 0o000);
    expect(await find()).toEqual({ projects: [], alreadyAdded: 0, incomplete: false, usage: [] });
  });

  it("says so when the time ran out", async () => {
    for (let index = 0; index < 40; index++) await claude(`f${index}`, home);
    expect((await find({ timeLimitMs: 0 })).incomplete).toBe(true);
  });

  it("says so when there are more sessions than it reads", async () => {
    for (const name of ["one", "two"]) {
      const root = await repo(name);
      await claude(name, root);
      await codex(name, root);
    }
    expect((await find({ maxSessionFiles: 2 })).incomplete).toBe(false);
    const none = { env: { CODEX_HOME: path.join(base, "none") }, maxSessionFiles: 1 };
    expect((await find(none)).incomplete).toBe(true);
    const other = { env: { CLAUDE_CONFIG_DIR: path.join(base, "none") }, maxSessionFiles: 1 };
    expect((await find(other)).incomplete).toBe(true);
  });

  it("reads the folder from a first line longer than what is read, not from what was said", () => {
    const said = JSON.stringify({ type: "user", text: '"cwd":"/said"' });
    const cut = `${JSON.stringify({ payload: { cwd: "/a \\ b", text: "x".repeat(50) } }).slice(0, 45)}`;
    expect(sessionFolder(`${said}\n${cut}`)).toBe("/a \\ b");
    expect(sessionFolder(said.slice(0, -1))).toBeNull();
  });

  it("describes a remote without its user name or password", () => {
    expect(describeRemote("https://u:p@host.example/a/b.git?token=1")).toBe("host.example/a/b");
    expect(describeRemote("ssh://git@host.example:22/a/b")).toBe("host.example/a/b");
    expect(describeRemote("git@host.example:a/b.git")).toBe("host.example/a/b");
    expect(describeRemote("../local")).toBeUndefined();
    expect(describeRemote("C:\\repo")).toBeUndefined();
  });

  it("shows Codex limits only while they still apply", () => {
    const line = (limits: object, at = NOW - DAY) =>
      JSON.stringify({
        timestamp: new Date(at).toISOString(),
        payload: { type: "token_count", rate_limits: { limit_id: "codex", ...limits } },
      });
    const weekly = { used_percent: 40, window_minutes: 10080, resets_at: (NOW + DAY) / 1000 };
    const session = { used_percent: 90, window_minutes: 300, resets_at: (NOW - DAY / 2) / 1000 };
    const report = line({ primary: session, secondary: weekly });
    expect(codexLimits(`cut off\n${report}\n{"other":1}`, NOW)).toEqual([
      { windowMinutes: 10080, percent: 40, resetsAt: NOW + DAY, recordedAt: NOW - DAY },
    ]);
    expect(codexLimits(line({ limit_id: "one_model", primary: weekly }), NOW)).toBeUndefined();
    expect(codexLimits(line({ primary: { ...weekly, used_percent: 400 } }), NOW)).toBeUndefined();
  });
});
