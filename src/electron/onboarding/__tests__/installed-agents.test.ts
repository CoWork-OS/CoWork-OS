import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { listInstalledAgents } from "../installed-agents";

let home = "";
afterEach(() => fs.rm(home, { recursive: true, force: true }));

it.skipIf(process.platform === "win32")("lists programs that are there to run", async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-agents-")));
  const bin = path.join(home, ".local", "bin");
  const workspace = path.join(home, "repo");
  await fs.mkdir(bin, { recursive: true });
  await fs.mkdir(workspace);
  const program = (file: string, mode = 0o755) => fs.writeFile(file, "#!/bin/sh\n", { mode });
  await program(path.join(bin, "cursor-agent"));
  await program(path.join(bin, "qwen"), 0o644);
  await program(path.join(workspace, "droid"));

  const found = await listInstalledAgents({
    env: { PATH: workspace },
    homedir: home,
    excludedRoots: [workspace],
  });
  expect(found).toContain("cursor");
  expect(found).not.toContain("qwen");
  expect(found).not.toContain("droid");
});
