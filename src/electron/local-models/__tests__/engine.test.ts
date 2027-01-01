import { spawn } from "node:child_process";
import { once } from "node:events";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalModelEngine,
  serverArguments,
  type EngineConnection,
  type EngineModel,
} from "../engine";
import { startServer } from "../server-process";

const fixtures = path.join(__dirname, "fixtures");
const fakeServer = path.join(fixtures, "fake-server.mjs");
const model = (id: string, ...args: string[]): EngineModel => ({
  id,
  file: `/models/${id}.gguf`,
  contextTokens: 32_768,
  promptCacheMb: 512,
  args,
});
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = (pid: number) => vi.waitFor(() => expect(isAlive(pid)).toBe(false), 5_000);

interface Answer {
  pid: number;
  args: string[];
  env: string[];
}
const ask = async ({ baseUrl, apiKey }: EngineConnection): Promise<Answer> => {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    headers: { authorization: `Bearer ${apiKey}` },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Answer;
};

describe.skipIf(process.platform === "win32")("the engine", () => {
  const engines: LocalModelEngine[] = [];
  const engine = (options: Partial<ConstructorParameters<typeof LocalModelEngine>[0]> = {}) => {
    const made = new LocalModelEngine({
      program: () => process.execPath,
      start: (program, args, env) => startServer(program, [fakeServer, ...args], env),
      ...options,
    });
    engines.push(made);
    return made;
  };
  const crash = async (connection: EngineConnection) => {
    await fetch(`${connection.baseUrl}/crash`, {
      headers: { authorization: `Bearer ${connection.apiKey}` },
    }).catch(() => undefined);
  };

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(engines.splice(0).map((made) => made.close()));
  });

  it("listens on this computer only and asks for a key", async () => {
    vi.stubEnv("SOME_API_KEY", "secret");
    const connection = await engine().use(model("a"));
    expect(new URL(connection.baseUrl).hostname).toBe("127.0.0.1");
    expect(connection.apiKey).toMatch(/^[0-9a-f]{64}$/);
    expect((await fetch(`${connection.baseUrl}/models`)).status).toBe(401);
    const { args, env } = await ask(connection);
    expect(args.join(" ")).toContain("--host 127.0.0.1");
    // The key is not in the process list, and CoWork's own keys stay with CoWork.
    expect(args).not.toContain(connection.apiKey);
    expect(env).not.toContain("SOME_API_KEY");
  });

  it("keeps extra options after its own", () => {
    expect(serverArguments(model("a", "--temp", "0.6"), 4_321).slice(-2)).toEqual([
      "--temp",
      "0.6",
    ]);
  });

  it("uses one server for requests at the same time, with a new key for each start", async () => {
    const one = engine();
    const [first, second] = await Promise.all([one.use(model("a")), one.use(model("a"))]);
    expect((await ask(first)).pid).toBe((await ask(second)).pid);
    await one.stop();
    const third = await one.use(model("a"));
    expect(third.apiKey).not.toBe(first.apiKey);
  });

  it("waits until the model is loaded", async () => {
    const one = engine();
    const starting = one.use(model("a", "--fake-load-ms", "600"));
    expect(one.loadedId).toBeNull();
    await starting;
    expect(one.loadedId).toBe("a");
  });

  it("changes the model once the current one has answered", async () => {
    const one = engine();
    const first = await one.use(model("a"));
    const { pid } = await ask(first);
    let changed = false;
    const second = one.use(model("b")).then((connection) => {
      changed = true;
      return connection;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(changed).toBe(false);
    expect(isAlive(pid)).toBe(true);
    first.release();
    expect((await ask(await second)).args).toContain("/models/b.gguf");
    await gone(pid);
  });

  it("leaves memory after the idle time, but not during a request", async () => {
    const one = engine({ idleMs: 200 });
    const first = await one.use(model("a"));
    const second = await one.use(model("a"));
    const { pid } = await ask(first);
    first.release();
    first.release();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(isAlive(pid)).toBe(true);
    second.release();
    await gone(pid);
    expect(one.loadedId).toBeNull();
  });

  it("starts again after a crash, and stops trying when it goes on crashing", async () => {
    const one = engine();
    for (let i = 0; i < 3; i += 1) {
      const connection = await one.use(model("a"));
      await crash(connection);
      expect(await connection.crashed()).toBe(true);
      connection.release();
    }
    await expect(one.use(model("a"))).rejects.toThrow("stopped several times in a row");
    one.forgive();
    await expect(one.use(model("a"))).resolves.toBeDefined();
  });

  it("does not call a stop by the person a crash", async () => {
    const one = engine();
    const connection = await one.use(model("a"));
    const { pid } = await ask(connection);
    await one.stop();
    expect(isAlive(pid)).toBe(false);
    expect(await connection.crashed()).toBe(false);
  });

  it("ends only the model that was running, not the one another task waits for", async () => {
    const one = engine();
    const first = await one.use(model("a"));
    const { pid } = await ask(first);
    const waiting = one.use(model("b", "--fake-load-ms", "600"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await one.stop();
    expect(isAlive(pid)).toBe(false);
    expect(one.loadedId).toBeNull();
    expect((await ask(await waiting)).args).toContain("/models/b.gguf");
  });

  it("says that a model could not start", async () => {
    await expect(engine().use(model("a", "--fake-broken"))).rejects.toThrow("could not start");
    await expect(
      engine({ startTimeoutMs: 400 }).use(model("a", "--fake-load-ms", "60000")),
    ).rejects.toThrow("too long to start");
  });

  it("lets a cancelled task go while the model loads for the next one", async () => {
    const one = engine();
    const cancel = new AbortController();
    const cancelled = one.use(model("a", "--fake-load-ms", "500"), cancel.signal);
    cancel.abort(new Error("Cancelled"));
    await expect(cancelled).rejects.toThrow("Cancelled");
    await vi.waitFor(() => expect(one.loadedId).toBe("a"), 5_000);
  });

  it("starts nothing once CoWork closes", async () => {
    const one = engine();
    await one.close();
    await expect(one.use(model("a"))).rejects.toThrow("closing");
  });

  it("leaves no server and no watcher behind when CoWork is killed", async () => {
    const owner = spawn(
      process.execPath,
      [
        "--no-warnings",
        path.join(fixtures, "server-owner.mjs"),
        fakeServer,
        "--port",
        "0",
        "--host",
        "127.0.0.1",
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const [line] = (await once(owner.stdout, "data")) as [Buffer];
    const pid = Number(line.toString());
    expect(isAlive(pid)).toBe(true);
    owner.kill("SIGKILL");
    await gone(pid);
  });
});
