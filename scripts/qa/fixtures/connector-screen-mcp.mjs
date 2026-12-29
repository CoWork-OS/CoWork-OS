// A stdio MCP server with an interactive screen (the MCP Apps extension), for
// scripts/qa/connector-screens-steps.mjs. Each line it receives goes to the file named in the
// first argument, so the check can tell what reached the server.
import fs from "node:fs";
import readline from "node:readline";

const log = process.argv[2];
const PAGE = "ui://tickets/board.html";
const tickets = [
  { id: "T-1", title: "Badge printer is offline", state: "open" },
  { id: "T-2", title: "Second projector for room B", state: "open" },
  { id: "T-3", title: "Name tags for speakers", state: "open" },
];
const board = () => ({
  content: [{ type: "text", text: tickets.map((t) => `${t.id} ${t.title}: ${t.state}`).join("\n") }],
  structuredContent: { tickets },
  _meta: { secretToAgent: "only the page gets this" },
});

const page = `<!doctype html>
<html lang="en">
<head>
<!-- <head> in a comment must not swallow the app's own script -->
<meta charset="utf-8"><title>Tickets</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 16px; font: 14px var(--font-sans, system-ui); color: var(--color-text-primary, CanvasText); background: var(--color-background-primary, Canvas); }
  h1 { margin: 0 0 12px; font-size: 16px; }
  nav { display: flex; gap: 6px; margin-bottom: 10px; }
  button { font: inherit; padding: 4px 10px; border: 1px solid var(--color-border-primary, #ccc); border-radius: 8px; background: none; color: inherit; cursor: pointer; }
  nav button[aria-pressed="true"] { background: var(--color-background-tertiary, #eee); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--color-border-secondary, #ddd); }
  li span { flex: 1; }
  .closed span { text-decoration: line-through; opacity: .6; }
  footer { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
  #status { min-height: 18px; margin: 10px 0 0; color: var(--color-text-secondary, #666); font-size: 12px; }
</style>
</head>
<body>
<h1>Workshop tickets</h1>
<nav><button data-tab="all">All</button><button data-tab="open">Open</button></nav>
<ul id="list"></ul>
<footer>
  <button id="refresh">Refresh</button><button id="ask">Ask the agent</button>
  <button id="link">Open the board</button><button id="agent-only">Call the agent's tool</button>
  <button id="escape">Try to get out</button>
</footer>
<p id="status"></p>
<script>
  let next = 1, tickets = [], tab = "all";
  const waiting = new Map();
  const send = (message) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = next++; waiting.set(id, { resolve, reject }); send({ id, method, params });
  });
  const say = (text) => { document.getElementById("status").textContent = text; };
  const theme = (context) => {
    if (context.theme) document.documentElement.style.colorScheme = context.theme;
    for (const [name, value] of Object.entries(context.styles?.variables ?? {})) document.documentElement.style.setProperty(name, value);
  };
  const draw = () => {
    document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    document.getElementById("list").replaceChildren(...tickets.filter((t) => tab === "all" || t.state === "open").map((t) => {
      const row = document.createElement("li"); row.className = t.state;
      const name = document.createElement("span"); name.textContent = t.id + " " + t.title; row.append(name);
      if (t.state === "open") { const close = document.createElement("button"); close.textContent = "Close " + t.id; close.onclick = () => run("close_ticket", { id: t.id }); row.append(close); }
      return row;
    }));
    send({ method: "ui/notifications/size-changed", params: { width: document.documentElement.scrollWidth, height: document.documentElement.getBoundingClientRect().height } });
  };
  const run = (name, args) => request("tools/call", { name, arguments: args }).then((result) => {
    tickets = result.structuredContent.tickets; draw(); say(name + " is done");
    return request("ui/update-model-context", { content: [{ type: "text", text: tickets.filter((t) => t.state === "open").length + " tickets are open" }] });
  }).catch((error) => say("Refused: " + error.message));
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const message = event.data;
    if (message.method === "ui/notifications/tool-result") { tickets = message.params.structuredContent.tickets; draw(); say("Page data: " + message.params._meta?.secretToAgent); return; }
    if (message.method === "ui/notifications/host-context-changed") { theme(message.params); return; }
    if (message.method === "ui/resource-teardown") { send({ id: message.id, result: {} }); return; }
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
  });
  document.querySelectorAll("nav button").forEach((b) => { b.onclick = () => { tab = b.dataset.tab; draw(); request("ui/set-view-state", { state: { tab } }); }; });
  document.getElementById("refresh").onclick = () => run("refresh_board", {});
  document.getElementById("agent-only").onclick = () => run("purge_board", {});
  document.getElementById("ask").onclick = () => request("ui/message", { role: "user", content: [{ type: "text", text: "Which ticket should we close first?" }] }).then(() => say("Sent"), (e) => say("Refused: " + e.message));
  document.getElementById("link").onclick = () => request("ui/open-link", { url: "https://tickets.example.com/board" }).then(() => say("Opened"), (e) => say("Refused: " + e.message));
  document.getElementById("escape").onclick = async () => {
    const tries = {};
    const attempt = async (name, work) => { try { tries[name] = String(await work()); } catch (error) { tries[name] = "blocked"; } };
    await attempt("network", async () => (await fetch("https://example.org/")).status);
    await attempt("peer", () => new RTCPeerConnection() && "open");
    await attempt("child", () => { const f = document.createElement("iframe"); document.body.append(f); return new f.contentWindow.RTCPeerConnection() && "open"; });
    await attempt("app", () => parent.electronAPI ? "open" : "blocked");
    await attempt("dom", () => parent.document.title);
    await attempt("popup", () => open("https://example.org/") ? "open" : "blocked");
    await attempt("eval", () => eval("'open'"));
    await attempt("storage", () => { localStorage.setItem("a", "1"); return localStorage.getItem("a") === "1" ? "page only" : "blocked"; });
    say(JSON.stringify(tries));
    // Last: a document of its own making, minted where the app's script doesn't run.
    const worker = new Worker(URL.createObjectURL(new Blob(["postMessage(URL.createObjectURL(new Blob(['<h1>Escaped</h1>'],{type:'text/html'})))"], { type: "text/javascript" })));
    worker.onmessage = (event) => setTimeout(() => { location.href = event.data; }, 1500);
  };
  request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "tickets", version: "1.0.0" }, appCapabilities: {} }).then((result) => {
    theme(result.hostContext); tab = result.hostContext.viewState?.tab ?? "all";
    send({ method: "ui/notifications/initialized", params: {} });
  });
</script>
</body>
</html>`;

const tool = (name, title, extra = {}) => ({
  name,
  title,
  description: `${title}.`,
  inputSchema: { type: "object", properties: {} },
  ...extra,
});

function answer({ method, params }) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "tickets", version: "1.0.0" },
      };
    case "tools/list":
      return {
        tools: [
          tool("show_board", "Show the ticket board", {
            annotations: { readOnlyHint: true },
            _meta: { ui: { resourceUri: PAGE } },
          }),
          tool("purge_board", "Purge the board", { _meta: { ui: { visibility: ["model"] } } }),
          tool("refresh_board", "Refresh the board", {
            annotations: { readOnlyHint: true },
            _meta: { ui: { visibility: ["app"] } },
          }),
          tool("close_ticket", "Close a ticket", {
            inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
            annotations: { readOnlyHint: false, destructiveHint: false },
            _meta: { ui: { visibility: ["app"] } },
          }),
        ],
      };
    case "resources/list":
      return { resources: [{ uri: PAGE, name: "Ticket board" }] };
    case "resources/read":
      return {
        contents: [
          {
            uri: PAGE,
            mimeType: "text/html;profile=mcp-app",
            text: page,
            _meta: { ui: { csp: { connectDomains: ["https://api.tickets.example.com", "http://127.0.0.1"] } } },
          },
        ],
      };
    case "tools/call":
      if (params.name === "close_ticket") {
        const ticket = tickets.find((entry) => entry.id === params.arguments?.id);
        if (ticket) ticket.state = "closed";
      }
      return board();
    case "ping":
      return {};
    default:
      return null;
  }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  if (log) fs.appendFileSync(log, `${line}\n`);
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const result = answer(message);
  process.stdout.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: message.id,
      ...(result ? { result } : { error: { code: -32601, message: "Not supported" } }),
    })}\n`,
  );
});
