/**
 * How the computer-use tools act on the person's own Linux desktop.
 *
 * Every app is asked about before its first picture or action in a task. An action is then tried
 * in the background, which leaves the person's keyboard and mouse alone. Only when the app
 * refuses that, and the person's setting allows it, does it use them, after the same second
 * question as on the other systems.
 */

import type { AppAccessLevel, SensitiveAppCategory } from "../../../shared/approval-app-card";
import type { NativeComputerUseMode } from "../../../shared/computer-use-contract";
import type { LinuxAppIdentity } from "../../computer-use/linux/app-identity";
import { blockedLinuxCombo, parseLinuxKeys } from "../../computer-use/linux/key-combos";
import {
  LinuxBackgroundRefusedError,
  type LinuxActionEffect,
  type LinuxDelivery,
  type LinuxDesktopProvider,
  type LinuxWindow,
} from "../../computer-use/linux/provider";
import { ComputerUseSessionManager } from "../../computer-use/session-manager";
import { createLogger } from "../../utils/logger";
import type { AgentDaemon } from "../daemon";

const log = createLogger("LinuxComputerUse");

/** Time for an app to draw the result before its picture is taken. */
const REDRAW_MS = 150;

export interface LinuxActionTarget extends LinuxWindow {
  appName: string;
  bundleId?: string;
  windowTitle: string;
  isMinimized: boolean;
}

interface Capture {
  id: string;
  hash: string;
  width: number;
  height: number;
}

/** What the tools class does for every system: the session, the chosen window and its picture. */
export interface LinuxActionHost<
  Target extends LinuxActionTarget,
  Result extends { note?: string },
> {
  taskId: string;
  daemon: AgentDaemon;
  mode(): NativeComputerUseMode;
  ensureReady(): Promise<() => void>;
  refreshTarget(): Promise<Target>;
  requireCapture(captureId?: string): Capture;
  currentCapture(): Capture | null;
  capture(assertAllowed: () => void, toolName: string): Promise<Result>;
  /** Asks before using the person's keyboard and mouse in this window; throws on a no. */
  allowVisible(
    toolName: string,
    target: Target,
    reason: string,
    sensitive?: SensitiveAppCategory,
  ): Promise<void>;
}

/** Answers to the app question, per task. */
const consents = new Map<string, Map<string, string>>();

/** After the person stops a session, its next action asks again. */
export function forgetLinuxConsents(taskId?: string): void {
  if (taskId === undefined) consents.clear();
  else consents.delete(taskId);
}

interface Admitted<Target> {
  target: Target;
  app: LinuxAppIdentity;
}

export class LinuxComputerUseActions<
  Target extends LinuxActionTarget,
  Result extends { note?: string },
> {
  constructor(
    private readonly host: LinuxActionHost<Target, Result>,
    private readonly provider: LinuxDesktopProvider,
  ) {}

  /** Before a picture of a window: the person's yes to the app, and a window that shows. */
  async admitPicture(toolName: string, target: Target, assertAllowed: () => void): Promise<Target> {
    const { target: admitted, app } = await this.admit(toolName, target, assertAllowed);
    if (!admitted.isMinimized) return admitted;
    if (!this.canUseKeyboardAndMouse()) {
      throw new Error(
        `The ${app.name} window is minimized, so there is no picture of it. Ask the person to open it.`,
      );
    }
    await this.allowKeyboardAndMouse(toolName, admitted, "minimized_window", app);
    this.assertStillActive();
    assertAllowed();
    await this.provider.bringToFront(admitted);
    await sleep(REDRAW_MS);
    return await this.host.refreshTarget();
  }

  async click(
    toolName: "click" | "double_click",
    point: { x: number; y: number },
    button: "left" | "right" | "wheel" | "back" | "forward",
    captureId?: string,
  ): Promise<Result> {
    if (button === "back" || button === "forward") {
      throw new Error(`The ${button} mouse button isn't available on Linux.`);
    }
    return await this.act(toolName, captureId, (target, capture, delivery) =>
      this.provider.click(
        target,
        point,
        {
          button: button === "wheel" ? "middle" : button,
          count: toolName === "double_click" ? 2 : 1,
          size: capture,
        },
        delivery,
      ),
    );
  }

  async move(point: { x: number; y: number }, captureId?: string): Promise<Result> {
    return await this.act("move_mouse", captureId, (target, capture, delivery) =>
      this.provider.move(target, point, capture, delivery),
    );
  }

  async drag(path: Array<{ x: number; y: number }>, captureId?: string): Promise<Result> {
    return await this.act("drag", captureId, (target, capture, delivery) =>
      this.provider.drag(target, path, capture, delivery),
    );
  }

  async scroll(
    at: { x: number; y: number; scrollX: number; scrollY: number },
    captureId?: string,
  ): Promise<Result> {
    return await this.act("scroll", captureId, (target, capture, delivery) =>
      this.provider.scroll(target, at, capture, delivery),
    );
  }

  async type(text: string): Promise<Result> {
    return await this.act("type_text", undefined, (target, _capture, delivery) =>
      this.provider.type(target, text, delivery),
    );
  }

  async press(keys: string[]): Promise<Result> {
    const combo = parseLinuxKeys(keys);
    const blocked = blockedLinuxCombo(combo);
    if (blocked) throw new Error(blocked);
    const press = (target: Target, _capture: Capture, delivery: LinuxDelivery) =>
      this.provider.press(target, combo, delivery);
    return await this.act("keypress", undefined, (target, capture, delivery) =>
      combo.key === "escape" && delivery === "foreground"
        ? ComputerUseSessionManager.getInstance().whileSendingEscape(() =>
            press(target, capture, delivery),
          )
        : press(target, capture, delivery),
    );
  }

  private async act(
    toolName: string,
    captureId: string | undefined,
    run: (target: Target, capture: Capture, delivery: LinuxDelivery) => Promise<LinuxActionEffect>,
  ): Promise<Result> {
    const { host } = this;
    const assertAllowed = await host.ensureReady();
    try {
      const capture = host.requireCapture(captureId);
      const { target, app } = await this.admit(toolName, await host.refreshTarget(), assertAllowed);
      host.requireCapture(captureId);
      host.daemon.logEvent(host.taskId, "tool_call", {
        tool: toolName,
        targetApp: target.appName,
        bundleId: target.bundleId,
        windowId: target.windowId,
        captureId: capture.id,
      });
      let effect: LinuxActionEffect | "field_chosen";
      try {
        this.assertStillActive();
        assertAllowed();
        effect = await run(target, capture, "background");
      } catch (error) {
        if (!(error instanceof LinuxBackgroundRefusedError)) throw error;
        if (error.fieldChosen && !(this.canUseKeyboardAndMouse() && host.mode() === "visible")) {
          effect = "field_chosen";
        } else {
          if (!this.canUseKeyboardAndMouse()) throw new Error(this.backgroundOnlyMessage(error));
          await this.allowKeyboardAndMouse(toolName, target, "background_unavailable", app);
          this.assertStillActive();
          assertAllowed();
          await this.provider.bringToFront(target);
          this.assertStillActive();
          assertAllowed();
          effect = await run(target, capture, "foreground");
        }
      }
      this.assertStillActive();
      await sleep(REDRAW_MS);
      const result = await host.capture(assertAllowed, toolName).catch((error: unknown) => {
        this.assertStillActive();
        assertAllowed();
        // The picture's own error can say that nothing was done, which is only true of the picture.
        log.warn(`No picture after ${toolName}:`, error);
        throw new Error(
          `${effect === "field_chosen" ? "The text field is chosen" : "The desktop took this action"}, but there is no picture of the window afterwards. It may have closed. Don't repeat the action; call screenshot() to choose a window.`,
        );
      });
      let note = "";
      if (effect === "field_chosen") {
        note =
          "The text field is chosen for type_text. It was not clicked, so its cursor did not move.";
      } else if (effect === "inserted") {
        note =
          "The field already held text. The new text went in at the field's own cursor, which can be before the old text. Check in the new screenshot that it is in the right place.";
      } else if (effect === "sent") {
        const changed = host.currentCapture()?.hash !== capture.hash;
        note = changed
          ? "The desktop took this action but didn't confirm its effect. Check the new screenshot before going on."
          : "The desktop took this action but didn't confirm it, and the window looks the same as before, so it may have had no effect. Don't report it as done unless something shows that it worked.";
      }
      if (note) result.note = [note, result.note].filter(Boolean).join(" ");
      return result;
    } catch (error) {
      host.daemon.logEvent(host.taskId, "tool_error", {
        tool: toolName,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /** Stopping ends the session at once, so an approval answered later must not act for it. */
  private assertStillActive(): void {
    if (ComputerUseSessionManager.getInstance().getActiveTaskId() !== this.host.taskId) {
      throw new Error("Computer use was stopped.");
    }
  }

  private canUseKeyboardAndMouse(): boolean {
    return this.provider.session === "x11" && this.host.mode() !== "background";
  }

  private async allowKeyboardAndMouse(
    toolName: string,
    target: Target,
    reason: string,
    app: LinuxAppIdentity,
  ): Promise<void> {
    // "Visible control" was chosen in Settings: the app question already said what it allows.
    if (this.host.mode() === "visible") return;
    await this.host.allowVisible(toolName, target, reason, app.sensitive);
  }

  private backgroundOnlyMessage(error: LinuxBackgroundRefusedError): string {
    return this.provider.session === "wayland"
      ? `${error.message} Nothing was done, and a Wayland session offers no other way. Ask the person to do this step.`
      : `${error.message} Nothing was done. It needs the person's keyboard and mouse, which is off. They can allow it in Settings > Tools & Integrations > Built-in Tools > Computer use: set "Native desktop control" to "Ask before visible control".`;
  }

  /** Asks about the app once per task, then returns the window as it is after the answer. */
  private async admit(
    toolName: string,
    target: Target,
    assertAllowed: () => void,
  ): Promise<Admitted<Target>> {
    const { host } = this;
    const app = await this.provider.identify(target.pid);
    const level: AppAccessLevel =
      host.mode() === "visible" && this.provider.session === "x11" ? "visible" : "background";
    const details = {
      kind: "linux_app",
      appId: app.consentKey,
      ...(app.bundleId ? { bundleId: app.bundleId } : {}),
      level,
      taskConsentScope:
        level === "visible"
          ? `seeing, clicking and typing in ${app.name}, also with your keyboard and mouse`
          : `seeing, clicking and typing in ${app.name} in the background`,
      taskConsentLabel: "Allow for this task",
    };
    const authorityNow = async () =>
      typeof host.daemon.getTaskConsentAuthority === "function"
        ? await host.daemon.getTaskConsentAuthority(host.taskId, details, "computer_use")
        : null;
    const authority = await authorityNow();
    assertAllowed();
    const consentKey = `${level}:${app.consentKey}`;
    if (authority && consents.get(host.taskId)?.get(consentKey) === authority) {
      return { target, app };
    }

    consents.get(host.taskId)?.delete(consentKey);
    const approved = await host.daemon.requestApproval(
      host.taskId,
      "computer_use",
      level === "visible"
        ? `Control ${app.name} for this task, also with your keyboard and mouse.`
        : `Control ${app.name} in the background for this task.`,
      { ...details, requestedBy: toolName, targetApp: app.name },
      {
        askInFullAccess: true,
        appAccess: {
          name: app.name,
          ...(app.bundleId ? { bundleId: app.bundleId } : {}),
          ...(app.sensitive ? { sensitive: app.sensitive } : {}),
          level,
        },
      },
    );
    assertAllowed();
    if (!approved) throw new Error(`The person didn't allow computer use in ${app.name}.`);
    this.assertStillActive();
    const current = await authorityNow();
    if (authority && current !== authority) {
      throw new Error("The rules for this task changed while it waited for an answer. Try again.");
    }
    // The wait can be long: the window may be gone, or its number may belong to another app.
    const after = await host.refreshTarget();
    if (!sameApp(app, await this.provider.identify(after.pid))) {
      throw new Error(
        "The window changed while waiting for an answer. Call screenshot() to choose one again.",
      );
    }
    if (current) {
      const forTask = consents.get(host.taskId) ?? new Map<string, string>();
      forTask.set(consentKey, current);
      consents.set(host.taskId, forTask);
    }
    return { target: after, app };
  }
}

function sameApp(a: LinuxAppIdentity, b: LinuxAppIdentity): boolean {
  return a.consentKey === b.consentKey;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
