// Stands in for an installed agent in these tests. It speaks the Agent Client Protocol on its
// standard input and output, plays FAKE_AGENT.turns and writes what it receives to FAKE_LOG.
import fs from "node:fs";
import readline from "node:readline";

const plan = JSON.parse(process.env.FAKE_AGENT || "{}");
if (process.argv[2] === "--version") {
  console.log(plan.printedVersion ?? `opencode v${plan.version}`);
  process.exit(0);
}
if (process.argv.includes("--standalone")) {
  // OpenCode 2 lists each file, then what the variable adds, without what it doesn't know.
  const { agents, policies } = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "{}");
  const info = { agents, ...(plan.dropsPolicies ? {} : { policies }) };
  const files = (plan.files ?? []).map((file) => ({ type: "document", path: "a", info: file }));
  const config = [...files, { type: "directory", path: "b" }, { type: "document", info }];
  if (plan.files !== null) {
    console.log(JSON.stringify(process.argv[3] === "agents" ? (plan.agents ?? []) : config));
  }
  process.exit(plan.files === null ? 1 : 0);
}
if (process.argv[2] === "debug") {
  // OpenCode's own reading of its settings.
  if (plan.settings !== null) console.log(JSON.stringify(plan.settings ?? {}));
  process.exit(plan.settings === null ? 1 : 0);
}
const note = (entry) => fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(entry)}\n`);
note({ start: process.argv.slice(2), cwd: process.cwd(), pid: process.pid, env: process.env });
if (plan.crash) {
  console.error(plan.crash);
  process.exit(3);
}

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const waiting = new Map();
let nextId = 0;
let signedIn = !plan.needsSignIn;
let options = plan.configOptions;
// Like OpenCode, it offers the agents of its settings as modes.
const given = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "{}").default_agent;
if (plan.askFirstMode && given) {
  options = options.map((option) =>
    option.id === "mode"
      ? { ...option, options: [...option.options, { value: given, name: given }] }
      : option,
  );
}
let cancelled = () => {};
const session = plan.sessionId ?? "session-1";

const ask = (method, params) =>
  new Promise((resolve) => {
    const id = `agent-${(nextId += 1)}`;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

/** Asks the first MCP server CoWork offered. */
let servers = [];
async function callServer(method, params) {
  const [{ url, headers }] = servers;
  const response = await fetch(url, {
    method: "POST",
    headers: Object.fromEntries(headers.map(({ name, value }) => [name, value])),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await response.json()).result;
}

const known = () => ({
  ...(options ? { configOptions: options } : {}),
  ...(plan.models ? { models: plan.models } : {}),
  ...(plan.modes ? { modes: plan.modes } : {}),
});

async function play(sessionId) {
  const turns = plan.turns ?? [];
  const steps = turns.length > 1 ? turns.shift() : (turns[0] ?? []);
  const wasCancelled = new Promise((resolve) => {
    cancelled = () => resolve("cancelled");
  });
  for (const step of steps) {
    if (step.update) send({ method: "session/update", params: { sessionId, update: step.update } });
    if (step.write) fs.writeFileSync(step.write.path, step.write.text);
    if (step.remove) fs.rmSync(step.remove);
    if (step.raw) process.stdout.write(step.raw);
    if (step.exit !== undefined) process.exit(step.exit);
    if (step.reject) throw { code: -32602, message: step.reject };
    if (step.hang) return wasCancelled;
    if (step.deaf) return new Promise(() => {});
    if (step.request) {
      const { method, params } = step.request;
      note({ answer: await ask(method, { sessionId, ...params }) });
    }
    if (step.mcp) note({ mcp: await callServer("tools/call", step.mcp) });
    if ("stop" in step) return step.stop;
  }
  return "end_turn";
}

const handlers = {
  initialize: () => ({
    protocolVersion: plan.protocolVersion ?? 1,
    agentCapabilities: {
      loadSession: plan.load === true,
      promptCapabilities: { image: plan.image === true },
      sessionCapabilities: plan.sessionCapabilities ?? {},
      ...(plan.mcpCapabilities ? { mcpCapabilities: plan.mcpCapabilities } : {}),
    },
    agentInfo: { name: "fake", version: plan.version ?? "9.8.7" },
    authMethods: plan.authMethods ?? [],
  }),
  authenticate: () => {
    if (plan.dieAtSignIn) process.exit(3);
    if (plan.refuseSignIn) throw { code: -32602, message: "Login failed" };
    signedIn = true;
    return {};
  },
  "session/new": () => {
    if (!signedIn) throw { code: -32000, message: "Authentication required: code ABCD" };
    if (plan.untrusted && !process.argv.includes("--trust")) {
      throw { code: -32600, message: "Workspace Trust Required: this folder is not trusted." };
    }
    return { sessionId: session, ...known() };
  },
  "session/resume": ({ sessionId }) => {
    if (!signedIn) throw { code: -32000, message: "Authentication required: code ABCD" };
    if (plan.lost) throw { code: -32602, message: `No session ${sessionId}` };
    return known();
  },
  // plan.sessions holds one list of conversations for each page.
  "session/list": ({ cursor }) => {
    if (!signedIn) throw { code: -32000, message: "Authentication required: code ABCD" };
    const page = Number(cursor ?? 0);
    const more = page + 1 < (plan.sessions ?? []).length;
    return {
      sessions: plan.sessions?.[page] ?? [],
      ...(more ? { nextCursor: `${page + 1}` } : {}),
    };
  },
  "session/load": async ({ sessionId }) => {
    const old = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Old" } };
    for (const update of plan.replay ?? [old]) {
      send({ method: "session/update", params: { sessionId, update } });
    }
    if (plan.askWhileLoading) {
      const { method, params } = plan.askWhileLoading;
      note({ answer: await ask(method, { sessionId, ...params }) });
    }
    return known();
  },
  "session/set_config_option": ({ configId, value }) => {
    if (plan.ignoreMode && configId === "mode") return { configOptions: options };
    options = options.map((option) =>
      option.id === configId ? { ...option, currentValue: value } : option,
    );
    if (configId === "model") options.push(...(plan.optionsWith?.[value] ?? []));
    return { configOptions: options };
  },
  "session/set_model": () => ({}),
  "session/close": () => ({}),
  "session/delete": () => ({}),
  "session/prompt": async ({ sessionId }) => ({ stopReason: await play(sessionId) }),
};

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (!message.method) {
    waiting.get(message.id)?.(message.result ?? { error: message.error });
    return;
  }
  note({ method: message.method, params: message.params });
  if (message.method === "session/cancel") return cancelled();
  if (message.id === undefined) return;
  try {
    const handler = handlers[message.method];
    servers = message.params?.mcpServers ?? servers;
    if (!handler) throw { code: -32601, message: "Unknown method" };
    send({ id: message.id, result: await handler(message.params) });
  } catch (error) {
    send({ id: message.id, error: { code: error.code ?? 1, message: error.message } });
  }
});
process.stdin.on("end", () => process.exit(0));
