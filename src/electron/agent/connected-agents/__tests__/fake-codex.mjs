// Stands in for `codex app-server` in these tests. It answers as Codex 0.180 was seen to, plays
// FAKE_CODEX.turns and writes what it receives to FAKE_LOG.
import fs from "node:fs";
import readline from "node:readline";

const plan = JSON.parse(process.env.FAKE_CODEX || "{}");
const note = (entry) => fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(entry)}\n`);
note({ start: process.argv.slice(2), pid: process.pid });

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const tell = (method, params) => send({ method, params });
const waiting = new Map();
let nextId = 0;
const ask = (method, params) =>
  new Promise((resolve) => {
    nextId += 1;
    waiting.set(nextId, resolve);
    send({ id: nextId, method, params });
  });

const THREAD = "thread-1";
const TURN = "turn-1";
let interrupted = () => {};
/** Added to the turn and not read yet. */
const added = [];
let onAdded = () => {};

/** A step is an item that starts or ends, a question about one, or anything else as it is sent. */
async function play() {
  const steps = (plan.turns ?? []).shift() ?? [];
  const stopped = new Promise((resolve) => {
    interrupted = () => resolve({ status: "interrupted", error: null });
  });
  for (const { thread = THREAD, ...step } of steps) {
    const at = { threadId: thread, turnId: thread === THREAD ? TURN : `turn-of-${thread}` };
    if (step.started) tell("item/started", { ...at, item: step.started });
    if (step.completed) tell("item/completed", { ...at, item: step.completed });
    if (step.tell) tell(step.tell, { ...at, ...step.params });
    if (step.ask) note({ answer: await ask(step.ask, { ...at, ...step.params }) });
    if (step.write) fs.writeFileSync(step.write.path, step.write.text);
    if (step.remove) fs.rmSync(step.remove);
    if (step.fail) return { status: "failed", error: step.fail };
    if (step.exit) process.exit(3);
    // Codex reads what was added before its next step, and gives it back with its id.
    if (step.read) {
      while (added.length === 0) await new Promise((resolve) => (onAdded = resolve));
      const { clientUserMessageId: clientId, input: content } = added.shift();
      tell("item/started", { ...at, item: { type: "userMessage", id: "u1", clientId, content } });
    }
    if (step.hang) return stopped;
  }
  return { status: "completed", error: null };
}

/** What a conversation runs with, as it was asked for unless the plan says otherwise. */
const opened = ({ approvalPolicy, approvalsReviewer, sandbox }, id) => ({
  thread: { id, path: `/sessions/${id}.jsonl` },
  model: "astra",
  serviceTier: null,
  reasoningEffort: null,
  approvalPolicy,
  approvalsReviewer,
  sandbox:
    sandbox === "read-only"
      ? { type: "readOnly", networkAccess: false }
      : { type: "dangerFullAccess" },
  ...plan.opened,
});

const MODELS = [
  {
    id: "astra",
    model: "astra",
    displayName: "Astra",
    description: "For most work",
    hidden: false,
    supportedReasoningEfforts: ["low", "xhigh"].map((reasoningEffort) => ({ reasoningEffort })),
    defaultReasoningEffort: "low",
    serviceTiers: [{ id: "priority", name: "Fast", description: "Uses more of your plan" }],
    defaultServiceTier: null,
  },
  {
    id: "mini",
    model: "mini",
    displayName: "Mini",
    description: "",
    hidden: false,
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
    defaultReasoningEffort: "low",
    serviceTiers: [],
    defaultServiceTier: null,
  },
  { id: "secret", model: "secret", displayName: "Secret", description: "", hidden: true },
];

const handlers = {
  initialize: () => ({
    userAgent: `cowork_os/${plan.version ?? "0.180.0"} (Mac OS 27.3.0; arm64)`,
    codexHome: process.env.CODEX_HOME,
  }),
  "account/read": () => ({
    account: plan.signedOut ? null : { type: plan.accountType ?? "chatgpt" },
    requiresOpenaiAuth: plan.requiresOpenaiAuth ?? true,
  }),
  "model/list": ({ cursor }) =>
    cursor
      ? { data: MODELS.slice(1), nextCursor: null }
      : { data: MODELS.slice(0, 1), nextCursor: "more" },
  "config/read": () => ({ config: plan.config ?? {}, layers: plan.layers ?? [] }),
  "thread/start": (params) => opened(params, THREAD),
  "thread/resume": (params) => {
    if (plan.lost) throw { code: -32600, message: `no rollout found for ${params.threadId}` };
    return opened(params, params.threadId);
  },
  "thread/list": ({ cursor }) =>
    cursor
      ? { data: [{ id: "old-2", cwd: "/b", preview: "Second", updatedAt: 1 }], nextCursor: null }
      : {
          data: [{ id: "old-1", cwd: "/a", name: "First", preview: "x", updatedAt: 1_700_000_000 }],
          nextCursor: "more",
        },
  "thread/read": () => ({ thread: { turns: plan.earlier ?? [] } }),
  "turn/start": () => {
    if (plan.refuseTurn) throw { code: -32600, message: plan.refuseTurn };
    void play().then((turn) => {
      setTimeout(
        () => tell("turn/completed", { threadId: THREAD, turn: { id: TURN, ...turn } }),
        5,
      );
      // A script that the turn left running can still want something.
      if (!plan.asksLater) return;
      setTimeout(async () => {
        const params = { threadId: THREAD, turnId: TURN, ...plan.asksLater.params };
        note({ answer: await ask(plan.asksLater.ask, params) });
      }, 200);
    });
    return { turn: { id: TURN } };
  },
  "turn/steer": (params) => {
    if (plan.refuseSteer) throw { code: -32600, message: "no active turn to steer" };
    added.push(params);
    onAdded();
    return { turnId: TURN };
  },
  "account/rateLimits/read": () => {
    if (!plan.limits) throw { code: -32600, message: "usage unavailable" };
    return plan.limits;
  },
  "turn/interrupt": ({ threadId }) => {
    if (threadId === THREAD) interrupted();
    return {};
  },
};

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  if (!method) {
    waiting.get(id)?.(result ?? { error });
    return;
  }
  note({ method, params });
  if (id === undefined) return;
  try {
    if (!handlers[method]) throw { code: -32601, message: `Unknown method ${method}` };
    send({ id, result: handlers[method](params) });
  } catch (failure) {
    send({ id, error: { code: failure.code ?? -32603, message: failure.message } });
  }
});
