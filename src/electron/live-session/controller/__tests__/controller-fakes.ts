import { EventEmitter } from "events";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, vi } from "vitest";
import {
  DEFAULT_LIVE_SESSION_SETTINGS,
  type LivePillAction,
  type LiveSessionSettings,
  type LiveSessionViewState,
} from "../../../../shared/live-session";
import type {
  LiveAdapterCapabilities,
  LiveAdapterEvent,
  LiveModelAdapter,
  LiveSessionConfig,
} from "../../adapters/types";
import { LIVE_PROVIDERS } from "../../adapters";
import type { LivePillBridge, LiveSessionHostDeps } from "../../host";
import { LiveBudget } from "../../live-budget";
import type { LiveWatchFrame } from "../../live-watch";
import {
  LiveSessionController,
  type LiveControllerEnv,
  type LiveWatchHandle,
} from "../LiveSessionController";
import { LiveTaskRegistry, type LiveSessionCapability } from "../live-task-registry";

export const TARGET = { appName: "Notes", bundleId: "com.apple.Notes", pid: 4242, windowId: 77 };
export const SNAPSHOT_1 = "11111111-1111-4111-8111-111111111111";
export const SNAPSHOT_2 = "22222222-2222-4222-8222-222222222222";
export const SNAPSHOT_3 = "33333333-3333-4333-8333-333333333333";
export const TOKEN_SEND = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const TOKEN_BOLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const TOKEN_FIELD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const TOKEN_OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

/** A view of the target window: Send button, Bold button, a text field. */
export function viewResult(snapshotId = SNAPSHOT_1, overrides: Record<string, unknown>[] = []) {
  const rows: Record<string, unknown>[] = [
    {
      token: TOKEN_SEND,
      role: "AXButton",
      title: "Send",
      enabled: true,
      frame: { x: 110, y: 210, w: 40, h: 20 },
    },
    {
      token: TOKEN_BOLD,
      role: "AXButton",
      title: "Bold",
      enabled: true,
      frame: { x: 160, y: 210, w: 40, h: 20 },
    },
    {
      token: TOKEN_FIELD,
      role: "AXTextField",
      title: "Title",
      value: "old title",
      canSetValue: true,
      focused: true,
      frame: { x: 110, y: 250, w: 200, h: 24 },
    },
    ...overrides,
  ];
  return {
    snapshotId,
    pid: TARGET.pid,
    windowId: TARGET.windowId,
    windowTitle: "My note",
    elements: rows,
    truncated: false,
  };
}

export const SMALL_USAGE = {
  inputTextTokens: 10,
  inputAudioTokens: 0,
  inputImageTokens: 0,
  cachedInputTokens: 0,
  outputTextTokens: 1,
  outputAudioTokens: 0,
};

export class FakeAdapter implements LiveModelAdapter {
  readonly provider;
  capabilities: LiveAdapterCapabilities;
  config?: LiveSessionConfig;
  onEvent?: (event: LiveAdapterEvent) => void;
  connect = vi.fn(async (config: LiveSessionConfig, onEvent: (event: LiveAdapterEvent) => void) => {
    this.config = config;
    this.onEvent = onEvent;
  });
  sendAudio = vi.fn();
  sendFrame = vi.fn();
  sendToolResult = vi.fn((callId: string, result: unknown, _opts?: unknown) => {
    this.results.set(callId, result as Record<string, unknown>);
    // The provider continues with a response, as a real one would.
    const responseId = `resp-${callId}`;
    this.emit({ type: "response_started", responseId });
    this.emit({ type: "response_done", responseId, usage: SMALL_USAGE });
    for (const wake of this.waiters.splice(0)) wake();
  });
  addContext = vi.fn();
  releaseResponse = vi.fn();
  discardTurn = vi.fn();
  interrupt = vi.fn();
  close = vi.fn();
  readonly results = new Map<string, Record<string, unknown>>();
  private waiters: (() => void)[] = [];

  constructor(provider: keyof typeof LIVE_PROVIDERS = "openai") {
    this.provider = provider;
    this.capabilities = { ...LIVE_PROVIDERS[provider].capabilities };
  }

  emit(event: LiveAdapterEvent): void {
    this.onEvent?.(event);
  }

  /** Calls a tool and waits for its result. */
  async call(name: string, args: unknown, callId = `call-${Math.random()}`) {
    this.emit({ type: "tool_call", callId, name, args });
    while (!this.results.has(callId))
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    return this.results.get(callId) as Record<string, unknown>;
  }
}

export class FakeWatch extends EventEmitter {
  waitUntilReady = vi.fn(async () => {});
  keyframe = vi.fn(() => {
    setTimeout(() => this.frame(), 1);
    return true;
  });
  stop = vi.fn(async () => ({ code: 0, signal: null }));

  frame(overrides: Partial<LiveWatchFrame> = {}): LiveWatchFrame {
    const frame: LiveWatchFrame = {
      jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
      width: 1000,
      height: 500,
      // Window at (100, 200) in points, 500x250: 2 frame px per point.
      windowFrame: { x: 100, y: 200, w: 500, h: 250 },
      ts: Date.now(),
      ...overrides,
    };
    this.emit("frame", frame);
    return frame;
  }
}

export class FakePill implements LivePillBridge {
  states: LiveSessionViewState[] = [];
  private actionListener?: (action: LivePillAction) => void;
  show = vi.fn(async () => {});
  close = vi.fn();
  setState = vi.fn((state: LiveSessionViewState) => {
    this.states.push(state);
  });
  startMic = vi.fn(async () => {});
  stopMic = vi.fn();
  onMicAudio = vi.fn(() => () => {});
  playAudio = vi.fn();
  flushAudio = vi.fn();
  onPlayed = vi.fn(() => () => {});
  onAction = vi.fn((listener: (action: LivePillAction) => void) => {
    this.actionListener = listener;
    return () => {
      this.actionListener = undefined;
    };
  });
  showHighlight = vi.fn();
  showCursor = vi.fn();

  get last(): LiveSessionViewState | undefined {
    return this.states.at(-1);
  }

  act(action: LivePillAction): void {
    this.actionListener?.(action);
  }

  /** Waits until the pill shows a pending prompt of this kind. */
  async waitForPrompt(kind: string, timeoutMs = 4000) {
    const started = Date.now();
    for (;;) {
      const pending = this.last?.pending;
      if (pending?.kind === kind) return pending;
      if (Date.now() - started > timeoutMs) throw new Error(`No ${kind} prompt`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
}

/**
 * The fake provider replies at once, so several replies can hold their worst case before the
 * ledger has settled the first (each may hold a quarter of the default cap). The caps leave room
 * for that, or a slow disk ends the session; tests about the caps set their own.
 */
const ROOMY_CAPS = { sessionCapUsd: 100, lifetimeCapUsd: 1000 };

export function settingsWith(overrides: Partial<LiveSessionSettings> = {}): LiveSessionSettings {
  return { ...DEFAULT_LIVE_SESSION_SETTINGS, enabled: true, ...ROOMY_CAPS, ...overrides };
}

export interface Harness {
  controller: LiveSessionController;
  env: LiveControllerEnv;
  deps: LiveSessionHostDeps;
  daemon: Record<string, ReturnType<typeof vi.fn>>;
  taskRepo: { create: ReturnType<typeof vi.fn> };
  adapter: FakeAdapter;
  watch: FakeWatch;
  pill: FakePill;
  executeNativeApp: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
  computer: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  view: { publishFrame: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  chat: ReturnType<typeof vi.fn>;
  budgetPath: string;
  settings: LiveSessionSettings;
  pending: Array<Record<string, unknown>>;
  /** As native_app does: waits on an approval the pill may mirror. Returns the end call. */
  raiseApproval(request: Record<string, unknown>): () => void;
  logs(kind: string): Record<string, unknown>[];
}

export function harness(
  options: {
    settings?: Partial<LiveSessionSettings>;
    provider?: keyof typeof LIVE_PROVIDERS;
    platform?: string;
    permissions?: Partial<ReturnType<LiveControllerEnv["permissions"]>>;
    frontmost?: Partial<Awaited<ReturnType<LiveControllerEnv["getFrontmost"]>>>;
    windows?: Awaited<ReturnType<LiveControllerEnv["listWindows"]>>;
    credentials?: Record<string, string>;
    chatModel?: { supportsImages: boolean } | null;
    typesafeKey?: string;
  } = {},
): Harness {
  LiveTaskRegistry.clearForTesting();
  const provider = options.provider ?? "openai";
  const settings = settingsWith({
    realtime: {
      provider,
      ...(provider === "voice-pipeline"
        ? { pipelineModel: { providerType: "test", modelKey: "m" } }
        : {}),
    },
    ...options.settings,
  });
  const pending: Array<Record<string, unknown>> = [];
  let capability: LiveSessionCapability | undefined;
  const events: Array<{ taskId: string; type: string; payload: Record<string, unknown> }> = [];
  const daemon = {
    logEvent: vi.fn((taskId: string, type: string, payload: Record<string, unknown>) => {
      events.push({ taskId, type, payload });
    }),
    getPendingInputRequests: vi.fn(async () => pending.slice()),
    respondToInputRequest: vi.fn(async (response: { requestId: string }) => {
      const index = pending.findIndex((request) => request.id === response.requestId);
      if (index >= 0) pending.splice(index, 1);
      return { status: "handled", requestId: response.requestId };
    }),
    updateTaskStatus: vi.fn(),
    completeTask: vi.fn(async () => undefined),
    failTask: vi.fn(() => true),
    startTask: vi.fn(async () => undefined),
  };
  let taskCount = 0;
  let proposals = 0;
  const taskRepo = {
    create: vi.fn(async (task: Record<string, unknown>) => ({
      ...task,
      id: `task-${++taskCount}`,
      createdAt: 1,
      updatedAt: 1,
    })),
  };
  const adapter = new FakeAdapter(provider);
  const watch = new FakeWatch();
  const pill = new FakePill();
  const executeNativeApp = vi.fn(async (input: Record<string, unknown>) =>
    input.action === "observe"
      ? viewResult()
      : { ...viewResult(SNAPSHOT_2), action: input.action, effect: "unverified" },
  );
  const cleanup = vi.fn(async () => {});
  const computer = { acquire: vi.fn(), release: vi.fn() };
  const view = { publishFrame: vi.fn(), release: vi.fn() };
  const chat = vi.fn(async () => ({ text: "", toolCalls: [] }));
  const budgetPath = join(mkdtempSync(join(tmpdir(), "live-controller-")), "budget.json");
  const chatModel =
    options.chatModel === null
      ? undefined
      : {
          providerType: "test",
          modelId: "m",
          supportsImages: options.chatModel?.supportsImages ?? true,
        };
  const env: LiveControllerEnv = {
    platform: options.platform ?? "darwin",
    ownPid: 1,
    ownBundleIds: ["com.cowork-os.app", "com.github.Electron"],
    randomId: (() => {
      let n = 0;
      return () => `id${++n}`;
    })(),
    now: () => Date.now(),
    permissions: () => ({
      microphone: "granted",
      screenRecording: true,
      accessibility: true,
      ...options.permissions,
    }),
    askMicrophone: vi.fn(async () => false),
    getFrontmost: vi.fn(async () => ({
      appName: TARGET.appName,
      bundleId: TARGET.bundleId,
      pid: TARGET.pid,
      windowId: TARGET.windowId,
      windowTitle: "My note",
      ...options.frontmost,
    })),
    listWindows: vi.fn(
      async () =>
        options.windows ?? [
          {
            windowId: TARGET.windowId,
            title: "My note",
            framePoints: { x: 100, y: 200, w: 500, h: 250 },
            isMinimized: false,
            isOnscreen: true,
          },
        ],
    ),
    startWatch: vi.fn(async () => watch as unknown as LiveWatchHandle),
    createBudget: (filePath: string) => new LiveBudget(filePath),
    createToolExecutor: vi.fn(async (input: { capability: LiveSessionCapability }) => {
      capability = input.capability;
      return { executeNativeApp, cleanup };
    }),
    computer,
    view,
    resizeJpeg: (jpeg: Buffer) => jpeg,
    taskAgentConfig: () => undefined,
    proposeTask: vi.fn(async () => ({ ok: true as const, proposalId: `prop-${++proposals}` })),
    dismissTaskProposal: vi.fn(async () => undefined),
    createAdapter: vi.fn(() => adapter),
    loadCredentials: vi.fn(async () => ({
      openai: "sk-test",
      gemini: "g-test",
      xai: "x-test",
      ...options.credentials,
    })),
    resolveSecret: vi.fn(async (value: string | undefined) =>
      value?.startsWith("op://")
        ? value === "op://vault/typesafe/key"
          ? "ts-resolved"
          : undefined
        : value,
    ),
    resolveChatModel: vi.fn(() => chatModel),
    chat,
    voice: {
      available: () => ({ stt: true, tts: true }),
      transcribe: vi.fn(async () => "hello"),
      speak: vi.fn(async () => Buffer.from([1, 2, 3])),
    },
  };
  const deps = {
    daemon,
    taskRepo,
    workspaceRepo: {},
    resolveWorkspaceId: vi.fn(async () => "ws-1"),
    loadSettings: () => settings,
    loadTypesafeApiKey: () => options.typesafeKey,
    createPill: () => pill,
    openTaskInMainWindow: vi.fn(),
    userDataDir: join(budgetPath, ".."),
    isShortcutRegistered: () => true,
  } as unknown as LiveSessionHostDeps;
  const controller = new LiveSessionController(deps, env);
  return {
    controller,
    env,
    deps,
    daemon: daemon as unknown as Harness["daemon"],
    taskRepo,
    adapter,
    watch,
    pill,
    executeNativeApp,
    cleanup,
    computer,
    view,
    chat,
    budgetPath,
    settings,
    pending,
    raiseApproval: (request) => {
      if (!capability) throw new Error("No live tool registry yet.");
      const end = capability.beginApprovalWait();
      pending.push({ ...request, requestedAt: Date.now() });
      return end;
    },
    logs: (kind: string) =>
      events
        .filter((event) => event.type === "log" && event.payload.kind === kind)
        .map((event) => event.payload),
  };
}

/** Starts a session and gives it a first frame. */
export async function started(options: Parameters<typeof harness>[0] = {}): Promise<Harness> {
  const h = harness(options);
  await h.controller.start();
  h.watch.frame();
  return h;
}

/** Everything a session holds has been given back. */
export function expectReleased(
  h: Harness,
  taskId = "task-1",
  options: { connected?: boolean } = {},
): void {
  expect(LiveTaskRegistry.has(taskId)).toBe(false);
  expect(h.computer.release).toHaveBeenCalledWith(taskId, expect.any(String));
  expect(h.watch.stop).toHaveBeenCalled();
  if (options.connected !== false) expect(h.adapter.close).toHaveBeenCalled();
  expect(h.pill.close).toHaveBeenCalled();
  expect(h.pill.stopMic).toHaveBeenCalled();
  expect(h.cleanup).toHaveBeenCalled();
  expect(h.view.release).toHaveBeenCalledWith(taskId);
  expect(h.controller.isActive()).toBe(false);
}

/** A structured-decider reply giving p_yes per question id. */
export function deciderReply(answers: Record<string, number>) {
  return async (request: { messages: Array<{ content: unknown }> }) => {
    const user = request.messages[0]?.content;
    const text = typeof user === "string" ? user : JSON.stringify(user);
    const reply: Record<string, { p_yes: number }> = {};
    for (const [id, pYes] of Object.entries(answers))
      if (text.includes(`Question id: ${id}`)) reply[id] = { p_yes: pYes };
    return { text: JSON.stringify(reply), toolCalls: [] };
  };
}

export async function until(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
