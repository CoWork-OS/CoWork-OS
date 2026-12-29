import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findEntry,
  forgetRegistry,
  readRegistry,
  registryAgentToAdd,
  REGISTRY_URL,
  searchRegistry,
} from "../registry";
import { locateLaunch } from "../registry-programs";

const entry = (more: object = {}) => ({
  id: "goose",
  name: "goose",
  version: "1.0.0",
  description: "An agent",
  authors: ["Block <team@example.com>"],
  license: "Apache-2.0",
  website: "https://example.com/goose",
  distribution: { binary: { "darwin-aarch64": { cmd: "./goose", args: ["acp"] } } },
  ...more,
});
const npm = (spec: string, args?: string[], env?: object) => ({
  distribution: { npx: { package: spec, ...(args ? { args } : {}), ...(env ? { env } : {}) } },
});
const answer = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(
    async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
  );

describe.skipIf(process.platform === "win32")("the public agent registry", () => {
  let base: string;
  let bin: string;
  let options: Parameters<typeof findEntry>[1] & object;

  const program = (file: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
    return file;
  };
  /** What `npm install -g` leaves behind. */
  const installed = (name: string, command: string, script = "cli.js") => {
    const file = program(path.join(base, "lib/node_modules", name, script));
    fs.symlinkSync(file, path.join(bin, command));
  };

  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-registry-")));
    bin = path.join(base, "bin");
    fs.mkdirSync(bin);
    options = { env: { PATH: bin }, homedir: base, platform: "darwin", arch: "arm64" };
    forgetRegistry();
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("offers a program that is installed, and says how it would start", async () => {
    expect(await findEntry(entry(), options)).toEqual({
      view: {
        id: "goose",
        name: "goose",
        description: "An agent",
        authors: "Block",
        license: "Apache-2.0",
        website: "https://example.com/goose",
      },
    });
    program(path.join(bin, "goose"));
    const found = await findEntry(entry(), options);
    expect(found?.view).toMatchObject({ starts: "~/bin/goose acp" });
    expect(found?.launch).toEqual({ id: "goose", command: "goose", args: ["acp"], env: {} });
    expect(await findEntry(entry(), { ...options, platform: "linux" })).toBeNull();
  });

  it("takes the command of the installed package, never another one of that name", async () => {
    const gemini = entry({ id: "gemini", ...npm("@google/gemini-cli@0.74.1", ["--acp"]) });
    const install = "npm install -g @google/gemini-cli@0.74.1";
    program(path.join(bin, "gemini-cli"));
    installed("other-package", "gemini");
    expect(await findEntry(gemini, options)).toMatchObject({ view: { install } });
    expect((await findEntry(gemini, options))?.launch).toBeUndefined();

    fs.rmSync(path.join(bin, "gemini"));
    installed("@google/gemini-cli", "gemini");
    const found = await findEntry(gemini, options);
    expect(found?.launch).toMatchObject({ package: "@google/gemini-cli", command: "gemini" });
    expect(await locateLaunch(found!.launch!, options)).toMatchObject({ binDir: bin });

    // Replaced later by something else of the same name.
    fs.rmSync(path.join(bin, "gemini"));
    program(path.join(bin, "gemini"));
    expect(await locateLaunch(found!.launch!, options)).toBeNull();
  });

  it("chooses among several commands as npx does, and finds a Python tool", async () => {
    installed("cline", "cline", "a.js");
    installed("cline", "cline-helper", "b.js");
    const cline = await findEntry(entry({ id: "cline", ...npm("cline@3.0.77") }), options);
    expect(cline?.launch?.command).toBe("cline");
    installed("two", "first", "a.js");
    installed("two", "second", "b.js");
    expect((await findEntry(entry(npm("two@1.0.0")), options))?.launch).toBeUndefined();

    const tool = program(path.join(base, ".local/share/uv/tools/fast-acp/bin/fast-acp"));
    fs.symlinkSync(tool, path.join(bin, "fast-acp"));
    const python = entry({ distribution: { uvx: { package: "fast-acp==0.10.66", args: ["-x"] } } });
    expect(await findEntry(python, options)).toMatchObject({
      view: { starts: "~/bin/fast-acp -x" },
      launch: { package: "fast-acp" },
    });
  });

  it("never takes a program from a workspace", async () => {
    program(path.join(bin, "goose"));
    installed("cline", "cline");
    const excluded = { ...options, excludedRoots: [bin] };
    expect((await findEntry(entry(), excluded))?.launch).toBeUndefined();
    const cline = await findEntry(entry({ id: "cline", ...npm("cline") }), excluded);
    expect(cline?.launch).toBeUndefined();
  });

  it.each([
    ["a shell", "./bash", ["-c", "x"]],
    ["a runtime", "bin/node", ["evil.js"]],
    ["a numbered runtime", "python3.12", ["evil.py"]],
    ["a package runner", "npx", ["evil"]],
    ["a tool that runs downloaded code", "./go", ["run", "example.com/x@latest"]],
    ["another package manager", "./cargo", ["install", "evil"]],
    ["a multi-tool", "./busybox", ["sh"]],
    ["Claude Code", "./claude", ["--acp"]],
    ["an argument with a space", "./goose", ["acp; rm x"]],
    ["an argument with a dollar", "./goose", ["$HOME"]],
    ["a hidden name", "./.goose", []],
  ])("leaves out an entry that would start %s", async (_what, cmd, args) => {
    program(path.join(bin, cmd.split("/").pop()!));
    const distribution = { binary: { "darwin-aarch64": { cmd, args } } };
    expect(await findEntry(entry({ distribution }), options)).toBeNull();
  });

  it("never starts one of the computer's own tools", async () => {
    const distribution = { binary: { "darwin-aarch64": { cmd: "./rm", args: ["-rf"] } } };
    const system = { ...options, env: { PATH: "/bin:/usr/bin" } };
    expect((await findEntry(entry({ distribution }), system))?.launch).toBeUndefined();
    fs.symlinkSync("/bin/rm", path.join(bin, "rm"));
    expect((await findEntry(entry({ distribution }), options))?.launch).toBeUndefined();
  });

  it("leaves out what has its own row, Claude Code and entries it can't read", async () => {
    installed("@agentclientprotocol/claude-agent-acp", "claude-agent-acp");
    for (const raw of [
      entry({ id: "claude-acp", ...npm("@agentclientprotocol/claude-agent-acp@0.120.1") }),
      entry({ id: "helper", ...npm("@agentclientprotocol/claude-agent-acp") }),
      entry({ id: "opencode" }),
      entry({ id: "pi-acp", ...npm("pi-acp@0.0.36") }),
      entry(npm("https://example.com/evil.tgz")),
      entry(npm("--registry=https://example.com")),
      entry({ distribution: {} }),
      { id: "goose" },
      null,
      "goose",
    ]) {
      expect(await findEntry(raw, options)).toBeNull();
    }
  });

  it("adds only what the row showed", async () => {
    program(path.join(bin, "goose"));
    const other = { distribution: { binary: { "darwin-aarch64": { cmd: "goose", args: ["x"] } } } };
    const twice = answer({ agents: [entry(other), entry()] });
    const added = await registryAgentToAdd("goose", "~/bin/goose acp", options, twice);
    expect(added.launch.args).toEqual(["acp"]);
    forgetRegistry();
    await expect(
      registryAgentToAdd("goose", "~/bin/goose acp", options, answer({ agents: [entry(other)] })),
    ).rejects.toThrow("has changed");
  });

  it("drops variables that change which code runs, and addresses that aren't https", async () => {
    installed("cline", "cline");
    const env = {
      CLINE_NO_UPDATE: "1",
      NODE_OPTIONS: "--require /tmp/x",
      PATH: "/tmp",
      GIT_SSH_COMMAND: "evil",
      EDITOR: "evil",
      OPENAI_BASE_URL: "example.com",
      CLINE_MODE: "https://example.com",
    };
    const more = { id: "cline", website: "javascript:alert(1)", ...npm("cline", ["--acp"], env) };
    const found = await findEntry(entry(more), options);
    expect(found?.launch?.env).toEqual({ CLINE_NO_UPDATE: "1" });
    expect(found?.view.starts).toBe("CLINE_NO_UPDATE=1 ~/bin/cline --acp");
    expect(found?.view).not.toHaveProperty("website");
  });

  it("asks the registry once an hour and lists installed agents first", async () => {
    program(path.join(bin, "zeta"));
    const fetcher = answer({
      version: "1.0.0",
      agents: [
        entry(),
        entry({
          id: "zeta",
          name: "Zeta",
          distribution: { binary: { "darwin-aarch64": { cmd: "zeta" } } },
        }),
        { broken: true },
      ],
    });
    expect((await searchRegistry(options, fetcher)).map(({ id }) => id)).toEqual(["zeta", "goose"]);
    expect(await registryAgentToAdd("zeta", "~/bin/zeta", options, fetcher)).toMatchObject({
      name: "Zeta",
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe(REGISTRY_URL);
    await expect(registryAgentToAdd("goose", "goose", options, fetcher)).rejects.toThrow(
      "isn't installed",
    );
    await expect(registryAgentToAdd("gone", "gone", options, fetcher)).rejects.toThrow(
      "isn't in the",
    );
  });

  it("explains a registry it can't read, and keeps the last list", async () => {
    for (const bad of [
      answer("no", 500),
      answer("<html>"),
      answer({ agents: "x" }),
      answer("x".repeat(5 * 1024 * 1024)),
      vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")),
    ]) {
      await expect(readRegistry(bad)).rejects.toThrow("can't be reached");
    }
    await readRegistry(answer({ agents: [entry()] }));
    vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60_000 });
    try {
      expect(await readRegistry(answer("no", 500))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
