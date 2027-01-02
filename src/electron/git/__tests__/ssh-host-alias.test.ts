import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../shared/types";
import { GitHubWorkReader } from "../github-work";
import type { HostCliOutput } from "../host-cli";
import { GitService } from "../GitService";
import { findPullRequestCheckout } from "../repository-checkouts";
import { SshHosts, sshHosts } from "../ssh-host-alias";

const SERVERS: Record<string, string> = {
  "github-work": "github.com",
  gh443: "ssh.github.com",
  "lab-work": "altssh.gitlab.com",
  "github.com-office": "git.office.example",
};
const answer = (stdout: string, code: number | null = 0): HostCliOutput => ({
  code,
  stdout,
  stderr: "",
});
/** Like `ssh -G`, which names the host itself when no alias is set up. */
const ssh = () =>
  vi.fn(async (args: string[]) => {
    const host = args.at(-1)!;
    return answer(`user git\nhostname ${SERVERS[host] ?? host}\nport 22\n`);
  });

describe("SSH host aliases in the address of a repository", () => {
  it("puts the real server in place of the alias", async () => {
    const hosts = new SshHosts(ssh());
    for (const [address, expected] of [
      ["git@github-work:acme/widgets.git", "git@github.com:acme/widgets.git"],
      ["github-work:acme/widgets.git", "github.com:acme/widgets.git"],
      ["ssh://git@github-work/acme/widgets.git", "ssh://git@github.com/acme/widgets.git"],
      ["git@gh443:acme/widgets.git", "git@github.com:acme/widgets.git"],
      ["git@lab-work:acme/tools/widgets.git", "git@gitlab.com:acme/tools/widgets.git"],
    ])
      expect(await hosts.resolve(address), address).toBe(expected);
  });

  it("names the GitHub repository only when the server is GitHub", async () => {
    const hosts = new SshHosts(ssh());
    for (const address of [
      "git@github-work:acme/widgets.git",
      "github-work:acme/widgets",
      "ssh://git@ssh.github.com:443/acme/widgets.git",
      "git@github.com:acme/widgets.git",
      "https://github.com/acme/widgets.git",
    ])
      expect(await hosts.gitHubName(address), address).toBe("acme/widgets");
    for (const address of [
      "git@github.com-office:acme/widgets.git",
      "git@lab-work:acme/widgets.git",
      "git@unknown:acme/widgets.git",
      "git@constructor:acme/widgets.git",
      "https://github.com.evil.example/acme/widgets",
      "https://github.com/acme/widgets/extra",
      "",
    ])
      expect(await hosts.gitHubName(address), address).toBeNull();
  });

  it("asks ssh only about aliases, and never with an option as the name", async () => {
    const run = ssh();
    const hosts = new SshHosts(run);
    for (const address of [
      "https://github-work/acme/widgets",
      "git@github.com:acme/widgets.git",
      "C:\\projects\\widgets",
      "../widgets",
      "/srv/git/widgets.git",
      "ssh://-oProxyCommand=touch%20x/acme/widgets",
      "-oProxyCommand=x:acme/widgets",
    ])
      expect(await hosts.resolve(address), address).toBe(address);
    expect(run).not.toHaveBeenCalled();
  });

  it("asks once for many repositories, and again after the config may have changed", async () => {
    const run = ssh();
    let now = 0;
    const hosts = new SshHosts(run, () => now);
    await Promise.all(["a/b", "c/d"].map((name) => hosts.resolve(`git@github-work:${name}`)));
    expect(run).toHaveBeenCalledTimes(1);
    now = 60_000;
    await hosts.resolve("git@github-work:a/b");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("leaves the address alone when ssh is missing or fails", async () => {
    const address = "git@github-work:acme/widgets.git";
    for (const run of [
      async () => ({ ...answer("", null), missing: true }),
      async () => answer("hostname github.com\n", 255),
      async () => answer("nothing useful"),
      async () => Promise.reject(new Error("no")),
    ])
      expect(await new SshHosts(run).resolve(address)).toBe(address);
  });

  it.skipIf(!fs.existsSync("/usr/bin/ssh"))("reads what the real ssh answers", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-alias-"));
    try {
      const config = path.join(dir, "config");
      fs.writeFileSync(config, "Host github-work\n  HostName github.com\n  User git\n");
      const hosts = new SshHosts(
        (args) =>
          new Promise((resolve) => {
            execFile("/usr/bin/ssh", ["-F", config, ...args], (error, stdout) =>
              resolve(answer(stdout, error ? 1 : 0)),
            );
          }),
      );
      expect(await hosts.gitHubName("git@github-work:acme/widgets.git")).toBe("acme/widgets");
      expect(await hosts.gitHubName("git@github-home:acme/widgets.git")).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("repositories cloned through an alias", () => {
  it("are projects with work on GitHub", async () => {
    const reader = new GitHubWorkReader({
      workspaces: () => [{ id: "ws", name: "Widgets", path: "/w", createdAt: 1 } as Workspace],
      sessions: () => [],
      run: vi.fn(),
      configOf: async () => '[remote "origin"]\n\turl = git@github-work:acme/widgets.git\n',
      ssh: new SshHosts(ssh()),
    });
    expect(await reader.projects()).toMatchObject([{ owner: "acme", repo: "widgets" }]);
  });

  it("are found for a pull request", async () => {
    vi.spyOn(GitService, "getRemotes").mockResolvedValue([
      { name: "origin", url: "git@github-work:acme/widgets.git" },
    ]);
    vi.spyOn(sshHosts, "gitHubName").mockImplementation((address) =>
      new SshHosts(ssh()).gitHubName(address),
    );
    const info = {
      repoPath: "/project",
      worktreePath: "/checkout",
      repositories: [{ path: "widgets" }],
    };
    const found = (number: string) =>
      findPullRequestCheckout(info as never, `https://github.com/${number}`).then(Boolean);
    expect(await found("Acme/widgets/pull/3")).toBe(true);
    expect(await found("acme/other/pull/3")).toBe(false);
  });
});
