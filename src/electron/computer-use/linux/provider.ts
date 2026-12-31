/**
 * Computer use on the person's own Linux desktop, through the driver that ships with the app.
 *
 * The driver can act without taking the keyboard and mouse ("background") or with them
 * ("foreground"), and says for every action whether it was refused, sent or confirmed. That
 * answer is passed on as it is: a refused action is an error here, and one that the desktop
 * didn't confirm is returned as such, so nothing is called done that may not have happened.
 *
 * Positions are pixels of the window's latest picture, the same space the tools use.
 */

import type { LinuxDesktopState } from "../../../shared/linux-computer-use";
import { createLogger } from "../../utils/logger";
import {
  HelperCommandError,
  type ComputerUseAxElementResult,
  type ComputerUseAxFocusResult,
  type ComputerUseAxPressResult,
  type ComputerUseFocusedElementResult,
  type ComputerUseFrontmostApp,
  type ComputerUseHelperApp,
  type ComputerUseHelperStatus,
  type ComputerUseHelperWindow,
  type ComputerUseScreenshotPayload,
} from "../helper-runtime";
import type { ComputerUseProvider } from "../provider";
import { ComputerUseSessionManager } from "../session-manager";
import { LinuxAppIdentifier, type LinuxAppIdentity } from "./app-identity";
import { LinuxDriverFileError, resolveLinuxDriver } from "./driver-binary";
import { LinuxDriverClient, type DriverResult, type LinuxDriverClientLike } from "./driver-client";
import {
  NO_DESKTOP,
  WAYLAND_LIMIT,
  describeLinuxDesktop,
  driverFileState,
  linuxDesktopProblem,
  linuxSession,
  type DriverCheck,
} from "./desktop-status";
import type { LinuxKeyCombo } from "./key-combos";
import {
  isUnclear,
  markPasswordFields,
  readTextFields,
  saysPassword,
  type ListedField,
} from "./password-fields";

const log = createLogger("LinuxDesktop");

type Json = Record<string, unknown>;

export type LinuxDelivery = "background" | "foreground";

export interface LinuxWindow {
  pid: number;
  windowId: number;
}

export interface LinuxPoint {
  x: number;
  y: number;
}

/**
 * `sent` means the desktop took the action but nothing showed whether it had an effect.
 * `inserted` means text arrived in a field that already held some. It goes in at the field's own
 * cursor, which GTK 4 leaves in front of the text.
 */
export type LinuxActionEffect = "confirmed" | "sent" | "inserted";

/** The app takes this action only with the person's own keyboard and mouse. Nothing was done. */
export class LinuxBackgroundRefusedError extends HelperCommandError {
  constructor(
    reason: string,
    /** The click was on a text field, which typing can fill without a click. */
    readonly fieldChosen = false,
  ) {
    super(`The app doesn't accept this in the background: ${reason}.`, "background_unavailable");
    this.name = "LinuxBackgroundRefusedError";
  }
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LinuxElement extends ListedField {
  token: string;
  focused: boolean;
  enabled: boolean;
  actions: string[];
  /** Whether it is a control that already holds a text or a value. */
  filled: boolean;
  /** Pixels of the picture, one per way to read what the desktop reports. Empty when unknown. */
  frames: Frame[];
}

/** The text field a window was last clicked in. */
interface ChosenField extends LinuxPoint {
  role: string;
  frame: Frame;
  /** False when the background only noted it, so the app may not have put the focus there. */
  clicked: boolean;
  /** The window was scrolled or dragged in since, so another field may be there now. */
  moved: boolean;
}

interface WindowView {
  width: number;
  height: number;
  elements: LinuxElement[];
  image?: DriverResult["image"];
  /** Why there is no picture. */
  problem?: string;
}

interface WindowRecord extends LinuxWindow {
  windowClass: string;
  title: string;
  frame: Frame;
  onScreen: boolean;
  z: number | null;
}

const COVERED_NOTE =
  "Other windows cover part of this one. If an area of the picture is black, it is one of those parts and not what the app shows.";
/** Base64 length of a 32 MB PNG; anything larger is refused. */
const MAX_PICTURE_LENGTH = Math.ceil((32 * 1024 * 1024) / 3) * 4;
const TEXT_ROLES =
  /^(text|text box|search box|entry|editbar|spin button|document text|paragraph|password text)$/i;
const PASSWORD_ROLE = /password/i;
/** As key presses these can move on to another field, and the text after them goes there. */
const TEXT_AFTER_BREAK = /[\t\r\n][^\t\r\n]/;
/** The text up to and with its first tabs or line breaks, and the rest. */
const UP_TO_BREAK = /^([^\t\r\n]*[\t\r\n]+)([^]+)$/;
/** Text is sent in pieces when it uses the person's keyboard, so stopping ends it after a few keys. */
const FOREGROUND_TEXT_PIECE = 40;
/** The driver scrolls at most this many lines in one call. */
const SCROLL_PIECE = 50;
const MAX_SCROLL_LINES = 500;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function frameOf(value: unknown): Frame | undefined {
  if (!isRecord(value)) return undefined;
  const [x, y] = [num(value.x), num(value.y)];
  const w = num(value.w) ?? num(value.width);
  const h = num(value.h) ?? num(value.height);
  return x === undefined || y === undefined || w === undefined || h === undefined
    ? undefined
    : { x, y, w, h };
}

const contains = (frame: Frame, point: LinuxPoint) =>
  point.x >= frame.x &&
  point.y >= frame.y &&
  point.x < frame.x + frame.w &&
  point.y < frame.y + frame.h;

/** A window's shadow is wider than this, so controls this close to a corner rule it out. */
const EDGE = 16;

/**
 * Where Wayland controls are on the picture. The desktop decides whether it reports them from
 * the window's corner, from the screen's or from the edge of the window's shadow, and doesn't
 * say which. Each way that fits the window is returned; a click needs them all to agree.
 */
function waylandPlacements(
  frames: Frame[],
  bounds: Frame,
  width: number,
  height: number,
): Array<(frame: Frame) => Frame> {
  const scale = bounds.w > 0 ? width / bounds.w : 0;
  if (scale <= 0 || Math.abs(bounds.h * scale - height) > 2 * Math.max(1, scale)) return [];
  const origins = bounds.x === 0 && bounds.y === 0 ? [{ x: 0, y: 0 }] : [{ x: 0, y: 0 }, bounds];
  // The driver reports a control in the window's very corner at the window's place on screen,
  // whichever way it reports the others, so that one says nothing about them.
  const inCorner = (frame: Frame) => frame.x === bounds.x && frame.y === bounds.y;
  const evidence = frames.filter((frame) => !inCorner(frame));
  const readings = origins
    .map((origin) => (frame: Frame): Frame => {
      const from = inCorner(frame) ? bounds : origin;
      return {
        x: (frame.x - from.x) * scale,
        y: (frame.y - from.y) * scale,
        w: frame.w * scale,
        h: frame.h * scale,
      };
    })
    .map((place) => ({ place, placed: evidence.map(place) }))
    .filter(({ placed }) => {
      const atEdge = (value: number) => value >= -2 && value < EDGE * scale;
      return (
        placed.some((frame) => atEdge(frame.x) && frame.x + frame.w <= width + 2) &&
        placed.some((frame) => atEdge(frame.y) && frame.y + frame.h <= height + 2)
      );
    });
  // A list can hold controls that are scrolled out of the window. When there are none, a
  // reading that puts controls outside of it is wrong.
  const complete = readings.filter(({ placed }) =>
    placed.every(
      ({ x, y, w, h }) => x >= -2 && y >= -2 && x + w <= width + 2 && y + h <= height + 2,
    ),
  );
  return (complete.length > 0 ? complete : readings).map(({ place }) => place);
}

function parseElements(
  data: Json,
  session: LinuxDesktopState["session"],
  width: number,
  height: number,
): LinuxElement[] {
  const records = Array.isArray(data.elements) ? data.elements.filter(isRecord) : [];
  const bounds = frameOf(data.window_bounds);
  const frames = records.map((record) => frameOf(record.frame)).filter((f) => f !== undefined);
  const placements =
    session === "wayland" && bounds ? waylandPlacements(frames, bounds, width, height) : [];
  return records.flatMap((record) => {
    const token = str(record.element_token);
    if (!token) return [];
    const onPicture = frameOf(record.screenshot_frame);
    const frame = frameOf(record.frame);
    return [
      {
        token,
        role: str(record.role),
        filled: str(record.value) !== "",
        ...(frame ? { size: { w: frame.w, h: frame.h } } : {}),
        ...(isUnclear({ role: str(record.role) }) &&
        saysPassword(`${str(record.label)} ${str(record.description)}`, str(record.value))
          ? { password: "yes" as const }
          : {}),
        focused: record.focused === true,
        enabled: record.enabled !== false,
        actions: Array.isArray(record.actions)
          ? record.actions.filter((action): action is string => typeof action === "string")
          : [],
        frames: onPicture ? [onPicture] : frame ? placements.map((place) => place(frame)) : [],
      },
    ];
  });
}

/** The smallest control under a point, or none when two readings of the window disagree. */
function elementAt(elements: LinuxElement[], point: LinuxPoint): LinuxElement | undefined {
  const readings = Math.max(0, ...elements.map((element) => element.frames.length));
  const found = Array.from({ length: readings }, (_, reading) => {
    const area = (element: LinuxElement) => element.frames[reading].w * element.frames[reading].h;
    return elements
      .filter((element) => element.frames[reading] && contains(element.frames[reading], point))
      .sort((a, b) => area(a) - area(b))[0];
  });
  return found.every((element) => element === found[0]) ? found[0] : undefined;
}

const isText = (element: LinuxElement | undefined): element is LinuxElement =>
  Boolean(element?.enabled) && TEXT_ROLES.test(element!.role);

const isPassword = ({ enabled, role, password }: LinuxElement) =>
  enabled && (PASSWORD_ROLE.test(role) || password !== undefined);

/** Whether keys could end up in a password field, also when nothing says where the focus is. */
function passwordMayHaveFocus(elements: LinuxElement[]): boolean {
  const focused = elements.filter((element) => element.focused);
  return (focused.length > 0 ? focused : elements).some(isPassword);
}

/** Whether a key press puts something in a text field: a character, or a paste. */
function entersText({ key, modifiers }: LinuxKeyCombo): boolean {
  if (key === "insert") return modifiers.includes("shift");
  if (modifiers.includes("ctrl")) return key === "v";
  return !modifiers.includes("alt") && (key.length === 1 || key === "space");
}

/** The refusal's own reason, without the driver's advice, which is meant for its own callers. */
function refusalReason(data: Json): string {
  const escalation = isRecord(data.escalation) ? data.escalation : {};
  const refusal = isRecord(data.refusal) ? data.refusal : {};
  const reason =
    str(escalation.reason) ||
    str(refusal.message)
      .replace(/^[a-z_]+:\s*/, "")
      .split(/(?<=\.)\s/)[0];
  return reason.replace(/\.$/, "") || "the desktop gave no reason";
}

function refusalError(result: DriverResult): HelperCommandError {
  const { data } = result;
  const refusal = isRecord(data.refusal) ? data.refusal : {};
  const code = str(data.code) || str(refusal.code) || "refused";
  if (code === "background_unavailable") {
    return new LinuxBackgroundRefusedError(refusalReason(data));
  }
  const reason = str(refusal.message) || isRecord(data.escalation) ? refusalReason(data) : "";
  return new HelperCommandError(
    `The desktop refused this and did nothing${reason ? `: ${reason}` : ""}. Take a new screenshot before trying again.`,
    code,
  );
}

export class LinuxDesktopProvider implements ComputerUseProvider {
  private static instance: LinuxDesktopProvider | null = null;

  static getInstance(): LinuxDesktopProvider {
    if (!LinuxDesktopProvider.instance) {
      const provider = new LinuxDesktopProvider();
      // Nothing keeps running, and nothing already asked for goes on, once a session ends.
      ComputerUseSessionManager.getInstance().onSessionEnded(() => provider.stop());
      LinuxDesktopProvider.instance = provider;
    }
    return LinuxDesktopProvider.instance;
  }

  private state: LinuxDesktopState | null = null;
  /** For typing without the keyboard, and for clicking the field first when it uses it. */
  private readonly chosenText = new Map<number, ChosenField>();
  private readonly pids = new Map<number, number>();
  /** A check of the desktop that is still running, for everyone who asks meanwhile. */
  private checking: Promise<LinuxDesktopState> | null = null;
  private turn: Promise<unknown> = Promise.resolve();
  private stops = 0;

  constructor(
    private readonly client: LinuxDriverClientLike = new LinuxDriverClient(),
    private readonly apps: LinuxAppIdentifier = new LinuxAppIdentifier(),
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly driverPath: () => Promise<string> = resolveLinuxDriver,
    private readonly textFields: typeof readTextFields = readTextFields,
  ) {}

  get session(): LinuxDesktopState["session"] {
    return linuxSession(this.env);
  }

  // --- State -------------------------------------------------------------------------------

  getHelperPath(): string {
    return "";
  }

  getHelperSourcePath(): string | null {
    return null;
  }

  /** Checks the desktop. The driver is stopped again when no task is using it. */
  async getDesktopState(): Promise<LinuxDesktopState> {
    if (this.checking) return await this.checking;
    const checking = this.checkDesktop().finally(() => {
      if (this.checking === checking) this.checking = null;
    });
    this.checking = checking;
    return await checking;
  }

  private async checkDesktop(): Promise<LinuxDesktopState> {
    const { session, stops } = this;
    if (session === "none") return NO_DESKTOP;
    const wasRunning = this.client.isRunning();
    try {
      await this.driverPath();
      this.assertNotStopped(stops);
      await this.client.start();
      const { data } = await this.client.call("health_report", {});
      const checks = (Array.isArray(data.checks) ? data.checks : [])
        .filter(isRecord)
        .map((check): DriverCheck => ({
          name: str(check.name),
          status: str(check.status),
          message: str(check.message),
        }));
      return describeLinuxDesktop(session, checks);
    } catch (error) {
      if (error instanceof LinuxDriverFileError) return driverFileState(session, error);
      log.warn("Could not check the desktop:", error);
      return {
        kind: "unavailable",
        session,
        title: "The desktop didn't answer",
        detail: error instanceof Error ? error.message : String(error),
        fix: "Check again. If it stays like this, sign out and in again.",
      };
    } finally {
      // After a stop, a driver that runs now belongs to a newer check or task.
      const cutOff = stops !== this.stops;
      if (!wasRunning && !cutOff && !ComputerUseSessionManager.getInstance().getActiveTaskId()) {
        this.stop();
      }
    }
  }

  async getStatus(): Promise<ComputerUseHelperStatus> {
    const linux = await this.getDesktopState();
    const works = linux.kind === "ready" || linux.kind === "limited";
    return {
      platform: process.platform,
      helperPath: "",
      sourcePath: null,
      installed: works,
      accessibility: works,
      screenRecording: works,
      linux,
    };
  }

  async ensureReadyWithInteractivePermissions(): Promise<void> {
    if (!this.client.isRunning()) this.state = null;
    this.state ??= await this.getDesktopState();
    const problem = linuxDesktopProblem(this.state);
    if (problem) {
      this.state = null;
      throw new HelperCommandError(problem, "linux_desktop_unavailable");
    }
  }

  stop(): void {
    this.stops += 1;
    this.state = null;
    // A check that was cut off says nothing about the desktop, so nobody else may wait for it.
    this.checking = null;
    this.chosenText.clear();
    this.pids.clear();
    this.client.stop();
  }

  private assertNotStopped(stops: number): void {
    if (stops !== this.stops) {
      throw new HelperCommandError("Computer use was stopped.", "computer_use_stopped");
    }
  }

  /**
   * One picture or action at a time. Reading a window makes the driver forget the controls it
   * named before, so the live view must not read it between an action's look and its click.
   */
  private async inTurn<T>(run: () => Promise<T>): Promise<T> {
    const { stops } = this;
    const mine = this.turn.then(async () => {
      this.assertNotStopped(stops);
      return await run();
    });
    this.turn = mine.catch(() => undefined);
    return await mine;
  }

  private async call(tool: string, args: Json, cutShort = false): Promise<DriverResult> {
    const result = await this.client.call(tool, args, cutShort);
    if (result.isError) throw refusalError(result);
    return result;
  }

  // --- Windows and apps ----------------------------------------------------------------------

  private async records(pid?: number): Promise<WindowRecord[]> {
    const { data } = await this.call("list_windows", {
      on_screen_only: false,
      ...(pid === undefined ? {} : { pid }),
    });
    const windows = (Array.isArray(data.windows) ? data.windows : []).filter(isRecord);
    return windows.flatMap((record) => {
      const windowId = num(record.window_id);
      const owner = num(record.pid);
      // A window without a known program can't be approved, so it can't be used either.
      if (windowId === undefined || !owner || owner <= 0) return [];
      if (pid !== undefined && owner !== pid) return [];
      this.pids.set(windowId, owner);
      return [
        {
          pid: owner,
          windowId,
          windowClass: str(record.app_name),
          title: str(record.title),
          frame: frameOf(record.bounds) ?? { x: 0, y: 0, w: 0, h: 0 },
          onScreen: record.is_on_screen !== false,
          z: num(record.z_index) ?? null,
        },
      ];
    });
  }

  async identify(pid: number, windowClass?: string): Promise<LinuxAppIdentity> {
    const claimed =
      windowClass ?? (await this.records(pid)).find((record) => record.windowClass)?.windowClass;
    return await this.apps.identify(pid, claimed ?? "");
  }

  private async frontWindow(records: WindowRecord[]): Promise<WindowRecord | undefined> {
    const { data } = await this.call("active_context", {});
    if (data.screen_locked === true) {
      throw new HelperCommandError("The screen is locked.", "screen_locked");
    }
    // The person is usually looking at CoWork OS itself; they mean the app behind it.
    const others = records.filter((record) => record.pid !== process.pid && record.onScreen);
    return (
      others.find((record) => record.windowId === num(data.frontmost_window_id)) ??
      others.filter((record) => record.z !== null).sort((a, b) => b.z! - a.z!)[0]
    );
  }

  async listApps(): Promise<ComputerUseHelperApp[]> {
    const records = await this.records();
    const front = await this.frontWindow(records);
    const byPid = new Map(records.map((record) => [record.pid, record] as const));
    return await Promise.all(
      [...byPid.values()].map(async ({ pid, windowClass }) => {
        const app = await this.apps.identify(pid, windowClass);
        return {
          appName: app.name,
          ...(app.bundleId ? { bundleId: app.bundleId } : {}),
          pid,
          isFrontmost: front?.pid === pid,
        };
      }),
    );
  }

  async listWindows(pid: number): Promise<ComputerUseHelperWindow[]> {
    const records = await this.records(pid);
    const top = Math.max(...records.map((record) => record.z ?? 0), 0);
    return records.map((record) => {
      const isTop = record.z !== null && record.z === top;
      return {
        windowId: record.windowId,
        title: record.title,
        framePoints: record.frame,
        scaleFactor: 1,
        isMinimized: !record.onScreen,
        isOnscreen: record.onScreen,
        isMain: isTop,
        isFocused: isTop,
      };
    });
  }

  async getFrontmost(): Promise<ComputerUseFrontmostApp> {
    const front = await this.frontWindow(await this.records());
    if (!front) {
      throw new Error(
        "This desktop doesn't say which window is in front. Call screenshot() with the app or windowTitle.",
      );
    }
    const app = await this.apps.identify(front.pid, front.windowClass);
    return {
      appName: app.name,
      ...(app.bundleId ? { bundleId: app.bundleId } : {}),
      pid: front.pid,
      windowTitle: front.title,
      windowId: front.windowId,
    };
  }

  private async view(window: LinuxWindow): Promise<WindowView> {
    const { data, image } = await this.call("get_window_state", {
      pid: window.pid,
      window_id: window.windowId,
      tree_format: "elements",
      // The picture's own size, so positions in it are the window's pixels.
      max_image_dimension: 0,
    });
    const width = num(data.screenshot_width) ?? 0;
    const height = num(data.screenshot_height) ?? 0;
    const error = isRecord(data.screenshot_error)
      ? str(data.screenshot_error.message)
      : str(data.screenshot_error);
    return {
      width,
      height,
      elements: parseElements(data, this.session, width, height),
      ...(image ? { image } : {}),
      ...(error ? { problem: error } : {}),
    };
  }

  async screenshot(windowId: number): Promise<ComputerUseScreenshotPayload> {
    const pid =
      this.pids.get(windowId) ??
      (await this.records()).find((record) => record.windowId === windowId)?.pid;
    if (pid === undefined) {
      throw new HelperCommandError("The window is no longer open.", "window_closed");
    }
    const { image, width, height, problem } = await this.inTurn(() => this.view({ pid, windowId }));
    if (!image || width <= 0 || height <= 0) {
      throw new HelperCommandError(
        `The desktop gave no picture of this window${problem ? ` (${problem})` : ""}. It may be minimized or closed.`,
        "capture_unavailable",
      );
    }
    if (image.mimeType !== "image/png" || image.data.length > MAX_PICTURE_LENGTH) {
      throw new HelperCommandError("The picture of this window can't be used.", "capture_unusable");
    }
    return {
      pngBase64: image.data,
      width,
      height,
      scaleFactor: 1,
      ...((await this.isCovered(windowId)) ? { note: COVERED_NOTE } : {}),
    };
  }

  /** GNOME, KDE and most desktops can picture a covered window. One without a compositor can't. */
  private async isCovered(windowId: number): Promise<boolean> {
    if (this.session !== "x11") return false;
    const records = await this.records();
    const own = records.find((record) => record.windowId === windowId);
    if (!own || own.z === null) return false;
    const { x, y, w, h } = own.frame;
    return records.some(
      ({ z, onScreen, frame }) =>
        onScreen &&
        z !== null &&
        z > own.z! &&
        frame.x < x + w &&
        x < frame.x + frame.w &&
        frame.y < y + h &&
        y < frame.y + frame.h,
    );
  }

  // --- Actions -------------------------------------------------------------------------------

  /** Reads the window again right before an action, so positions still mean the same place. */
  private async fresh(
    window: LinuxWindow,
    expected?: { width: number; height: number },
  ): Promise<WindowView> {
    const { data } = await this.call("active_context", {});
    if (data.screen_locked === true) {
      throw new HelperCommandError("The screen is locked. Nothing was done.", "screen_locked");
    }
    const view = await this.view(window);
    if (expected && (view.width !== expected.width || view.height !== expected.height)) {
      throw new HelperCommandError(
        "The window changed size since the last screenshot, so nothing was done. Take a new screenshot.",
        "stale_snapshot",
      );
    }
    return view;
  }

  /** The same, before text is entered: also finds out which fields hold passwords. */
  private async freshFields(window: LinuxWindow): Promise<WindowView> {
    const view = await this.fresh(window);
    if (view.elements.some(isUnclear)) {
      const { stops } = this;
      markPasswordFields(view.elements, await this.textFields(window.pid, this.env));
      this.assertNotStopped(stops);
    }
    return view;
  }

  private async act(tool: string, args: Json, cutShort = false): Promise<LinuxActionEffect> {
    const { data } = await this.call(tool, args, cutShort);
    const effect = str(data.effect);
    if (effect === "refused") throw refusalError({ isError: true, data, text: "" });
    if (effect === "suspected_noop") {
      throw new HelperCommandError(
        "The desktop reports that this had no effect. Take a new screenshot and try another way.",
        "no_effect",
      );
    }
    return effect === "confirmed" ? "confirmed" : "sent";
  }

  /** One action sent in several pieces. A failure after it `started` says what was already done. */
  private async inPieces(
    pieces: Array<{ tool: string; args: Json; doneBefore: string }>,
    started = false,
    cutShort = false,
  ): Promise<LinuxActionEffect> {
    let effect: LinuxActionEffect = "confirmed";
    for (const [index, piece] of pieces.entries()) {
      try {
        if ((await this.act(piece.tool, piece.args, cutShort)) === "sent") effect = "sent";
      } catch (error) {
        if ((index === 0 && !started) || !(error instanceof HelperCommandError)) throw error;
        throw new HelperCommandError(
          `Only part of this was done: ${piece.doneBefore}. Then: ${error.message} Don't repeat the whole action.`,
          error.code === "computer_use_stopped" ? error.code : "partly_done",
        );
      }
    }
    return effect;
  }

  private target(window: LinuxWindow): Json {
    return { target: { kind: "window", pid: window.pid, window_id: window.windowId } };
  }

  /** Wayland takes only what goes through an app's accessibility controls. */
  private assertPossible(delivery: LinuxDelivery): void {
    if (this.session === "wayland" && delivery === "foreground") {
      throw new HelperCommandError(`Nothing was done. ${WAYLAND_LIMIT}`, "wayland_unavailable");
    }
  }

  async click(
    window: LinuxWindow,
    point: LinuxPoint,
    options: {
      button: "left" | "right" | "middle";
      count: number;
      size: { width: number; height: number };
    },
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      const view = await this.fresh(window, options.size);
      const control = elementAt(view.elements, point);
      const plain = options.button === "left" && options.count === 1;
      const choice: ChosenField | undefined =
        plain && isText(control)
          ? { ...point, role: control.role, frame: control.frames[0], clicked: false, moved: false }
          : undefined;
      if (choice) this.chosenText.set(window.windowId, choice);
      else this.chosenText.delete(window.windowId);
      // An accessibility click on a field can mean "Enter", which would send a form. Typing
      // addresses the field itself, so in the background choosing it is enough.
      if (plain && isText(control) && delivery === "background") {
        throw new LinuxBackgroundRefusedError("a text field needs the pointer to be clicked", true);
      }
      if (this.session === "wayland") {
        if (!plain || !control?.enabled || control.actions.length === 0) {
          throw new HelperCommandError(`Nothing was done. ${WAYLAND_LIMIT}`, "wayland_unavailable");
        }
        return await this.act("click", {
          ...this.target(window),
          element_token: control.token,
          delivery_mode: "background",
        });
      }
      const effect = await this.act("click", {
        ...this.target(window),
        x: point.x,
        y: point.y,
        button: options.button,
        count: options.count,
        delivery_mode: delivery,
      });
      if (choice) choice.clicked = true;
      return effect;
    });
  }

  /** The field chosen by the last click, as the window shows it now. Stops when it isn't there. */
  private chosenField(
    window: LinuxWindow,
    elements: LinuxElement[],
  ): { choice: ChosenField; field: LinuxElement } | undefined {
    const choice = this.chosenText.get(window.windowId);
    if (!choice) return undefined;
    const field = choice.moved ? undefined : elementAt(elements, choice);
    // A field that grew with its text still starts at the same place.
    const same =
      isText(field) &&
      field.role === choice.role &&
      ((choice.clicked && field.focused) ||
        field.frames.some(
          ({ x, y }) => Math.abs(x - choice.frame.x) <= 2 && Math.abs(y - choice.frame.y) <= 2,
        ));
    if (same) return { choice, field };
    this.chosenText.delete(window.windowId);
    throw new HelperCommandError(
      "The text field that was clicked is no longer there or has moved, so nothing was done. Take a new screenshot and click the field again.",
      "stale_snapshot",
    );
  }

  private async clickField(window: LinuxWindow, choice: ChosenField): Promise<void> {
    await this.act("click", {
      ...this.target(window),
      x: choice.x,
      y: choice.y,
      button: "left",
      count: 1,
      delivery_mode: "foreground",
    });
  }

  /**
   * Runs an action that can move the fields or the focus. Afterwards the place of the last click
   * says nothing anymore: a field that was really clicked is found by its focus, and one that was
   * only noted has to be clicked again. A refused action changed nothing.
   */
  private async forgettingField(
    window: LinuxWindow,
    run: () => Promise<LinuxActionEffect>,
  ): Promise<LinuxActionEffect> {
    try {
      const effect = await run();
      this.fieldsMoved(window);
      return effect;
    } catch (error) {
      if (!(error instanceof LinuxBackgroundRefusedError)) this.fieldsMoved(window);
      throw error;
    }
  }

  private fieldsMoved(window: LinuxWindow): void {
    const choice = this.chosenText.get(window.windowId);
    if (choice?.clicked) this.chosenText.delete(window.windowId);
    else if (choice) choice.moved = true;
  }

  async move(
    window: LinuxWindow,
    point: LinuxPoint,
    size: { width: number; height: number },
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      await this.fresh(window, size);
      return await this.act("hover", {
        ...this.target(window),
        x: point.x,
        y: point.y,
        delivery_mode: delivery,
      });
    });
  }

  async drag(
    window: LinuxWindow,
    points: LinuxPoint[],
    size: { width: number; height: number },
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      await this.fresh(window, size);
      return await this.forgettingField(window, () =>
        this.act("drag", {
          ...this.target(window),
          path: points.map((point) => [point.x, point.y]),
          delivery_mode: delivery,
        }),
      );
    });
  }

  async scroll(
    window: LinuxWindow,
    at: LinuxPoint & { scrollX: number; scrollY: number },
    size: { width: number; height: number },
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      const lines = Math.abs(at.scrollX) + Math.abs(at.scrollY);
      if (lines === 0 || lines > MAX_SCROLL_LINES) {
        throw new HelperCommandError(
          `Nothing was scrolled. Scroll between 1 and ${MAX_SCROLL_LINES} lines at a time.`,
          "invalid_scroll",
        );
      }
      await this.fresh(window, size);
      const pieces: Parameters<typeof this.inPieces>[0] = [];
      let done = 0;
      for (const [delta, forward, back] of [
        [at.scrollY, "down", "up"],
        [at.scrollX, "right", "left"],
      ] as const) {
        for (let left = Math.abs(delta); left > 0; left -= SCROLL_PIECE) {
          const amount = Math.min(SCROLL_PIECE, left);
          pieces.push({
            tool: "scroll",
            args: {
              ...this.target(window),
              x: at.x,
              y: at.y,
              direction: delta > 0 ? forward : back,
              amount,
              by: "line",
              delivery_mode: delivery,
            },
            doneBefore: `${done} of ${lines} lines were scrolled`,
          });
          done += amount;
        }
      }
      return await this.forgettingField(window, () => this.inPieces(pieces));
    });
  }

  async type(
    window: LinuxWindow,
    text: string,
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      const { elements } = await this.freshFields(window);
      const fields = elements.filter(isText);
      const chosen = this.chosenField(window, elements);
      const field =
        chosen?.field ??
        fields.find((element) => element.focused) ??
        (fields.length === 1 ? fields[0] : undefined);
      if (field && isPassword(field)) {
        throw new HelperCommandError(
          field.password === "maybe"
            ? "This may be a password field and the app doesn't say so clearly, so nothing was typed. Ask the person to enter it."
            : "CoWork OS doesn't type into password fields. Ask the person to enter it.",
          "secure_field",
        );
      }
      if (!field && elements.some(isPassword)) {
        throw new HelperCommandError(
          "This window has a password field and doesn't say which field is chosen, so nothing was typed. Click the text field first.",
          "secure_field",
        );
      }
      // The driver writes into a named field without keys, so its text can't leave that field.
      if (field && delivery === "background") {
        const args = {
          ...this.target(window),
          text,
          element_token: field.token,
          delivery_mode: delivery,
        };
        const effect = await this.act("type_text", args, true);
        return effect === "confirmed" && field.filled ? "inserted" : effect;
      }
      if (TEXT_AFTER_BREAK.test(text) && elements.some(isPassword)) {
        throw new HelperCommandError(
          "This window has a password field, and a tab or line break in the text could move on to it, so nothing was typed. Type into one field at a time.",
          "secure_field",
        );
      }
      if (chosen && !chosen.field.focused) await this.clickField(window, chosen.choice);
      if (chosen) chosen.choice.clicked = true;
      const type = () => this.typeLines(window, text, delivery);
      return /[\t\r\n]/.test(text) ? await this.forgettingField(window, type) : await type();
    });
  }

  /** Types with keys, and looks at the window again after the first tab or line break. */
  private async typeLines(
    window: LinuxWindow,
    text: string,
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    const [, first, rest] = UP_TO_BREAK.exec(text) ?? [undefined, text, ""];
    const effect = await this.typeWithKeys(window, first, delivery);
    if (!rest) return effect;
    // Enter can open a page that asks for a password. A field that takes several lines doesn't.
    const total = Array.from(text).length;
    const typed = Array.from(first).length;
    const partly = (reason: string, code = "partly_done") =>
      new HelperCommandError(
        `Only part of this was done: the first ${typed} of ${total} characters were typed. Then: ${reason} Don't repeat the whole action.`,
        code,
      );
    const next = await this.freshFields(window).catch((error: unknown) => {
      if (!(error instanceof HelperCommandError)) throw error;
      throw partly(error.message, error.code === "computer_use_stopped" ? error.code : undefined);
    });
    if (next.elements.some(isPassword)) {
      throw partly("The window now has a password field, which CoWork OS doesn't type into.");
    }
    const after = await this.typeWithKeys(window, rest, delivery, typed, total);
    return effect === "sent" ? effect : after;
  }

  /** Real key presses. They go to whatever has the focus in the window. */
  private async typeWithKeys(
    window: LinuxWindow,
    text: string,
    delivery: LinuxDelivery,
    before = 0,
    total = Array.from(text).length,
  ): Promise<LinuxActionEffect> {
    const args = { ...this.target(window), delivery_mode: delivery };
    const letters = Array.from(text);
    // The driver's own keyboard goes away with the driver, so stopping ends that text at once.
    const size = delivery === "background" ? letters.length : FOREGROUND_TEXT_PIECE;
    const pieces: Parameters<typeof this.inPieces>[0] = [];
    for (let at = 0; at < letters.length; at += size) {
      pieces.push({
        tool: "type_text",
        args: { ...args, text: letters.slice(at, at + size).join("") },
        doneBefore: `the first ${before + at} of ${total} characters were typed`,
      });
    }
    return await this.inPieces(pieces, before > 0, delivery === "background");
  }

  async press(
    window: LinuxWindow,
    combo: LinuxKeyCombo,
    delivery: LinuxDelivery,
  ): Promise<LinuxActionEffect> {
    return await this.inTurn(async () => {
      this.assertPossible(delivery);
      const { elements } = await (entersText(combo)
        ? this.freshFields(window)
        : this.fresh(window));
      // Keys go to the focus, and a field that was only noted doesn't have it.
      const chosen = this.chosenText.get(window.windowId)?.clicked
        ? undefined
        : this.chosenField(window, elements);
      const unclicked = chosen && !chosen.field.focused;
      const intoPassword =
        unclicked && delivery === "foreground"
          ? isPassword(chosen.field)
          : passwordMayHaveFocus(elements);
      if (entersText(combo) && intoPassword) {
        throw new HelperCommandError(
          "A password field has the keyboard focus or may have it, and CoWork OS doesn't type into those, so nothing was pressed. Ask the person to enter it, or click another field first.",
          "secure_field",
        );
      }
      if (unclicked) {
        if (delivery === "background") {
          throw new LinuxBackgroundRefusedError(
            "the chosen text field needs a real click before it takes keys",
          );
        }
        await this.clickField(window, chosen.choice);
      }
      if (chosen) chosen.choice.clicked = true;
      return await this.forgettingField(window, () =>
        this.act("press_key", {
          ...this.target(window),
          key: combo.key,
          ...(combo.modifiers.length > 0 ? { modifiers: combo.modifiers } : {}),
          delivery_mode: delivery,
        }),
      );
    });
  }

  async bringToFront(window: LinuxWindow): Promise<void> {
    await this.call("bring_to_front", { pid: window.pid, window_id: window.windowId });
  }

  // --- The rest of the shared interface ------------------------------------------------------
  // Linux acts through the methods above (computer-use-linux-actions.ts), so the ones made for
  // the macOS and Windows helpers must never run here.

  async activateApp(): Promise<void> {
    return notOnLinux();
  }
  async raiseWindow(): Promise<void> {
    return notOnLinux();
  }
  async unminimizeWindow(): Promise<void> {
    return notOnLinux();
  }
  async axPressAtPoint(): Promise<ComputerUseAxPressResult> {
    return notOnLinux();
  }
  async axFocusAtPoint(): Promise<ComputerUseAxFocusResult> {
    return notOnLinux();
  }
  async axDescribeAtPoint(): Promise<Record<string, unknown>> {
    return notOnLinux();
  }
  async axFindTextInput(): Promise<ComputerUseAxElementResult> {
    return notOnLinux();
  }
  async axFocusTextInput(): Promise<ComputerUseAxElementResult> {
    return notOnLinux();
  }
  async axFindFocusableElement(): Promise<ComputerUseAxElementResult> {
    return notOnLinux();
  }
  async axFindActionableElement(): Promise<ComputerUseAxElementResult> {
    return notOnLinux();
  }
  async focusedElement(): Promise<ComputerUseFocusedElementResult> {
    return notOnLinux();
  }
  async setValue(): Promise<void> {
    return notOnLinux();
  }
  async mouseClick(): Promise<void> {
    return notOnLinux();
  }
  async mouseMove(): Promise<void> {
    return notOnLinux();
  }
  async mouseDrag(): Promise<void> {
    return notOnLinux();
  }
  async scrollAtPoint(): Promise<void> {
    return notOnLinux();
  }
  async typeText(): Promise<void> {
    return notOnLinux();
  }
  async pressKeys(): Promise<void> {
    return notOnLinux();
  }
  async openPermissionPane(): Promise<void> {
    // Linux has no permission screen to open.
  }
}

function notOnLinux(): never {
  throw new Error("This computer-use action isn't used on Linux.");
}
