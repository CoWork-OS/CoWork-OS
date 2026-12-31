import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterEach, expect, it } from "vitest";

let folder: string | undefined;

afterEach(() => {
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

it("sends every Figma tool to the v1 API", () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-figma-"));
  const source = fs.readFileSync("connectors/figma-mcp/src/index.ts", "utf8");
  const server = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // Answers each request with its own address, so nothing reaches Figma.
  const fetch = "globalThis.fetch = async (url) => Response.json({ handle: url, url });\n";
  const file = path.join(folder, "server.cjs");
  fs.writeFileSync(file, fetch + server);

  const calls: Array<[string, Record<string, unknown>]> = [
    ["figma.health", {}],
    ["figma.get_file", { fileKey: "KEY", ids: "1:2", depth: 2 }],
    ["figma.get_file_nodes", { fileKey: "KEY", ids: "1:2" }],
    ["figma.get_file_components", { fileKey: "KEY" }],
    ["figma.get_file_styles", { fileKey: "KEY" }],
  ];
  const messages = [
    { method: "notifications/initialized" },
    ...calls.map(([name, args], id) => ({
      id: id + 1,
      method: "tools/call",
      params: { name, arguments: args },
    })),
    // Leaves once the answers above are written.
    { id: 99, method: "shutdown" },
  ];
  const { stdout } = spawnSync(process.execPath, [file], {
    input: messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n"),
    env: { PATH: process.env.PATH, FIGMA_ACCESS_TOKEN: "synthetic" },
    encoding: "utf8",
    timeout: 20000,
  });

  const urls = [...stdout.matchAll(/https:\/\/[^"\\]+/g)].map(([url]) => url);
  expect([...new Set(urls)].sort()).toEqual(
    [
      "https://api.figma.com/v1/files/KEY/components",
      "https://api.figma.com/v1/files/KEY/styles",
      "https://api.figma.com/v1/files/KEY?ids=1%3A2",
      "https://api.figma.com/v1/files/KEY?ids=1%3A2&depth=2",
      "https://api.figma.com/v1/me",
    ].sort(),
  );
});
