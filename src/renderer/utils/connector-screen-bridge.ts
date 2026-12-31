import {
  CONNECTOR_SCREEN_LIMITS,
  CONNECTOR_SCREEN_PROTOCOL_VERSION,
  type ConnectorScreenTool,
  type ConnectorScreenToolResult,
  type ConnectorScreenView,
} from "../../shared/connector-screens";

type FrameWindow = Pick<Window, "postMessage">;
type RequestId = string | number;
type Params = Record<string, unknown>;

const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;
/** The app or the person said no. */
const REFUSED = -32000;

const MAX_MESSAGES_PER_SECOND = 60;

export const CONNECTOR_SCREEN_HEIGHT = { min: 48, initial: 320, max: 720 } as const;

export interface ConnectorScreenHandlers {
  /** The page has its data and is ready to be seen. */
  onReady: () => void;
  onResize: (height: number) => void;
  /** Theme, size and language, as the standard's `hostContext`. */
  hostContext: () => Params;
  /** Rejects with the reason when the call is refused. */
  callTool: (name: string, args: Params) => Promise<ConnectorScreenToolResult>;
  listTools: () => Promise<ConnectorScreenTool[]>;
  saveViewState: (state: string | null) => Promise<boolean>;
  saveModelContext: (report: {
    content?: unknown[];
    structuredContent?: unknown;
  }) => Promise<boolean>;
  /** Resolves false when the person declined or the text can't be sent. */
  sendMessage: (text: string) => Promise<boolean>;
  openLink: (url: string) => Promise<boolean>;
}

class ScreenError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function asRecord(value: unknown): Params {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Params) : {};
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
}

/**
 * The app's side of the MCP Apps messages for one frame (JSON-RPC over postMessage). A message
 * counts only when it comes from that frame's own window; the frame has no origin, so there is
 * none to compare. What the page asks for is checked again in the main process.
 */
export class ConnectorScreenBridge {
  private windowStart = 0;
  private windowCount = 0;
  private hostRequestId = 0;
  private ready = false;
  private closing = false;
  private readonly waiting = new Map<RequestId, () => void>();

  constructor(
    private readonly getFrameWindow: () => FrameWindow | null | undefined,
    private readonly view: ConnectorScreenView,
    private readonly handlers: ConnectorScreenHandlers,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Returns true when the message came from this frame and was understood. */
  handle(event: { source: unknown; data: unknown }): boolean {
    const frame = this.getFrameWindow();
    if (!frame || event.source !== frame) return false;
    const message = asRecord(event.data);
    if (message.jsonrpc !== "2.0") return false;
    const id =
      typeof message.id === "string" || typeof message.id === "number" ? message.id : undefined;
    if (typeof message.method !== "string") {
      if (id === undefined) return false;
      this.waiting.get(id)?.();
      return this.waiting.delete(id);
    }
    const params = asRecord(message.params);
    if (!this.withinRateLimit()) {
      if (id !== undefined) this.fail(id, REFUSED, "Too many messages. Slow down.");
      return false;
    }
    if (id === undefined) return this.notified(message.method, params);
    void this.answer(message.method, params).then(
      (result) => this.post({ jsonrpc: "2.0", id, result }),
      (error: unknown) =>
        this.fail(
          id,
          error instanceof ScreenError ? error.code : REFUSED,
          error instanceof Error ? error.message : "The request failed.",
        ),
    );
    return true;
  }

  contextChanged(change: Params): void {
    if (this.ready) this.notify("ui/notifications/host-context-changed", change);
  }

  /**
   * Puts the page away once. A page told to close has stopped, so `done` follows even when the
   * screen is wanted again meanwhile: it is loaded anew.
   */
  close(ms: number, done: () => void): void {
    if (this.closing) return;
    this.closing = true;
    void this.teardown(ms).then(done);
  }

  /** Lets the page save before it goes; resolves when it answered or `ms` passed. */
  teardown(ms: number): Promise<void> {
    if (!this.ready) return Promise.resolve();
    this.ready = false;
    const id = `cowork-${(this.hostRequestId += 1)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve();
      }, ms);
      this.waiting.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      this.post({
        jsonrpc: "2.0",
        id,
        method: "ui/resource-teardown",
        params: { reason: "The screen is being put away." },
      });
    });
  }

  private notified(method: string, params: Params): boolean {
    switch (method) {
      case "ui/notifications/initialized":
        if (this.ready) return true;
        this.ready = true;
        this.notify("ui/notifications/tool-input", { arguments: this.view.input });
        this.notify("ui/notifications/tool-result", { ...this.view.result });
        this.handlers.onReady();
        return true;
      case "ui/notifications/size-changed": {
        const height = Number(params.height);
        if (!Number.isFinite(height) || height <= 0) return false;
        this.handlers.onResize(
          Math.min(
            CONNECTOR_SCREEN_HEIGHT.max,
            Math.max(CONNECTOR_SCREEN_HEIGHT.min, Math.ceil(height)),
          ),
        );
        return true;
      }
      default:
        return false;
    }
  }

  private async answer(method: string, params: Params): Promise<unknown> {
    switch (method) {
      case "ping":
        return {};
      case "ui/initialize":
        this.ready = false;
        return this.initialize();
      case "tools/call": {
        if (typeof params.name !== "string" || !params.name)
          throw new ScreenError(INVALID_PARAMS, "The call names no tool.");
        const args = asRecord(params.arguments);
        if (jsonBytes(args) > CONNECTOR_SCREEN_LIMITS.toolArgumentBytes)
          throw new ScreenError(INVALID_PARAMS, "The arguments are too large.");
        return this.handlers.callTool(params.name, args);
      }
      case "tools/list":
        return { tools: await this.handlers.listTools() };
      case "ui/set-view-state": {
        if (!this.view.own)
          throw new ScreenError(INVALID_PARAMS, "This copy of the screen is read-only.");
        const { state } = params;
        if (state !== null && (typeof state !== "object" || Array.isArray(state)))
          throw new ScreenError(INVALID_PARAMS, "The state must be an object or null.");
        const text = state === null ? null : JSON.stringify(state);
        if (text && jsonBytes(state) > CONNECTOR_SCREEN_LIMITS.viewStateBytes)
          throw new ScreenError(INVALID_PARAMS, "The state is too large.");
        return this.accepted(this.handlers.saveViewState(text), "The state was not saved.");
      }
      case "ui/update-model-context":
        return this.accepted(
          this.handlers.saveModelContext({
            ...(Array.isArray(params.content) ? { content: params.content } : {}),
            ...(params.structuredContent !== undefined
              ? { structuredContent: params.structuredContent }
              : {}),
          }),
          "The context was not saved.",
        );
      case "ui/message": {
        const blocks = Array.isArray(params.content) ? params.content : [params.content];
        const text = blocks
          .map((block) => asRecord(block))
          .flatMap((block) =>
            block.type === "text" && typeof block.text === "string" ? [block.text] : [],
          )
          .join("\n\n");
        if (!text.trim()) throw new ScreenError(INVALID_PARAMS, "Only text can be sent.");
        return this.accepted(this.handlers.sendMessage(text), "The message was not sent.");
      }
      case "ui/open-link":
        if (typeof params.url !== "string")
          throw new ScreenError(INVALID_PARAMS, "The link has no address.");
        return this.accepted(this.handlers.openLink(params.url), "The link was not opened.");
      case "ui/request-display-mode":
        return { mode: "inline" };
      default:
        throw new ScreenError(METHOD_NOT_FOUND, `${method} is not supported.`);
    }
  }

  private initialize(): Params {
    return {
      protocolVersion: CONNECTOR_SCREEN_PROTOCOL_VERSION,
      hostInfo: { name: "CoWork OS", version: "1.0.0" },
      hostCapabilities: {
        openLinks: {},
        serverTools: {},
        logging: {},
        message: { text: {} },
        updateModelContext: { text: {}, structuredContent: {} },
        viewState: {
          maxBytes: CONNECTOR_SCREEN_LIMITS.viewStateBytes,
          ...(this.view.own ? {} : { readOnly: true }),
        },
      },
      hostContext: {
        ...this.handlers.hostContext(),
        toolInfo: { tool: this.view.tool },
        displayMode: "inline",
        availableDisplayModes: ["inline"],
        platform: "desktop",
        userAgent: "CoWork OS",
        viewState: this.view.viewState ?? null,
      },
    };
  }

  private async accepted(done: Promise<boolean>, refusal: string): Promise<Params> {
    if (!(await done)) throw new ScreenError(REFUSED, refusal);
    return {};
  }

  private notify(method: string, params: Params): void {
    this.post({ jsonrpc: "2.0", method, params });
  }

  private fail(id: RequestId, code: number, message: string): void {
    this.post({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private post(message: Params): void {
    // A frame without an origin can't be named as the target. It gets only its own data.
    this.getFrameWindow()?.postMessage(message, "*");
  }

  private withinRateLimit(): boolean {
    const now = this.now();
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    this.windowCount += 1;
    return this.windowCount <= MAX_MESSAGES_PER_SECOND;
  }
}
