import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalPreviewProcessService,
  type LocalPreviewProcessServiceDeps,
} from "../LocalPreviewProcessService";

const testServerScript = [
  "const http = require('node:http');",
  "console.log('token=super-secret');",
  "console.log('preview-env=' + (process.env.COWORK_PREVIEW_TEST_SECRET || 'absent'));",
  "http.createServer((_req, res) => { res.statusCode = 200; res.end('ok'); }).listen(Number(process.env.PORT), '127.0.0.1');",
].join(" ");

const testTemplate = {
  id: "npm-dev" as const,
  label: "test server",
  executable: process.execPath,
  args: ["-e", testServerScript, "${PORT}"],
  description: "Test-only loopback server.",
};

describe("LocalPreviewProcessService", () => {
  const cleanup: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(cleanup.splice(0).map((action) => action()));
  });

  it("starts, health-checks, streams redacted logs, restarts, and revokes the exact URL", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-local-preview-"));
    cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
    const allowed: string[] = [];
    const revoked: string[] = [];
    const previousSecret = process.env.COWORK_PREVIEW_TEST_SECRET;
    process.env.COWORK_PREVIEW_TEST_SECRET = "must-not-cross-preview-boundary";
    const deps: LocalPreviewProcessServiceDeps = {
      templates: [testTemplate],
      allowLocalPreviewUrl: (url) => allowed.push(url),
      revokeLocalPreviewUrl: (url) => revoked.push(url),
    };
    const service = new LocalPreviewProcessService(deps);

    const started = await service.start({
      taskId: "task-1",
      workspaceId: "workspace-1",
      workspacePath: root,
      templateId: "npm-dev",
      healthPath: "/health",
    });

    expect(started.status).toBe("ready");
    expect(started.host).toBe("127.0.0.1");
    expect(started.port).toBeGreaterThanOrEqual(1024);
    expect(started.url).toBe(`http://127.0.0.1:${started.port}/`);
    expect((await service.health(started.id)).ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(service.get(started.id)?.logs.join("\n")).toContain("token=[REDACTED]");
    expect(service.get(started.id)?.logs.join("\n")).toContain("preview-env=absent");
    expect(allowed).toEqual([started.url]);

    await expect(
      service.start({
        taskId: "task-1",
        workspaceId: "workspace-1",
        workspacePath: root,
        templateId: "npm-dev",
      }),
    ).rejects.toThrow("already running");

    const restarted = await service.restart(started.id);
    expect(restarted.id).not.toBe(started.id);
    expect(restarted.status).toBe("ready");
    await service.stop(restarted.id);
    if (previousSecret === undefined) delete process.env.COWORK_PREVIEW_TEST_SECRET;
    else process.env.COWORK_PREVIEW_TEST_SECRET = previousSecret;
    expect(service.get(restarted.id)?.status).toBe("stopped");
    expect(revoked).toContain(started.url);
    expect(revoked).toContain(restarted.url);
  }, 20_000);

  it("rejects a working directory outside the workspace and invalid ports", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-local-preview-"));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-local-preview-outside-"));
    cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
    cleanup.push(() => fs.rm(outside, { recursive: true, force: true }));
    const service = new LocalPreviewProcessService({ templates: [testTemplate] });

    await expect(
      service.start({
        taskId: "task-1",
        workspaceId: "workspace-1",
        workspacePath: root,
        workingDirectory: outside,
        templateId: "npm-dev",
      }),
    ).rejects.toThrow("must stay within the workspace");
    await expect(
      service.start({
        taskId: "task-1",
        workspaceId: "workspace-1",
        workspacePath: root,
        templateId: "npm-dev",
        port: 80,
      }),
    ).rejects.toThrow("between 1024 and 65535");
  });

  const node = (script: string) => ["-e", script];
  const serve = (port: string, type = "text/html", status = 200) =>
    `require('node:http').createServer((q,r)=>{r.writeHead(${status},{'content-type':'${type}'});r.end('x')}).listen(${port},'127.0.0.1')`;
  async function setUp(deps: LocalPreviewProcessServiceDeps = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-project-run-"));
    const service = new LocalPreviewProcessService(deps);
    cleanup.push(async () => {
      await service.stopAll();
      await fs.rm(root, { recursive: true, force: true });
    });
    const run = (args: string[], installArgs?: string[], executable = process.execPath) =>
      service.start({
        taskId: "task-1",
        workspaceId: "workspace-1",
        workspacePath: root,
        templateId: "npm-dev",
        launch: {
          executable,
          args,
          label: "npm run dev",
          path: process.env.PATH ?? "",
          installArgs,
        },
      });
    return { root, service, run };
  }

  it("follows an app to the port it fixed itself, and to the page beside an API", async () => {
    const allowed: string[] = [];
    const revoked: string[] = [];
    const ports: number[] = [];
    const { run } = await setUp({
      allowLocalPreviewUrl: (url) => allowed.push(url),
      revokeLocalPreviewUrl: (url) => revoked.push(url),
      findPorts: async () => ports.map((port) => ({ port, ipv4: true })),
    });
    const free = async () => {
      const server = net.createServer().listen(0, "127.0.0.1");
      await new Promise((resolve) => server.once("listening", resolve));
      const { port } = server.address() as net.AddressInfo;
      await new Promise((resolve) => server.close(resolve));
      return port;
    };
    ports.push(await free(), await free());
    const started = await run(
      node(`${serve(String(ports[0]), "application/json")};${serve(String(ports[1]))}`),
    );
    expect(started).toMatchObject({ status: "ready", port: ports[1], command: "npm run dev" });
    expect(started.url).toBe(`http://127.0.0.1:${ports[1]}/`);
    expect(allowed.at(-1)).toBe(started.url);
    expect(revoked).toEqual([allowed[0]]);
  }, 20_000);

  it.skipIf(process.platform === "win32")(
    "finds and stops an app that a task runner starts in a process group of its own",
    async () => {
      const { root, service, run } = await setUp();
      const portFile = path.join(root, "port");
      const task = `const s=require('node:http').createServer((_q,r)=>{r.setHeader('Content-Type','text/html');r.end('ok')}).listen(0,'127.0.0.1',()=>require('node:fs').writeFileSync(${JSON.stringify(portFile)},String(s.address().port)))`;
      const started = await run(
        node(
          `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(task)}],{detached:true,stdio:'ignore'});setInterval(()=>{},1000)`,
        ),
      );
      expect(started.port).toBe(Number(await fs.readFile(portFile, "utf8")));
      await service.stop(started.id);
      await expect(fetch(started.url)).rejects.toThrow();
    },
    20_000,
  );

  it("shows an app whose first page is an error", async () => {
    const { run } = await setUp();
    expect((await run(node(serve("process.env.PORT", "text/html", 500)))).status).toBe("ready");
  }, 20_000);

  it("installs first, and says what went wrong when it can't", async () => {
    const { root, service, run } = await setUp();
    const mark = path.join(root, "installed");
    const install = node(`require('node:fs').writeFileSync(${JSON.stringify(mark)},'')`);
    const app = node(
      `if(!require('node:fs').existsSync(${JSON.stringify(mark)}))process.exit(3);${serve("process.env.PORT")}`,
    );
    await expect(run(app)).rejects.toThrow("ended with code 3");
    await expect(run(app, node("console.log('no network');process.exit(1)"))).rejects.toThrow(
      "couldn't be installed",
    );
    expect(service.list().at(-1)).toMatchObject({ status: "failed", logs: ["no network"] });
    const started = await run(app, install);
    expect(started.status).toBe("ready");
    expect(started.installing).toBeUndefined();
    await service.stop(started.id);
    await expect(run(app, undefined, "no-such-manager")).rejects.toThrow("isn't installed");
  }, 30_000);

  it("stops while it installs, and starts nothing after that", async () => {
    const { root, service, run } = await setUp();
    const mark = path.join(root, "ran");
    const running = run(
      node(`require('node:fs').writeFileSync(${JSON.stringify(mark)},'')`),
      node("setInterval(()=>{},1000)"),
    );
    const ended = expect(running).rejects.toThrow("The app was stopped.");
    await vi.waitFor(() => expect(service.list()[0]?.installing).toBe(true));
    const stopped = await service.stop(service.list()[0]!.id);
    await ended;
    expect(stopped.status).toBe("stopped");
    expect(service.list()[0]?.status).toBe("stopped");
    expect(service.list()[0]?.lastError).toBeUndefined();
    await expect(fs.access(mark)).rejects.toThrow();
  }, 20_000);
});
