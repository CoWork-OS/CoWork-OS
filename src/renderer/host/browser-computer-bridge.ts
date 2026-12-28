import type { ComputerViewState } from "../../shared/computer-view";
import {
  WEB_COMPUTER_SCREEN_PATH,
  WEB_COMPUTER_SCREEN_PROTOCOL_PREFIX,
  WEB_API_PATH,
} from "../../shared/host-api/contracts";
import { webEndpoint } from "../../renderer-web/transport";

const POLL_MS = 2_000;

export const COMPUTER_SCREEN_OPEN_EVENT = "cowork-open-computer-screen";

/** A live screen the page may show, connected through the page's own signed-in host. */
export interface BrowserComputerScreen {
  name: string;
  viewOnly: boolean;
  password: string;
  socket: WebSocket;
}

export interface ComputerScreenRequest {
  taskId: string;
  /** Opens it anew each time: control may have changed since the last connection. */
  connect: () => Promise<BrowserComputerScreen>;
}

/** An idle computer is stamped with the time of each answer, which is no change. */
function isSameView(left: ComputerViewState, right: ComputerViewState): boolean {
  const rest = (state: ComputerViewState) =>
    JSON.stringify({ ...state, frame: undefined, updatedAt: undefined });
  return left.frame?.capturedAt === right.frame?.capturedAt && rest(left) === rest(right);
}

/**
 * The desktop app's computer methods for a browser: stills are polled while a panel shows them,
 * and opening a desktop asks the page for its live screen instead of opening a window.
 */
export function createBrowserComputerBridge(options: {
  call: <T>(method: string, args: unknown[]) => Promise<T>;
  csrfToken: string;
}) {
  const listeners = new Set<(state: ComputerViewState) => void>();
  const watched = new Map<string, { views: number; last?: ComputerViewState }>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let polling = false;

  const read = async (taskId: string): Promise<ComputerViewState> => {
    const watch = watched.get(taskId);
    const known = watch?.last?.frame;
    const { state, frameUnchanged } = await options.call<{
      state: ComputerViewState;
      frameUnchanged: boolean;
    }>("getComputerView", known ? [taskId, known.capturedAt] : [taskId]);
    const next = frameUnchanged && known ? { ...state, frame: known } : state;
    if (watch) watch.last = next;
    return next;
  };

  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      for (const [taskId, watch] of watched) {
        const before = watch.last;
        const next = await read(taskId).catch(() => null);
        if (!next || watched.get(taskId) !== watch) continue;
        if (before && isSameView(before, next)) continue;
        for (const listener of listeners) listener(next);
      }
    } finally {
      polling = false;
    }
  };

  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  const connect = async (taskId: string): Promise<BrowserComputerScreen> => {
    const { screenId, ...screen } = await options.call<{
      screenId: string;
      name: string;
      viewOnly: boolean;
      password: string;
    }>("openComputerScreen", [taskId]);
    const response = await fetch(webEndpoint("session/ws-ticket"), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "X-CoWork-CSRF": options.csrfToken },
    });
    if (!response.ok) throw new Error("Could not open the connection to this screen.");
    const { ticket } = (await response.json()) as { ticket: string };
    const url = webEndpoint(WEB_COMPUTER_SCREEN_PATH.slice(WEB_API_PATH.length));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url, [
      "cowork-web-v1",
      `cowork-ticket.${ticket}`,
      `${WEB_COMPUTER_SCREEN_PROTOCOL_PREFIX}${screenId}`,
    ]);
    return { ...screen, socket };
  };

  return {
    methods: {
      watchComputerView: async (taskId: string) => {
        const watch = watched.get(taskId) ?? { views: 0 };
        watch.views += 1;
        watched.set(taskId, watch);
        timer ??= setInterval(() => void poll(), POLL_MS);
        return read(taskId);
      },
      unwatchComputerView: async (taskId: string) => {
        const watch = watched.get(taskId);
        if (!watch) return;
        watch.views -= 1;
        if (watch.views > 0) return;
        watched.delete(taskId);
        if (watched.size === 0) stop();
      },
      onComputerViewEvent: (listener: (state: ComputerViewState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      openBotDesktop: async (taskId: string) => {
        const detail: ComputerScreenRequest = { taskId, connect: () => connect(taskId) };
        window.dispatchEvent(new CustomEvent(COMPUTER_SCREEN_OPEN_EVENT, { detail }));
        return { opened: true };
      },
    } as Record<string, (...args: never[]) => unknown>,
    dispose: () => {
      stop();
      watched.clear();
      listeners.clear();
    },
  };
}
