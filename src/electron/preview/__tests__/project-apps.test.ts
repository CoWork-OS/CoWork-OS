import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { failedStartMessage, folderOfPreview } from "../../../shared/project-app";
import { parseListeningPorts } from "../listening-ports";
import { parseProcessFamily } from "../process-family";
import { findProjectApps } from "../project-apps";

const host = { assertTaskWorkspaceFilesystemAccess: () => undefined } as unknown as Parameters<
  typeof findProjectApps
>[0];
let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-project-apps-")));
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

async function write(file: string, content: unknown = "") {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, typeof content === "string" ? content : JSON.stringify(content));
}
const find = () => findProjectApps(host, "task", root);
const only = async (manifest: unknown) => {
  await write("package.json", manifest);
  const [app, ...others] = await find();
  expect(others).toEqual([]);
  return app;
};

describe("finding a project's app", () => {
  it("gives the address in the words of the program that takes it", async () => {
    const args = async (dev: string) => (await only({ scripts: { dev } }))?.args.slice(2);
    expect(await args("vite")).toEqual(["--", "--host", "${HOST}", "--port", "${PORT}"]);
    expect(await args("NODE_ENV=x cross-env A=1 next dev --turbo")).toEqual([
      "--",
      "--hostname",
      "${HOST}",
      "--port",
      "${PORT}",
    ]);
    // Options would reach the last command only, or a program that refuses them.
    expect(await args("vite & node server.js")).toEqual([]);
    expect(await args('concurrently "vite" "node api.js"')).toEqual([]);
    expect(await args("tsc -b && vite")).toHaveLength(5);
    // A second port would be an error in some of them.
    expect(await args("vite --port 4000")).toEqual(["--", "--host", "${HOST}"]);
    expect(await args("next dev -p 4000")).toEqual(["--", "--hostname", "${HOST}"]);
  });

  it("starts dev, or else start, and follows a script that only calls another", async () => {
    expect((await only({ scripts: { start: "node a.js", dev: "node b.js" } }))?.command).toBe(
      "npm run dev",
    );
    expect((await only({ scripts: { start: "node a.js" } }))?.command).toBe("npm run start");
    const followed = await only({ scripts: { dev: "npm run web", web: "vite" } });
    expect(followed?.command).toBe("npm run web");
    expect(followed?.args).toContain("--host");
    expect((await only({ scripts: { dev: "npm run dev" } }))?.command).toBe("npm run dev");
  });

  it("finds nothing where no page would show", async () => {
    expect(await find()).toEqual([]);
    expect(await only({ scripts: { test: "vitest" } })).toBeUndefined();
    expect(await only({ scripts: { start: "electron ." } })).toBeUndefined();
    expect(
      await only({ scripts: { dev: "node dev.js" }, devDependencies: { electron: "45" } }),
    ).toBeUndefined();
    await write("package.json", "{ broken");
    expect(await find()).toEqual([]);
  });

  it("picks the package manager the project uses", async () => {
    await write("bun.lock");
    expect((await only({ scripts: { dev: "vite" } }))?.command).toBe("bun run dev");
    await write("pnpm-lock.yaml");
    const pnpm = await only({ scripts: { dev: "vite" } });
    expect(pnpm?.args).toEqual(["run", "dev", "--host", "${HOST}", "--port", "${PORT}"]);
    expect((await only({ packageManager: "yarn@4.5.0", scripts: { dev: "vite" } }))?.manager).toBe(
      "yarn",
    );
  });

  it("says when packages are missing, also for an app of a monorepo", async () => {
    const manifest = { scripts: { dev: "vite" }, devDependencies: { vite: "8" } };
    expect((await only(manifest))?.needsInstall).toBe(true);
    expect((await only({ scripts: { dev: "node a.js" } }))?.needsInstall).toBe(false);
    await write("package.json", { private: true });
    await write("pnpm-lock.yaml");
    await write("apps/web/package.json", { ...manifest, name: "web" });
    await write("site/package.json", manifest);
    await write("node_modules/thing/package.json", manifest);
    await write(".hidden/package.json", manifest);
    const apps = await find();
    expect(apps.map((app) => app.folder)).toEqual(["site", "apps/web"]);
    // Installed at the top, where a monorepo's packages are.
    expect(apps.every((app) => !app.needsInstall && app.manager === "pnpm")).toBe(true);
    expect(apps[1]!.cwd).toBe(path.join(root, "apps", "web"));
  });
});

it("reads listening ports, and only those of this computer's own addresses", () => {
  expect(
    parseListeningPorts(
      "p12\nf3\nn*:3000\np13\nf4\nn[::1]:5173\nn127.0.0.1:5173\nn[::1]:4321\nn10.0.0.4:9000\n",
    ),
  ).toEqual([
    { port: 3000, ipv4: true },
    { port: 5173, ipv4: true },
    { port: 4321, ipv4: false },
  ]);
  expect(parseListeningPorts("")).toEqual([]);
});

it("finds what a program started, in any process group", () => {
  const at = "Fri Jan  1 10:00:00 2027";
  const line = (...ids: number[]) => `${ids.join("  ")} ${at}`;
  const list = [
    line(1, 0, 1),
    line(13, 12, 12),
    line(10, 1, 10),
    line(12, 10, 12),
    line(14, 1, 10),
    line(20, 1, 20),
    line(21, 20, 20),
  ].join("\n");
  expect(parseProcessFamily(list, 10)).toEqual(
    [13, 10, 12, 14].map((pid) => ({ pid, startedAt: at })),
  );
  expect(parseProcessFamily("", 10)).toEqual([]);
});

it("names the folder that a preview runs in", () => {
  const folder = (workspacePath: string, workingDirectory: string) =>
    folderOfPreview({ workspacePath, workingDirectory });
  expect(folder("/repo", "/repo")).toBe("");
  expect(folder("/repo", "/repo/apps/web")).toBe("apps/web");
  expect(folder("C:\\repo", "C:\\repo\\apps\\web")).toBe("apps/web");
});

it("hands a failed start to the agent, with output that can't end its own block", () => {
  const text = failedStartMessage(
    { command: "npm run dev", logs: ["a ``` b", "x".repeat(7_000)], lastError: "It ended." },
    "web",
  );
  expect(text).toContain("`npm run dev` in `web`");
  expect(text.length).toBeLessThan(6_400);
  expect(
    failedStartMessage({ command: "npm run dev", logs: ["a ``` b"] }, "").split("\n"),
  ).toContain("````");
});
