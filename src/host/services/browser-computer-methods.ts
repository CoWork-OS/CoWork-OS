import { randomBytes } from "node:crypto";
import type { ComputerViewState } from "../../shared/computer-view";
import type { Task, Workspace } from "../../shared/types";
import {
  computerScreens,
  type ComputerScreens,
} from "../../electron/computer-use/computer-screens";
import { ComputerViewService } from "../../electron/computer-use/computer-view-service";
import type { HostComputers } from "../../electron/computer-use/host-computers";
import {
  WebApplicationError,
  type ComputerScreenConnection,
  type WebRequestContext,
} from "../web/WebApplication";
import type { BrowserDesktopDefinition, BrowserDesktopDefinitions } from "./browser-desktop-rpc";

/** A page that stops asking stops the captures made for it. */
const WATCH_LEASE_MS = 15_000;
/** How long a page has to connect to a screen it opened. */
const SCREEN_TTL_MS = 30_000;
const MAX_PENDING_SCREENS = 64;
const MAX_WATCHES = 256;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

interface PendingScreen {
  audience: string;
  sessionId: string;
  taskId: string;
  desktopKey: string;
  viewOnly: boolean;
  url: string;
  expiresAt: number;
}

export interface BrowserComputersOptions {
  computers: HostComputers;
  getTask: (taskId: string) => Promise<Task | null>;
  getWorkspace: (workspaceId: string) => Promise<Workspace | null>;
  view?: () => ComputerViewService;
  screens?: ComputerScreens;
  now?: () => number;
}

/**
 * Bots' and tasks' computers in the browser app, under the desktop app's method names. Stills are
 * polled. The live screen is a separate socket on this listener: `openComputerScreen` gives the
 * signed-in page a one-use name for it, and `takeScreen` exchanges that for the connection, so
 * the desktop's own port and address are never given out.
 */
export class BrowserComputers {
  private readonly watches = new Map<
    string,
    { taskId: string; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly pending = new Map<string, PendingScreen>();
  private readonly screens: ComputerScreens;
  private readonly now: () => number;

  constructor(private readonly options: BrowserComputersOptions) {
    this.screens = options.screens ?? computerScreens;
    this.now = options.now ?? Date.now;
  }

  private get view(): ComputerViewService {
    return this.options.view?.() ?? ComputerViewService.getInstance();
  }

  definitions(): BrowserDesktopDefinitions {
    const { computers } = this.options;
    const method = (
      access: "read" | "write",
      handler: (
        taskId: string,
        args: unknown[],
        context: WebRequestContext,
      ) => unknown | Promise<unknown>,
      extra: Partial<BrowserDesktopDefinition> = {},
    ): BrowserDesktopDefinition => ({
      capability: "computers.control",
      minArgs: 1,
      maxArgs: 1,
      ...extra,
      validate: (args) => {
        if (typeof args[0] !== "string" || !ID_RE.test(args[0])) {
          throw new WebApplicationError("INVALID_REQUEST", "Invalid task.");
        }
        return extra.validate ? extra.validate(args) : args;
      },
      handler: async (args, context) => {
        const taskId = args[0] as string;
        await this.authorize(taskId, access);
        try {
          return await handler(taskId, args, context);
        } catch (error) {
          if (error instanceof WebApplicationError) throw error;
          // These say what to do, such as installing Docker or taking over first.
          throw new WebApplicationError(
            "CONFLICT",
            (error instanceof Error ? error.message : "The computer is unavailable.").slice(0, 400),
            409,
          );
        }
      },
    });
    const change = { mutation: true };
    return {
      getTaskComputerCapacity: {
        capability: "computers.control",
        maxArgs: 0,
        handler: () => computers.capacity(),
      },
      getComputerView: method(
        "read",
        (taskId, [, knownFrame], context) => this.poll(context, taskId, knownFrame as number),
        {
          maxArgs: 2,
          validate: (args) => {
            if (args[1] !== undefined && !Number.isSafeInteger(args[1])) {
              throw new WebApplicationError("INVALID_REQUEST", "Invalid frame.");
            }
            return args;
          },
        },
      ),
      takeOverComputer: method("write", (taskId) => computers.takeOver(taskId), change),
      // Always allowed to someone who can see the task: it only gives control back.
      handBackComputer: method("read", (taskId) => computers.handBack(taskId), change),
      openComputerScreen: method("read", (taskId, _args, context) => this.open(context, taskId)),
      stopBotDesktop: method(
        "write",
        async (taskId) => {
          await computers.stop(taskId);
          return { stopped: true };
        },
        change,
      ),
      computerEnvironmentAction: method(
        "write",
        (taskId, [, action]) => computers.environmentAction(taskId, action),
        { ...change, minArgs: 2, maxArgs: 2 },
      ),
      listBotDesktopFiles: method("read", (taskId) => computers.listFiles(taskId)),
      startTeachingTask: method(
        "write",
        async (taskId) => {
          await computers.startRecording(taskId);
          return { recording: true };
        },
        change,
      ),
      finishTeachingTask: method(
        "write",
        (taskId, [, name]) => computers.finishRecording(taskId, name),
        { ...change, minArgs: 2, maxArgs: 2 },
      ),
      listTaughtTasks: method("read", (taskId) => computers.listTaughtTasks(taskId)),
      deleteTaughtTask: method(
        "write",
        async (taskId, [, taughtTaskId]) => ({
          deleted: await computers.deleteTaughtTask(taskId, taughtTaskId as string),
        }),
        {
          ...change,
          minArgs: 2,
          maxArgs: 2,
          validate: (args) => {
            if (typeof args[1] !== "string" || !ID_RE.test(args[1])) {
              throw new WebApplicationError("INVALID_REQUEST", "Invalid taught task.");
            }
            return args;
          },
        },
      ),
    };
  }

  /** Exchanges a screen's one-use name for its connection. Null when it may not be opened. */
  takeScreen(context: WebRequestContext, id: string): ComputerScreenConnection | null {
    const screen = this.pending.get(id);
    if (
      !screen ||
      screen.sessionId !== context.sessionId ||
      screen.audience !== context.audience ||
      screen.expiresAt <= this.now()
    ) {
      return null;
    }
    this.pending.delete(id);
    if (!screen.viewOnly && !this.view.ownsControl(screen.taskId)) return null;
    return {
      url: screen.url,
      onOpen: (close) =>
        this.screens.add({
          taskId: screen.taskId,
          desktopKey: screen.desktopKey,
          interactive: !screen.viewOnly,
          close,
        }),
    };
  }

  revokeSession(sessionId: string): void {
    for (const [key, watch] of this.watches) {
      if (key.startsWith(`${sessionId}:`)) this.endWatch(key, watch.taskId);
    }
    for (const [id, screen] of this.pending) {
      if (screen.sessionId === sessionId) this.pending.delete(id);
    }
  }

  dispose(): void {
    for (const [key, watch] of this.watches) this.endWatch(key, watch.taskId);
    this.pending.clear();
  }

  private async authorize(taskId: string, access: "read" | "write"): Promise<void> {
    const task = await this.options.getTask(taskId);
    const workspace = task ? await this.options.getWorkspace(task.workspaceId) : null;
    if (!workspace?.permissions.read || (access === "write" && !workspace.permissions.write)) {
      throw new WebApplicationError("FORBIDDEN", "This task's computer is unavailable.", 403);
    }
  }

  /** The current state, with its picture only when the page does not have it yet. */
  private poll(
    context: WebRequestContext,
    taskId: string,
    knownFrame: number | undefined,
  ): { state: ComputerViewState; frameUnchanged: boolean } {
    this.options.computers.syncEnvironment(taskId);
    this.renewWatch(`${context.sessionId}:${taskId}`, taskId);
    const { frame, ...state } = this.view.getState(taskId);
    if (frame && frame.capturedAt === knownFrame) return { state, frameUnchanged: true };
    return { state: frame ? { ...state, frame } : state, frameUnchanged: false };
  }

  private renewWatch(key: string, taskId: string): void {
    const current = this.watches.get(key);
    if (current) clearTimeout(current.timer);
    else {
      if (this.watches.size >= MAX_WATCHES) return;
      this.view.watch(taskId);
    }
    const timer = setTimeout(() => this.endWatch(key, taskId), WATCH_LEASE_MS);
    timer.unref?.();
    this.watches.set(key, { taskId, timer });
  }

  private endWatch(key: string, taskId: string): void {
    const watch = this.watches.get(key);
    if (!watch) return;
    clearTimeout(watch.timer);
    this.watches.delete(key);
    this.view.unwatch(taskId);
  }

  private async open(context: WebRequestContext, taskId: string) {
    const screen = await this.options.computers.openScreen(taskId, { inPage: true });
    const viewer = new URL(screen.url);
    const now = this.now();
    for (const [id, entry] of this.pending) if (entry.expiresAt <= now) this.pending.delete(id);
    if (this.pending.size >= MAX_PENDING_SCREENS) {
      throw new WebApplicationError("RATE_LIMITED", "Too many screens are opening.", 429, true);
    }
    const id = randomBytes(24).toString("base64url");
    this.pending.set(id, {
      audience: context.audience,
      sessionId: context.sessionId,
      taskId,
      desktopKey: screen.desktopKey,
      viewOnly: screen.viewOnly,
      url: `ws://${viewer.host}/${viewer.searchParams.get("path") ?? "websockify"}`,
      expiresAt: now + SCREEN_TTL_MS,
    });
    return {
      screenId: id,
      name: screen.name,
      viewOnly: screen.viewOnly,
      // The desktop checks this itself: the view-only one cannot type or click.
      password: viewer.searchParams.get("password") ?? "",
    };
  }
}
