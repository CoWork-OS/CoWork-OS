/** A second provider for disposable desktop profiles. Never point a real account at this server. */
import { once } from "node:events";
import { createServer } from "node:http";

export async function startLocalOllama() {
  const modelKey = "review-local:latest";
  const label = "Local Review";
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/tags")
        return res.end(JSON.stringify({ models: [{ name: modelKey, model: modelKey }] }));
      if (req.url === "/api/version") return res.end(JSON.stringify({ version: "0.12.0" }));
      if (req.url === "/api/show")
        return res.end(
          JSON.stringify({
            capabilities: ["completion", "tools"],
            model_info: { "llama.context_length": 32768 },
            details: { family: "llama" },
          }),
        );
      if (req.method !== "POST" || req.url !== "/api/chat") {
        res.writeHead(404);
        return res.end("{}");
      }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests.push(body);
      if (fixture.rateLimited) {
        res.writeHead(429, { "Retry-After": "1" });
        return res.end(JSON.stringify({ error: "Local test account rate limit exceeded." }));
      }
      if (body.stream) res.setHeader("Content-Type", "application/x-ndjson");
      res.end(
        JSON.stringify({
          model: body.model,
          message: { role: "assistant", content: await fixture.reply(body) },
          done: true,
          done_reason: "stop",
          prompt_eval_count: 21,
          eval_count: 7,
        }) + "\n",
      );
    } catch {
      res.writeHead(400);
      res.end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const fixture = {
    baseUrl,
    modelKey,
    label,
    requests,
    rateLimited: false,
    settings: {
      ollama: { baseUrl, model: modelKey },
      cachedOllamaModels: [{ key: modelKey, displayName: label, description: "Local QA provider" }],
    },
    reply: () => "Local test response. No files need editing for this demonstration.",
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
  return fixture;
}
