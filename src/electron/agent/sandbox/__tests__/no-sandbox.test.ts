import * as os from "os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NoSandbox } from "../sandbox-factory";
import type { Workspace } from "../../../../shared/types";

describe.skipIf(process.platform === "win32")("NoSandbox.execute", () => {
  afterEach(() => vi.unstubAllEnvs());
  const sandbox = new NoSandbox({ path: os.tmpdir() } as Workspace);

  it("passes only the named variables when the caller lists them", async () => {
    vi.stubEnv("FAKE_API_KEY", "sk-secret");
    const limited = await sandbox.execute("/usr/bin/env", ["env"], { envPassthrough: ["PATH"] });
    expect(limited.exitCode).toBe(0);
    expect(limited.stdout).toContain("PATH=");
    expect(limited.stdout).not.toContain("FAKE_API_KEY");

    const inherited = await sandbox.execute("/usr/bin/env", ["env"]);
    expect(inherited.stdout).toContain("FAKE_API_KEY");
  });

  it("stops the children of a detached command at the timeout", async () => {
    const result = await sandbox.execute("/bin/sh", ["-c", "sleep 30 & echo $!; wait"], {
      timeout: 500,
      detached: true,
    });
    expect(result.timedOut).toBe(true);
    const child = Number(result.stdout.trim());
    expect(child).toBeGreaterThan(0);
    await vi.waitFor(async () => {
      // A killed child may stay listed as a zombie until it is reaped.
      const state = await sandbox.execute("ps", ["-o", "stat=", "-p", String(child)]);
      expect(state.stdout.trim()).toMatch(/^(Z.*)?$/);
    });
  });
});
