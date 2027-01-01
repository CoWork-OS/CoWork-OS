import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, vi } from "vitest";
import { shellPath } from "../shell-path";

it.skipIf(process.platform === "win32")(
  "ends a shell that hangs, and asks again the next time",
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-shell-path-"));
    const shell = path.join(root, "shell");
    const asked = path.join(root, "asked");
    // The first time it ignores the usual signal, as an interactive shell does.
    await fs.writeFile(
      shell,
      `#!/bin/sh\nif [ ! -e "${asked}" ]; then : > "${asked}"; trap '' TERM; sleep 12; sleep 12; fi\nPATH=/from/the/shell\nexec /bin/sh -c "$2"\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("SHELL", shell);
    try {
      const startedAt = Date.now();
      expect(await shellPath()).not.toContain("/from/the/shell");
      expect(Date.now() - startedAt).toBeLessThan(9_000);
      expect((await shellPath()).split(":")[0]).toBe("/from/the/shell");
    } finally {
      vi.unstubAllEnvs();
      await fs.rm(root, { recursive: true, force: true });
    }
  },
  20_000,
);
