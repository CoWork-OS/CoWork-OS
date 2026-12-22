import { randomInt } from "crypto";
import { createServer } from "http";

/**
 * A free port on 127.0.0.1 for a server the test starts later. Asking the OS for one (port 0)
 * and closing it lets any other test's listener or outgoing connection be given the same port
 * in between, so this picks below the ranges Linux (32768+) and macOS (49152+) assign from.
 */
export async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = randomInt(20_000, 32_000);
    const probe = createServer();
    const free = await new Promise<boolean>((resolve) => {
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (!free) continue;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return port;
  }
  throw new Error("No free port found between 20000 and 32000");
}
