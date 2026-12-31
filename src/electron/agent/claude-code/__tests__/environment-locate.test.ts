import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildClaudeEnvironment } from "../environment";
import { locateClaude, locateProgram, setWorkspaceRootsSource } from "../locate";
import { checkClaudeStatus } from "../status";
import { readUsage } from "../usage-limits";

describe("Claude Code environment", () => {
  it("drops CoWork's own values and the marks of a parent session", () => {
    const env = buildClaudeEnvironment({
      PATH: "/usr/bin",
      COWORK_USER_DATA_DIR: "x",
      COWORK_API_TOKEN: "x",
      ELECTRON_RUN_AS_NODE: "1",
      VITE_DEV_SERVER_URL: "x",
      NODE_CHANNEL_FD: "3",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SESSION_ID: "x",
      CLAUDE_CODE_SSE_PORT: "1",
      CLAUDE_AGENT_SDK_VERSION: "x",
    });
    expect(env).toEqual({ PATH: "/usr/bin", DISABLE_AUTOUPDATER: "1" });
  });

  it("keeps every documented way to sign in", () => {
    const signIn = {
      ANTHROPIC_API_KEY: "dummy",
      ANTHROPIC_AUTH_TOKEN: "dummy",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
      CLAUDE_CODE_OAUTH_TOKEN: "dummy",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_USE_VERTEX: "1",
      CLAUDE_CONFIG_DIR: "/tmp/x",
      AWS_PROFILE: "work",
      HTTPS_PROXY: "http://127.0.0.1:2",
    };
    expect(buildClaudeEnvironment(signIn)).toMatchObject(signIn);
  });

  it("adds the program's folder to PATH once, last", () => {
    expect(buildClaudeEnvironment({ PATH: "/a" }, { binDir: "/b" }).PATH).toBe("/a:/b");
    expect(buildClaudeEnvironment({ PATH: "/a:/b" }, { binDir: "/b" }).PATH).toBe("/a:/b");
  });
});

describe.skipIf(process.platform === "win32")("finding Claude Code", () => {
  let base: string;
  let home: string;
  const plant = (dir: string, mode = 0o755) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "claude"), "#!/bin/sh\n", { mode });
    return path.join(dir, "claude");
  };
  const locate = (PATH: string, excludedRoots: string[] = []) =>
    locateClaude({ env: { PATH }, homedir: home, excludedRoots })?.command;

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-locate-")));
    home = path.join(base, "home");
    fs.mkdirSync(home);
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("takes the first executable on PATH, then the usual install folder", () => {
    const standard = plant(path.join(home, ".local/bin"));
    const first = plant(path.join(base, "bin"));
    plant(path.join(base, "plain"), 0o644);
    expect(locate(`${base}/plain:${base}/bin`)).toBe(first);
    expect(locate(`${base}/plain`)).toBe(standard);
  });

  it("never takes one planted in the workspace, directly or through a link", () => {
    const workspace = path.join(base, "repo");
    plant(path.join(workspace, "bin"));
    const good = plant(path.join(home, ".local/bin"));
    fs.symlinkSync(path.join(workspace, "bin"), path.join(base, "linked-dir"));
    fs.mkdirSync(path.join(base, "linked-file"));
    fs.symlinkSync(path.join(workspace, "bin/claude"), path.join(base, "linked-file/claude"));
    for (const dir of [`${workspace}/bin`, `${base}/linked-dir`, `${base}/linked-file`]) {
      expect(locate(dir, [workspace])).toBe(good);
    }
  });

  it("looks for another program in the extra folders last", () => {
    const extra = path.join(home, ".npm-global/bin");
    const find = (PATH: string, excludedRoots: string[] = []) =>
      locateProgram("cowork-test-tool", {
        env: { PATH },
        homedir: home,
        excludedRoots,
        extraDirs: [extra],
      })?.command;
    fs.renameSync(plant(extra), path.join(extra, "cowork-test-tool"));
    expect(find("/usr/bin")).toBe(path.join(extra, "cowork-test-tool"));
    expect(find("/usr/bin", [extra])).toBeUndefined();
    const first = path.join(base, "bin");
    fs.renameSync(plant(first), path.join(first, "cowork-test-tool"));
    expect(find(first)).toBe(path.join(first, "cowork-test-tool"));
  });

  it("ignores relative PATH entries, which would mean the workspace", () => {
    const good = plant(path.join(home, ".local/bin"));
    expect(locate(".:bin:./node_modules/.bin")).toBe(good);
  });

  it("still finds a normal install when the home folder is the workspace", () => {
    const good = plant(path.join(home, ".local/bin"));
    expect(locate("", [home])).toBe(good);
  });

  it("never runs one from any workspace to check the status or the limits", async () => {
    const workspace = path.join(base, "repo");
    const marker = path.join(base, "ran");
    const planted = plant(path.join(workspace, "bin"));
    fs.writeFileSync(planted, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    setWorkspaceRootsSource(async () => [workspace]);
    try {
      // Another copy may be installed on this computer, so it is answered by a harmless one.
      const safe = plant(path.join(base, "safe"));
      fs.writeFileSync(safe, '#!/bin/sh\necho "1.0.0 (Claude Code)"\n', { mode: 0o755 });
      const env = { PATH: `${workspace}/bin:${base}/safe:/usr/bin:/bin` };
      expect(await checkClaudeStatus({ env })).toMatchObject({ version: "1.0.0" });
      expect(await readUsage(env)).toEqual({ state: "unavailable" });
      expect(fs.existsSync(marker)).toBe(false);
    } finally {
      setWorkspaceRootsSource(async () => []);
    }
  });
});
