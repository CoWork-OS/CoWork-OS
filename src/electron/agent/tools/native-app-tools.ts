import { z } from "zod";
import { privateCaptureGuard } from "../../browser/credentials/private-capture-guard";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { LLMTool } from "../llm/types";
import type { AgentDaemon } from "../daemon";
import type { FileTools } from "./file-tools";
import {
  ComputerUseHelperRuntime,
  HelperCommandError,
  HelperTransportError,
} from "../../computer-use/helper-runtime";
import { ComputerUseSessionManager } from "../../computer-use/session-manager";
import { ComputerViewService } from "../../computer-use/computer-view-service";
import { getDefaultRuntimeToolMetadata } from "./runtime-tool-definition";
import { requireNativeDesktopSession } from "../../applications/native-desktop-session";
import {
  LiveTaskRegistry,
  type LiveSessionCapability,
} from "../../live-session/controller/live-task-registry";
import { installedAppName } from "../../computer-use/installed-app";
import { takeoverRefusedBundleIds } from "../../computer-use/always-allowed-apps";
import { LiveOverlayWindows } from "../../live-session/overlay-ids";

const positive = z.number().int().positive();
const target = { pid: positive, windowId: positive };
// Readback is mandatory after a mutation. Accept this observation hint from
// providers, but never let it disable the post-action verification snapshot.
const snapshot = { ...target, snapshotId: z.string().uuid(), screenshot: z.boolean().optional() };
const bundleIdSchema = z
  .string()
  .min(3)
  .max(256)
  .regex(/^[A-Za-z0-9.-]+$/);
const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const NativeAppInputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("launch"),
      bundleId: bundleIdSchema,
      documentPath: z
        .string()
        .max(1024)
        .refine((p) => path.isAbsolute(p) && path.resolve(p) === p && !/[\x00-\x1f]/.test(p))
        .optional(),
    })
    .strict(),
  // Read-only discovery by exact pid, or by bundleId across its running processes
  // (never launches), so a model that lost the pid can rediscover it.
  z
    .object({
      action: z.literal("windows"),
      pid: positive.optional(),
      bundleId: bundleIdSchema.optional(),
    })
    .strict()
    .refine((input) => (input.pid === undefined) !== (input.bundleId === undefined), {
      message: "windows requires exactly one of pid or bundleId",
    }),
  z
    .object({ action: z.literal("observe"), ...target, screenshot: z.boolean().optional() })
    .strict(),
  z
    .object({
      action: z.literal("set_value"),
      ...snapshot,
      token: z.string().uuid(),
      expectedValue: z.string().max(10000),
      value: z.string().max(10000),
    })
    .strict(),
  z
    .object({
      action: z.enum(["press", "increment", "decrement", "confirm"]),
      ...snapshot,
      token: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("keypress"),
      ...snapshot,
      keyCode: z.number().int().min(0).max(127),
      modifiers: z
        .array(z.enum(["command", "shift", "control", "option"]))
        .max(4)
        .optional(),
    })
    .strict(),
  z
    .object({ action: z.literal("type_text"), ...snapshot, text: z.string().min(1).max(2000) })
    .strict(),
  z
    .object({
      action: z.enum(["click", "double_click"]),
      ...snapshot,
      x: z.number().finite(),
      y: z.number().finite(),
      button: z.enum(["left", "right"]).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("scroll"),
      ...snapshot,
      x: z.number().finite(),
      y: z.number().finite(),
      scrollX: z.number().int().min(-1000).max(1000),
      scrollY: z.number().int().min(-1000).max(1000),
    })
    .strict(),
  z
    .object({ action: z.literal("drag"), ...snapshot, path: z.array(point).min(2).max(100) })
    .strict(),
]);
/** Takes the agent's reason for using the app off the input: only the approval card shows it. */
function splitPurpose(raw: unknown): { input: unknown; purpose?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { input: raw };
  const { purpose, ...input } = raw as Record<string, unknown>;
  return typeof purpose === "string" ? { input, purpose } : { input: raw };
}
/**
 * Live-session takeover: real mouse and keyboard input at global screen points. Never part of
 * the model-facing schema below; accepted only for the live session's own instance (its
 * capability) and only after the person allowed it for that session.
 */
const screenCoordinate = z.number().finite().min(-100_000).max(100_000);
const screenPoint = z.object({ x: screenCoordinate, y: screenCoordinate }).strict();
const pointerModifiers = z
  .array(z.enum(["command", "shift", "control", "option"]))
  .max(4)
  .optional();
export const NativeAppPointerSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("pointer_click"),
      x: screenCoordinate,
      y: screenCoordinate,
      button: z.enum(["left", "right"]).optional(),
      double: z.boolean().optional(),
      modifiers: pointerModifiers,
    })
    .strict(),
  z
    .object({ action: z.literal("pointer_drag"), path: z.array(screenPoint).min(2).max(400) })
    .strict(),
  z
    .object({
      action: z.literal("pointer_scroll"),
      x: screenCoordinate,
      y: screenCoordinate,
      scrollX: z.number().int().min(-1000).max(1000),
      scrollY: z.number().int().min(-1000).max(1000),
    })
    .strict(),
  z
    .object({
      action: z.literal("pointer_key"),
      keyCode: z.number().int().min(0).max(127),
      modifiers: pointerModifiers,
    })
    .strict(),
  z.object({ action: z.literal("pointer_type"), text: z.string().min(1).max(2000) }).strict(),
  z
    .object({
      action: z.literal("pointer_open_app"),
      appName: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[^/:\u0000-\u001f]+$/),
    })
    .strict(),
]);
export type NativeAppPointerInput = z.infer<typeof NativeAppPointerSchema>;

function isPointerRequest(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const action = (raw as { action?: unknown }).action;
  return typeof action === "string" && action.startsWith("pointer_");
}

// Provider tool schemas require an object at the root. Per-action strictness is
// enforced by NativeAppInputSchema; the union remains an internal validator.
const unionSchema = z.toJSONSchema(NativeAppInputSchema) as {
  oneOf?: Array<{ properties: Record<string, unknown> }>;
  anyOf?: Array<{ properties: Record<string, unknown> }>;
};
const toolProperties = Object.assign(
  {},
  ...(unionSchema.oneOf || unionSchema.anyOf || []).map((branch) => branch.properties),
  {
    action: {
      type: "string",
      enum: [
        "launch",
        "windows",
        "observe",
        "set_value",
        "press",
        "increment",
        "decrement",
        "confirm",
        "keypress",
        "type_text",
        "click",
        "double_click",
        "scroll",
        "drag",
      ],
    },
    purpose: {
      type: "string",
      description:
        "One short sentence on what you need the app for, shown to the user when they are asked to allow it. Set it on the first action for an app.",
    },
  },
);
export const NATIVE_APP_TOOL: LLMTool = {
  name: "native_app",
  description:
    "Generic local macOS BACKGROUND-ONLY app control. No shell. Launch by installed bundleId (optional authorized documentPath), windows(pid or running bundleId; never launches), observe(pid,windowId) returns exact AX element tokens plus screenshot. For one action use that fresh snapshotId and exact pid/windowId: press/increment/decrement token; confirm token commits an edited field (AXConfirm, e.g. after set_value); set_value token expectedValue/value (explicit replacement); keypress macOS virtual keyCode/modifiers; type_text into the target's existing focused window; click/double_click/scroll/drag with WINDOW-RELATIVE POINTS (not retina pixels). Prefer AX tokens. Each action consumes its snapshot; observe again afterward. Never activates, raises, unminimizes, moves the real pointer, uses clipboard or falls back to foreground. Pauses when the user is using the target app. Dispatch acknowledgement is UNVERIFIED: inspect fresh state/screenshot and prove the actual outcome. Unsupported/secure/stale targets refuse. On outcome_unknown stop; do not replay or route around it. User Stop cancels; their Escape remains available. Background compatibility varies by app/control.",
  input_schema: {
    type: "object",
    properties: toolProperties,
    required: ["action"],
    additionalProperties: false,
  } as LLMTool["input_schema"],
  runtime: {
    ...getDefaultRuntimeToolMetadata("native_app"),
    concurrencyClass: "exclusive",
    readOnly: false,
    sideEffectLevel: "high",
    alwaysExpose: true,
    deferLoad: false,
    exposure: "always",
  },
};

/** Host-owned target snapshots and persisted attempt records, behind normal tool authority. */
export class NativeAppTools {
  private readonly session = randomUUID();
  private readonly appConsents = new Map<string, string>();
  private uncertain = false;
  /** Set only by the live-session controller on its own registry (see LiveTaskRegistry). */
  private liveCapability: LiveSessionCapability | undefined;
  constructor(
    private files: FileTools,
    private daemon: AgentDaemon,
    private taskId: string,
    private runtime = ComputerUseHelperRuntime.getInstance(),
  ) {}

  /** Main process only: binds this instance to the live session that owns its task. */
  attachLiveSession(capability: LiveSessionCapability): void {
    this.liveCapability = capability;
  }

  private hasUnknownAttempt(): boolean {
    if (this.uncertain) return true;
    // Survives executor/helper restart. Never silently convert a lost reply into a retry.
    const events = this.daemon.getTaskEvents(this.taskId, { types: ["log"] }) as Array<{
      type: string;
      payload?: Record<string, unknown>;
    }>;
    const attempts = new Map<string, string>();
    for (const event of events)
      if (event.payload?.kind === "native_app_attempt" && event.payload?.attemptId)
        attempts.set(String(event.payload.attemptId), String(event.payload.status));
    return [...attempts.values()].some(
      (status) => status === "dispatching" || status === "outcome_unknown",
    );
  }
  /** Shows the window this task controls in the live view, captured in the background. */
  private showLive(result: Record<string, unknown>, pngBase64?: string): void {
    const windowId = result.windowId;
    if (typeof windowId !== "number" || !Number.isFinite(windowId)) return;
    const label = [result.appName ?? result.bundleId, result.windowTitle]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join(" — ");
    const view = ComputerViewService.getInstance();
    if (pngBase64) view.publishFrame(this.taskId, "this_computer", pngBase64, label);
    const runtime = this.runtime;
    view.setLiveWindow(this.taskId, {
      label,
      capture: async () => {
        const assertAllowed = privateCaptureGuard();
        const live = await runtime.screenshot(windowId);
        assertAllowed();
        return live.pngBase64;
      },
    });
  }

  async run(raw: unknown): Promise<Record<string, unknown>> {
    const guard = privateCaptureGuard();
    let dispatched = false;
    const assertPrivateCaptureAllowed = () => {
      try {
        guard();
      } catch (error) {
        if (dispatched)
          throw new HelperCommandError(
            "outcome_unknown: Private browser input interrupted native control; inspect without replay",
            "outcome_unknown",
          );
        throw error;
      }
    };
    if (process.platform !== "darwin")
      throw new Error("Local background native app control requires macOS");
    if (isPointerRequest(raw)) return await this.runPointer(raw, assertPrivateCaptureAllowed);
    const { input: rawInput, purpose } = splitPurpose(raw);
    const input = NativeAppInputSchema.parse(rawInput);
    await requireNativeDesktopSession();
    assertPrivateCaptureAllowed();
    const readOnly = input.action === "observe" || input.action === "windows";
    if (!readOnly && this.hasUnknownAttempt())
      throw new Error(
        "outcome_unknown: a previous native action is unresolved. Read-only observation remains available; no mutation or replay is allowed.",
      );
    // While the person has taken over, the bot's computer actions are refused, not queued.
    ComputerViewService.getInstance().assertNotHeld(this.taskId);
    await ComputerUseSessionManager.getInstance().acquireOrWait(this.taskId, this.daemon, {
      background: true,
    });
    ComputerViewService.getInstance().assertNotHeld(this.taskId);
    ComputerUseSessionManager.getInstance().checkNotAborted();
    await this.runtime.ensureReadyWithInteractivePermissions();
    assertPrivateCaptureAllowed();
    if (input.action === "launch" && input.documentPath)
      await this.files.authorizeApplicationPath(input.documentPath, "read");
    assertPrivateCaptureAllowed();
    const pid = "pid" in input && input.pid ? input.pid : 0;
    const apps = input.action === "launch" ? [] : await this.runtime.listApps();
    assertPrivateCaptureAllowed();
    const bundleId =
      input.action === "launch" || (input.action === "windows" && !pid)
        ? input.bundleId
        : apps.find((app) => app.pid === pid)?.bundleId;
    if (!bundleId) throw new Error("Selected app exited or has no stable bundle identity");
    // The app's name, when it is running, for the approval ("Always allow TextEdit").
    const runningName = apps.find((app) => app.bundleId === bundleId)?.appName;
    let appName = runningName === "Unknown App" ? undefined : runningName;
    // A live session may act in its target app while that app is in front (see
    // LiveTaskRegistry), so its consent must not promise background-only control. Only the
    // controller's own instance asks it; every other task, registry and app keeps the
    // background-only wording.
    const liveConsent = LiveTaskRegistry.isLiveTarget(this.taskId, bundleId, this.liveCapability);
    const details = {
      tool: "native_app",
      kind: "native_background_app",
      bundleId,
      backgroundOnly: !liveConsent,
      ...(liveConsent ? { liveSession: true } : {}),
      taskConsentScope: liveConsent
        ? `observation, clicking and typing in ${bundleId}, also while it is in front but only when your keyboard and mouse have been still; it pauses when you use the app; no clipboard access`
        : `background observation, clicking and typing in ${bundleId}; no foreground or clipboard access`,
      taskConsentLabel: "Allow for this task",
    };
    const authority =
      typeof this.daemon.getTaskConsentAuthority === "function"
        ? await this.daemon.getTaskConsentAuthority(this.taskId, details, "computer_use")
        : null;
    assertPrivateCaptureAllowed();
    if (!authority || this.appConsents.get(bundleId) !== authority) {
      this.appConsents.delete(bundleId);
      // An app that is not running yet is only known by its bundle ID.
      appName ??= await installedAppName(bundleId);
      assertPrivateCaptureAllowed();
      const label = appName ? `${appName} (${bundleId})` : bundleId;
      // The live session's pill mirrors only approvals its own calls are waiting on.
      const endLiveWait = liveConsent ? this.liveCapability?.beginApprovalWait() : undefined;
      let approved: boolean;
      try {
        approved = await this.daemon.requestApproval(
          this.taskId,
          "computer_use",
          liveConsent
            ? `Control ${label} during this live session. CoWork OS may act in this app while it is in front, only when your keyboard and mouse have been still, and pauses when you use it.`
            : `Control ${label} in the background for this task.`,
          // The name is left out of `details`: it can differ between calls (it is unknown until
          // the app runs), and a consent bound to it would ask again for the same app.
          { ...details, ...(appName ? { targetApp: appName } : {}) },
          {
            askInFullAccess: true,
            appAccess: {
              name: appName ?? bundleId,
              bundleId,
              level: liveConsent ? "live" : "background",
              ...(purpose ? { purpose } : {}),
            },
          },
        );
      } finally {
        endLiveWait?.();
      }
      assertPrivateCaptureAllowed();
      if (!approved) throw new Error("Local background app control was denied");
      const current =
        typeof this.daemon.getTaskConsentAuthority === "function"
          ? await this.daemon.getTaskConsentAuthority(this.taskId, details, "computer_use")
          : null;
      assertPrivateCaptureAllowed();
      if (authority && current !== authority)
        throw new Error("App control authority changed during consent");
      if (current) this.appConsents.set(bundleId, current);
    }
    ComputerUseSessionManager.getInstance().checkNotAborted();
    assertPrivateCaptureAllowed();
    if (input.action === "windows") {
      if (pid) {
        const windows = await this.runtime.listWindows(pid);
        assertPrivateCaptureAllowed();
        return { pid, windows, background: true };
      }
      const pids = apps.filter((app) => app.bundleId === bundleId).map((app) => app.pid);
      if (!pids.length)
        return {
          bundleId,
          running: false,
          processes: [],
          background: true,
          note: "Not running; launch it first.",
        };
      const processes = [];
      for (const each of pids) {
        const windows = await this.runtime.listWindows(each);
        assertPrivateCaptureAllowed();
        processes.push({ pid: each, windows });
      }
      return { bundleId, running: true, processes, background: true };
    }
    const attemptId = randomUUID();
    const record = (status: string, extra: Record<string, unknown> = {}) =>
      this.daemon.logEvent(this.taskId, "log", {
        kind: "native_app_attempt",
        attemptId,
        status,
        action: input.action,
        pid: pid || undefined,
        windowId: "windowId" in input ? input.windowId : undefined,
        ...extra,
      });
    if (!readOnly) {
      record("dispatching");
      await this.daemon.timelineRowsCommitted(this.taskId);
    }
    try {
      assertPrivateCaptureAllowed();
      dispatched = !readOnly;
      // Live sessions only: an action on the one window the session watches may dispatch
      // while that app is in front, after the person's input has been idle this long
      // (LiveTaskRegistry). It is a typed option, never part of the tool input, and only the
      // controller's own instance gets it: any other task, registry, pid or window gets none,
      // so regular tasks keep refusing with user_conflict whenever their target app is in front.
      const liveIdleMs = readOnly
        ? undefined
        : LiveTaskRegistry.liveIdleMsFor(
            this.taskId,
            "pid" in input ? input.pid : undefined,
            "windowId" in input ? input.windowId : undefined,
            this.liveCapability,
          );
      const request = { ...input, session: this.session, attemptId };
      let result =
        liveIdleMs === undefined
          ? await this.runtime.background(request)
          : await this.runtime.background(request, { liveIdleMs });
      assertPrivateCaptureAllowed();
      if (!readOnly && input.action !== "launch") {
        try {
          assertPrivateCaptureAllowed();
          // The live session's controller reads the element tree and streams frames of the
          // window itself, so its readback skips the screenshot (and the PNG it would carry).
          // Only the controller's own instance on its own window gets liveIdleMs.
          const fresh = await this.runtime.background({
            action: "observe",
            pid: input.pid,
            windowId: input.windowId,
            session: this.session,
            screenshot: liveIdleMs === undefined,
          });
          assertPrivateCaptureAllowed();
          result = {
            ...fresh,
            action: input.action,
            dispatch: result.dispatch,
            effect: "unverified",
            preservation: result.preservation,
            // How the helper delivered the action, and what a set field reads back.
            ...(result.route !== undefined ? { route: result.route } : {}),
            ...(result.valueReadbackMatches !== undefined
              ? { valueReadbackMatches: result.valueReadbackMatches, valueNow: result.valueNow }
              : {}),
          };
        } catch {
          throw new HelperCommandError(
            "Action dispatched, but fresh readback failed; inspect without replay",
            "outcome_unknown",
          );
        }
      }
      if (!readOnly) {
        record("acknowledged", { effect: "unverified", preservation: result.preservation });
        await this.daemon.timelineRowsCommitted(this.taskId);
      }
      assertPrivateCaptureAllowed();
      const capture = result.capture as
        | { pngBase64?: string; width?: number; height?: number; scaleFactor?: number }
        | undefined;
      this.showLive(result, capture?.pngBase64);
      if (capture?.pngBase64) {
        delete result.capture;
        return {
          ...result,
          captureId: result.snapshotId,
          imageBase64: capture.pngBase64,
          mediaType: "image/png",
          width: capture.width,
          height: capture.height,
          scaleFactor: capture.scaleFactor,
          target: {
            pid: result.pid,
            bundleId: result.bundleId,
            windowId: result.windowId,
            windowTitle: result.windowTitle,
            appName: result.bundleId,
          },
          note: "Background-only AX snapshot. Tokens are scoped to this exact window; one action per snapshot. Dispatch is not semantic verification.",
        };
      }
      return result;
    } catch (error) {
      if (!readOnly) {
        const unknown =
          dispatched &&
          (error instanceof HelperTransportError ||
            !(error instanceof HelperCommandError) ||
            error.code === "outcome_unknown");
        this.uncertain = unknown;
        record(unknown ? "outcome_unknown" : "not_dispatched", {
          code: error instanceof HelperCommandError ? error.code : "transport_or_host_failure",
        });
        await this.daemon.timelineRowsCommitted(this.taskId);
      }
      throw error;
    }
  }

  /**
   * Live-session takeover: real pointer and keyboard input, for the live session's own
   * instance only. The first action asks the person (never auto-approved, never always
   * allowed); their Allow lasts for this session. The helper stops before the next event the
   * moment the person touches the mouse or keyboard, and refuses apps that hold passwords,
   * change system settings or run commands.
   */
  private async runPointer(
    raw: unknown,
    assertPrivateCaptureAllowed: () => void,
  ): Promise<Record<string, unknown>> {
    if (!LiveTaskRegistry.isLiveSession(this.taskId, this.liveCapability))
      throw new HelperCommandError(
        "Pointer control is only for live sessions",
        "takeover_not_granted",
      );
    const input = NativeAppPointerSchema.parse(raw);
    await requireNativeDesktopSession();
    assertPrivateCaptureAllowed();
    if (this.hasUnknownAttempt())
      throw new Error(
        "outcome_unknown: a previous native action is unresolved. Read-only observation remains available; no mutation or replay is allowed.",
      );
    ComputerViewService.getInstance().assertNotHeld(this.taskId);
    await ComputerUseSessionManager.getInstance().acquireOrWait(this.taskId, this.daemon, {
      background: true,
    });
    ComputerViewService.getInstance().assertNotHeld(this.taskId);
    ComputerUseSessionManager.getInstance().checkNotAborted();
    await this.runtime.ensureReadyWithInteractivePermissions();
    assertPrivateCaptureAllowed();
    if (!LiveTaskRegistry.takeoverFor(this.taskId, this.liveCapability)) {
      const endLiveWait = this.liveCapability?.beginApprovalWait();
      let approved: boolean;
      try {
        approved = await this.daemon.requestApproval(
          this.taskId,
          "computer_use",
          "Let CoWork OS use your mouse and keyboard for this live session? It moves your pointer, stops the moment you touch the mouse or keyboard, and carries on once you are still. It never works in password managers, System Settings or apps that run commands.",
          {
            tool: "native_app",
            kind: "live_takeover",
            liveSession: true,
            backgroundOnly: false,
          },
          // Every session asks afresh: no standing or remembered approval answers it.
          { allowAutoApprove: false, requireExplicitApproval: true, noStandingApproval: true },
        );
      } finally {
        endLiveWait?.();
      }
      assertPrivateCaptureAllowed();
      if (!approved)
        throw new HelperCommandError(
          "The person did not let CoWork OS use their mouse and keyboard",
          "takeover_declined",
        );
      LiveTaskRegistry.grantTakeover(this.taskId, this.liveCapability);
    }
    const takeover = LiveTaskRegistry.takeoverFor(this.taskId, this.liveCapability);
    if (!takeover)
      throw new HelperCommandError("The live session has ended", "takeover_not_granted");
    ComputerUseSessionManager.getInstance().checkNotAborted();
    assertPrivateCaptureAllowed();
    const attemptId = randomUUID();
    // Typed text is never recorded: the action and the text's length only.
    const record = (status: string, extra: Record<string, unknown> = {}) =>
      this.daemon.logEvent(this.taskId, "log", {
        kind: "native_app_attempt",
        attemptId,
        status,
        action: input.action,
        route: "pointer",
        ...("x" in input ? { x: Math.round(input.x), y: Math.round(input.y) } : {}),
        ...(input.action === "pointer_type" ? { textLength: input.text.length } : {}),
        ...(input.action === "pointer_open_app" ? { appName: input.appName } : {}),
        ...extra,
      });
    record("dispatching");
    await this.daemon.timelineRowsCommitted(this.taskId);
    let dispatched = false;
    try {
      dispatched = true;
      const result = await this.runtime.background(
        { ...input, session: this.session, attemptId },
        {
          liveIdleMs: takeover.liveIdleMs,
          takeover: {
            grantId: takeover.grantId,
            inputTag: takeover.inputTag,
            targetPid: takeover.pid,
            refusedBundleIds: takeoverRefusedBundleIds(),
            passThroughWindowIds: LiveOverlayWindows.ids(),
          },
        },
      );
      assertPrivateCaptureAllowed();
      if (input.action === "pointer_open_app") {
        // The session moves to the app now in front: its window becomes the one the session
        // watches and acts in. The registry refuses apps CoWork never works in.
        const moved = LiveTaskRegistry.retarget(this.taskId, this.liveCapability, {
          bundleId: result.bundleId,
          pid: result.pid,
          windowId: result.windowId,
        });
        record("acknowledged", { opened: result.bundleId, moved });
        await this.daemon.timelineRowsCommitted(this.taskId);
        return { ...result, moved };
      }
      record("acknowledged", { effect: "unverified", frontmost: result.frontmostBundleId });
      await this.daemon.timelineRowsCommitted(this.taskId);
      return { ...result, effect: "unverified" };
    } catch (error) {
      const code = error instanceof HelperCommandError ? error.code : undefined;
      // The person taking over part way is their own doing, not an unknown outcome: the
      // controller looks again before anything else. Lost replies stay unknown.
      const unknown =
        dispatched &&
        (error instanceof HelperTransportError ||
          !(error instanceof HelperCommandError) ||
          code === "outcome_unknown");
      this.uncertain = this.uncertain || unknown;
      record(
        unknown ? "outcome_unknown" : code === "interrupted" ? "interrupted" : "not_dispatched",
        { code: code ?? "transport_or_host_failure" },
      );
      await this.daemon.timelineRowsCommitted(this.taskId);
      throw error;
    }
  }
}
