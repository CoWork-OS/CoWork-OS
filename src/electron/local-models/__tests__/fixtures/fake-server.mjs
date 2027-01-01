// Stands in for llama.cpp's server: the same options, `/health` and one chat endpoint.
// FAKE_* options after `--` make it slow, or let it end by itself.
import http from "node:http";

const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const startedAt = Date.now();
const loadMs = Number(option("--fake-load-ms") ?? 0);
if (process.argv.includes("--fake-broken")) {
  console.error("not enough memory");
  process.exit(1);
}

http
  .createServer((request, response) => {
    const answer = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.url === "/health") {
      return answer(Date.now() - startedAt < loadMs ? 503 : 200, {});
    }
    if (request.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}`) {
      return answer(401, {});
    }
    if (request.url === "/v1/crash") process.exit(3);
    answer(200, { pid: process.pid, args: process.argv.slice(2), env: Object.keys(process.env) });
  })
  .listen(Number(option("--port")), option("--host"));
