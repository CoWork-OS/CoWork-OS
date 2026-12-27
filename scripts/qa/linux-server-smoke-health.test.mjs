import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { waitForHealth } from "../smoke-linux-server-package.mjs";

async function serve(status, body, run) {
  const server = http.createServer((_request, response) => response.writeHead(status).end(body));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const child = { exitCode: null };

test("a server that reports ok is healthy", () =>
  serve(200, '{"status":"ok"}', (port) => waitForHealth(port, child, 500)));

for (const [name, status, body, reason] of [
  ["a page that is not JSON", 200, "<html>Sign in</html>", /invalid JSON/],
  ["another status", 200, '{"status":"starting"}', /unexpected status/],
  ["an error code", 503, '{"status":"ok"}', /503/],
]) {
  test(`${name} is not healthy`, () =>
    serve(status, body, (port) => assert.rejects(waitForHealth(port, child, 500), reason)));
}
