import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// A test that does not choose its own data folder would use the real ~/.cowork. Every such
// test then shares one connector pause journal, and a send fails when the disk or another
// test file's lock holds the journal up for 500 ms. /dev/shm is memory, so on Linux the
// journal does not wait for the disk either.
if (!process.env.COWORK_USER_DATA_DIR) {
  const parent = process.platform === "linux" && existsSync("/dev/shm") ? "/dev/shm" : tmpdir();
  const dir = mkdtempSync(join(parent, "cowork-test-data-"));
  process.env.COWORK_USER_DATA_DIR = dir;
  afterAll(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows keeps a file that the journal's worker still has open. The folder is temporary.
    }
  });
}
