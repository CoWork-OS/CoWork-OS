import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeLinkedMemorySettings } from "../../../settings/linked-memory-settings";
import { runMemoryRepoGit } from "../../repo/memory-repo-git";
import { GitNotesSource } from "../GitNotesSource";
import { LinkedMemoryRegistry } from "../LinkedMemoryRegistry";
import {
  cloneLinkedGitRepo,
  linkedCheckoutPathProblem,
  linkedGitBranchProblem,
  linkedGitCheckoutDir,
  linkedGitErrorMessage,
  linkedGitRemoteProblem,
  linkedGitRepoName,
  redactGitMessage,
  removeLinkedGitCheckout,
} from "../linked-git";
import { linkedSourcePathProblem } from "../linked-memory-paths";

const git = runMemoryRepoGit;
const hasGit = await git(os.tmpdir(), ["--version"]).then(
  () => true,
  () => false,
);
const describeWithGit = hasGit ? describe : describe.skip;

const tempDirs: string[] = [];
function tempDir(prefix = "linked-git-"): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("linkedGitRemoteProblem", () => {
  it("accepts https, ssh and scp-style remotes", () => {
    for (const ok of [
      "https://github.com/team/notes.git",
      "https://git.example.com/team/notes",
      "ssh://git@github.com/team/notes.git",
      "git@github.com:team/notes.git",
    ]) {
      expect(linkedGitRemoteProblem(ok), ok).toBeNull();
    }
  });

  it("refuses local, file, ext, http, option-like and credential-bearing forms", () => {
    for (const bad of [
      "",
      "   ",
      undefined,
      42,
      "file:///tmp/notes.git",
      "FILE:///tmp/notes.git",
      "/tmp/notes.git",
      "./notes",
      "../notes.git",
      "~/notes",
      "C:\\notes",
      "notes.git",
      "ext::sh -c touch% /tmp/pwned",
      "fd::3",
      "transport::https://example.com/x",
      "--upload-pack=touch /tmp/x",
      "-c core.sshCommand=x",
      "http://github.com/team/notes.git",
      "https://user:token@github.com/team/notes.git",
      "https://token@github.com/team/notes.git",
      "ssh://git:secret@github.com/team/notes.git",
      "git@-oProxyCommand=x:notes",
      "https://github.com/team/notes.git extra",
      "https://github.com/team/notes.git\n--upload-pack=x",
    ]) {
      expect(linkedGitRemoteProblem(bad), String(bad)).not.toBeNull();
    }
  });

  it("checks branch names and derives a repository name", () => {
    for (const ok of [undefined, "", "main", "release/2026", "notes_v2"]) {
      expect(linkedGitBranchProblem(ok), String(ok)).toBeNull();
    }
    for (const bad of [
      "-x",
      "--upload-pack=x",
      "a..b",
      "a b",
      "/main",
      "main/",
      "x.lock",
      "@{u}",
      ".hidden",
      "a/.b",
      7,
    ]) {
      expect(linkedGitBranchProblem(bad), String(bad)).not.toBeNull();
    }
    expect(linkedGitRepoName("https://github.com/team/notes.git")).toBe("notes");
    expect(linkedGitRepoName("git@github.com:team/wiki.git")).toBe("wiki");
  });

  it("keeps credentials out of git messages", () => {
    expect(
      redactGitMessage("fatal: could not read from https://user:pw@example.com/r.git (x)"),
    ).toBe("fatal: could not read from https://example.com/r.git (x)");
    expect(linkedGitErrorMessage(new Error("git clone failed: ssh://u:p@h/x\n  denied"))).toBe(
      "git clone failed: ssh://h/x denied",
    );
  });
});

describe("linked checkout paths", () => {
  it("derives the checkout from the id and refuses ids that escape the root", () => {
    const root = tempDir();
    expect(linkedGitCheckoutDir(root, "abc-123")).toBe(path.join(root, "abc-123"));
    for (const bad of ["..", "../x", "a/b", "", ".", "a b"]) {
      expect(() => linkedGitCheckoutDir(root, bad), bad).toThrow();
    }
  });

  it("allows only a real clone inside the root, and user-picked paths never take git", async () => {
    const root = tempDir();
    const dir = path.join(root, "src-1");
    expect(await linkedCheckoutPathProblem(dir, root)).toMatch(/not been cloned/);
    fs.mkdirSync(dir);
    expect(await linkedCheckoutPathProblem(dir, root)).toMatch(/not a clone/);
    fs.mkdirSync(path.join(dir, ".git"));
    expect(await linkedCheckoutPathProblem(dir, root)).toBeNull();
    expect(await linkedCheckoutPathProblem(root, root)).not.toBeNull();
    const outside = tempDir();
    fs.mkdirSync(path.join(outside, ".git"));
    expect(await linkedCheckoutPathProblem(outside, root)).not.toBeNull();
    fs.symlinkSync(outside, path.join(root, "src-2"));
    expect(await linkedCheckoutPathProblem(path.join(root, "src-2"), root)).not.toBeNull();
    expect(await linkedSourcePathProblem(dir, "git")).toMatch(/URL/);
  });

  it("remove deletes only the source's checkout", async () => {
    const root = tempDir();
    const keep = path.join(root, "other-source");
    fs.mkdirSync(path.join(keep, ".git"), { recursive: true });
    const dir = path.join(root, "src-1");
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(dir, "Note.md"), "# Note");
    await removeLinkedGitCheckout(root, "src-1");
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(keep)).toBe(true);
    expect(fs.existsSync(root)).toBe(true);
    // Missing is fine; an escaping id is refused before anything is touched.
    await removeLinkedGitCheckout(root, "src-1");
    await expect(removeLinkedGitCheckout(root, "..")).rejects.toThrow();
    // A symlink in place of a checkout is removed, never followed.
    const outside = tempDir();
    fs.writeFileSync(path.join(outside, "Keep.md"), "keep");
    fs.symlinkSync(outside, path.join(root, "src-3"));
    await removeLinkedGitCheckout(root, "src-3");
    expect(fs.existsSync(path.join(root, "src-3"))).toBe(false);
    expect(fs.existsSync(path.join(outside, "Keep.md"))).toBe(true);
  });
});

describe("normalizeLinkedMemorySettings with Git sources", () => {
  it("keeps valid remotes without a path and drops refused or duplicate ones", () => {
    const settings = normalizeLinkedMemorySettings({
      sources: [
        {
          id: "g1",
          name: "Team notes",
          kind: "git",
          path: "/tmp/should-not-be-kept",
          remoteUrl: " https://github.com/team/notes.git ",
          branch: "main",
          pinInPrompt: true,
          enabled: true,
        },
        {
          id: "g2",
          name: "Dup",
          kind: "git",
          remoteUrl: "https://github.com/team/notes.git",
          branch: "main",
        },
        {
          id: "g3",
          name: "Other branch",
          kind: "git",
          remoteUrl: "https://github.com/team/notes.git",
          branch: "dev",
        },
        { id: "g4", name: "Local", kind: "git", remoteUrl: "file:///tmp/x.git" },
        { id: "g5", name: "Creds", kind: "git", remoteUrl: "https://u:p@github.com/x.git" },
        {
          id: "g6",
          name: "Bad branch",
          kind: "git",
          remoteUrl: "git@github.com:x/y.git",
          branch: "--x",
        },
        { id: "g7", name: "No url", kind: "git" },
      ],
    });
    expect(settings.sources).toEqual([
      {
        id: "g1",
        name: "Team notes",
        kind: "git",
        path: "",
        remoteUrl: "https://github.com/team/notes.git",
        branch: "main",
        enabled: true,
        createdAt: 0,
      },
      {
        id: "g3",
        name: "Other branch",
        kind: "git",
        path: "",
        remoteUrl: "https://github.com/team/notes.git",
        branch: "dev",
        enabled: true,
        createdAt: 0,
      },
    ]);
  });
});

/** A bare repository with one commit, made with the same hardened git helper. */
async function makeRemote(
  base: string,
  files: Record<string, string>,
): Promise<{ bare: string; work: string }> {
  const bare = path.join(base, "remote.git");
  const work = path.join(base, "work");
  fs.mkdirSync(bare);
  fs.mkdirSync(work);
  await git(bare, ["init", "--quiet", "--bare", "-b", "main"]);
  await git(work, ["init", "--quiet", "-b", "main"]);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    fs.writeFileSync(path.join(work, file), text);
  }
  await git(work, ["add", "-A"]);
  await git(work, ["commit", "--quiet", "-m", "notes"]);
  await git(work, ["remote", "add", "origin", bare]);
  await git(work, ["push", "--quiet", "origin", "main"]);
  return { bare, work };
}

async function commitAndPush(work: string, file: string, text: string): Promise<void> {
  fs.writeFileSync(path.join(work, file), text);
  await git(work, ["add", "-A"]);
  await git(work, ["commit", "--quiet", "-m", `update ${file}`]);
  await git(work, ["push", "--quiet", "origin", "main"]);
}

describeWithGit("GitNotesSource with a local fixture remote", () => {
  let base: string;
  let root: string;
  let remote: { bare: string; work: string };
  let clock: number;
  const sources: GitNotesSource[] = [];

  beforeEach(async () => {
    base = tempDir("linked-git-fixture-");
    root = path.join(base, "profile", "linked-memory");
    remote = await makeRemote(base, {
      "Falcon.md": "# Falcon\nThe Falcon budget is 40k.",
      "nested/Kestrel.md": "# Kestrel\nKestrel ships in March.",
    });
    clock = 1_000_000;
  });

  afterEach(async () => {
    await Promise.all(sources.splice(0).map((source) => source.dispose()));
  });

  const make = (overrides: Partial<ConstructorParameters<typeof GitNotesSource>[0]> = {}) => {
    const source = new GitNotesSource({
      id: "src-1",
      name: "Team notes",
      remoteUrl: `file://${remote.bare}`,
      checkoutRoot: root,
      allowLocalRemotesForTests: true,
      now: () => clock,
      ...overrides,
    });
    sources.push(source);
    return source;
  };

  it("clones into <root>/<id>, indexes it, and pulls remote changes on refresh", async () => {
    const source = make();
    expect(source.snapshot().state).toBe("cloning");
    await expect(source.search("Falcon", 5)).rejects.toThrow(/still being cloned/);
    const first = await source.refresh();
    expect(source.checkoutDir).toBe(path.join(root, "src-1"));
    expect(fs.existsSync(path.join(root, "src-1", ".git"))).toBe(true);
    expect(first).toMatchObject({ state: "ready", files: 2, lastPulledAt: clock });
    expect((await source.search("Falcon budget", 5))[0]?.file).toBe("Falcon.md");
    // Transports stay limited for later fetches.
    const config = fs.readFileSync(path.join(root, "src-1", ".git", "config"), "utf8");
    expect(config).toMatch(/allow = never/);

    await commitAndPush(remote.work, "Osprey.md", "# Osprey\nOsprey is the new codename.");
    // A local edit in CoWork's copy is put back to the remote state by the pull.
    fs.writeFileSync(path.join(root, "src-1", "Falcon.md"), "# Falcon\nEdited here.");
    clock += 60_000;
    const second = await source.refresh();
    expect(second).toMatchObject({ state: "ready", files: 3, lastPulledAt: clock });
    expect(second.syncError).toBeUndefined();
    expect((await source.search("Osprey codename", 5))[0]?.file).toBe("Osprey.md");
    expect(fs.readFileSync(path.join(root, "src-1", "Falcon.md"), "utf8")).toContain("40k");
    // CoWork never wrote to the remote.
    expect((await git(remote.bare, ["rev-list", "--count", "main"])).trim()).toBe("2");
  });

  it("follows a named branch", async () => {
    await git(remote.work, ["checkout", "--quiet", "-b", "wiki"]);
    await commitAndPush(remote.work, "Wiki.md", "# Wiki\nOnly on the wiki branch.");
    await git(remote.work, ["push", "--quiet", "origin", "wiki"]);
    const source = make({ branch: "wiki" });
    await source.refresh();
    expect((await source.search("wiki branch", 5))[0]?.file).toBe("Wiki.md");
  });

  it("reports a failed clone without credentials and leaves no folder", async () => {
    const source = make({ remoteUrl: `file://${path.join(base, "missing.git")}` });
    const snapshot = await source.refresh();
    expect(snapshot.state).toBe("error");
    expect(snapshot.problem).toMatch(/git clone failed/);
    expect(fs.existsSync(path.join(root, "src-1"))).toBe(false);
  });

  it("refuses a local remote without the test switch, without running git", async () => {
    const calls: string[][] = [];
    const source = make({
      allowLocalRemotesForTests: false,
      git: async (_cwd, args) => {
        calls.push(args);
        return "";
      },
    });
    const snapshot = await source.refresh();
    expect(snapshot).toMatchObject({
      state: "error",
      problem: "Only https and ssh remotes are supported.",
    });
    expect(calls).toEqual([]);
  });

  it("keeps the old copy searchable when a pull fails", async () => {
    const source = make();
    await source.refresh();
    fs.rmSync(remote.bare, { recursive: true, force: true });
    clock += 60_000;
    const snapshot = await source.refresh();
    expect(snapshot.state).toBe("ready");
    expect(snapshot.syncError).toMatch(/git fetch failed/);
    expect((await source.search("Falcon", 5)).length).toBeGreaterThan(0);
  });

  it("clones through cloneLinkedGitRepo with transports limited unless allowed", async () => {
    const dir = path.join(root, "src-9");
    await expect(cloneLinkedGitRepo(git, { url: `file://${remote.bare}`, dir })).rejects.toThrow(
      /transport 'file' not allowed|not allowed/,
    );
    await removeLinkedGitCheckout(root, "src-9");
    await cloneLinkedGitRepo(git, {
      url: `file://${remote.bare}`,
      dir,
      allowLocalRemotesForTests: true,
    });
    expect(fs.existsSync(path.join(dir, "Falcon.md"))).toBe(true);
  });

  it("is built by the registry for a git setting and searched like other sources", async () => {
    const registry = new LinkedMemoryRegistry({
      loadSettings: () => ({
        sources: [
          {
            id: "src-2",
            name: "Team notes",
            kind: "git",
            path: "",
            remoteUrl: `file://${remote.bare}`,
            enabled: true,
            createdAt: 1,
          },
        ],
      }),
      checkoutRoot: () => root,
      allowLocalRemotesForTests: true,
      watch: false,
    });
    try {
      const source = registry.source("src-2");
      expect(source).toBeInstanceOf(GitNotesSource);
      await source?.refresh();
      expect(registry.statuses()[0]).toMatchObject({ kind: "git", state: "ready", files: 2 });
      expect(registry.sourcesFor(null)).toHaveLength(1);
      expect(await source?.readPinnedText()).toBeNull();
    } finally {
      await registry.dispose();
    }
  });
});
