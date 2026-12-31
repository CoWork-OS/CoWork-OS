import type {
  OpenPhone,
  PhoneDevice,
  PhoneFailure,
  PhoneInput,
  PhoneInputResult,
  PhoneList,
  PhonePicture,
  PhoneViewEvent,
  PhoneViewStatus,
} from "../../shared/phone-screen";
import { createLogger } from "../utils/logger";
import type { Phones } from "./phone-host";
import type { PhoneStream, StreamEnd } from "./phone-stream";

const logger = createLogger("PhoneScreen");

/** How often a phone that is not ready is looked for again. */
const LOOK_AGAIN_MS = 2_000;
/** A picture that ends this often in a short time does not come back by itself. */
const MAX_RECONNECTS = 3;
const RECONNECTS_WITHIN_MS = 30_000;

interface View {
  id: string;
  /** The window it is in. */
  owner: number;
  deviceId: string;
  /** From the last list. Commands use only this, never what the window said. */
  device?: PhoneDevice;
  side: number;
  visible: boolean;
  status: PhoneViewStatus;
  stream?: PhoneStream;
  /** Ends whatever the view is waiting for. A new one begins with every step. */
  step: AbortController;
  lookAgain?: ReturnType<typeof setTimeout>;
  reconnects: number[];
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The phone screens that are open: at most one for each window, and only that window can use it.
 * A view that is closed, hidden or left by its window has no process running.
 */
export class PhoneScreens {
  private readonly views = new Map<number, View>();

  constructor(
    private readonly phones: Phones,
    private readonly send: (owner: number, event: PhoneViewEvent) => void,
  ) {}

  available(): Promise<boolean> {
    return this.phones.available();
  }

  list(): Promise<PhoneList> {
    return this.phones.list();
  }

  open(owner: number, { viewId, deviceId, start, side }: OpenPhone): void {
    this.closeWindow(owner);
    const view: View = {
      id: viewId,
      owner,
      deviceId,
      side,
      visible: true,
      status: { state: "off" },
      step: new AbortController(),
      reconnects: [],
    };
    this.views.set(owner, view);
    this.tell(view, { state: "connecting" });
    void this.look(view, { start, wake: true });
  }

  close(owner: number, viewId: string): void {
    if (this.views.get(owner)?.id === viewId) this.closeWindow(owner);
  }

  /** The window closed, loaded again or shows another phone. */
  closeWindow(owner: number): void {
    const view = this.views.get(owner);
    if (!view) return;
    this.views.delete(owner);
    this.nextStep(view);
  }

  show(owner: number, viewId: string, visible: boolean, side?: number): void {
    const view = this.view(owner, viewId);
    if (side && side !== view.side) {
      view.side = side;
      view.stream?.resize(side);
    }
    if (visible === view.visible) return;
    view.visible = visible;
    const { state } = view.status;
    // Starting and turning off go on; there is nothing to save by stopping them.
    if (state === "starting" || state === "stopping" || state === "off" || state === "failed")
      return;
    if (visible) void this.look(view);
    else this.nextStep(view);
  }

  drawn(owner: number, viewId: string, frameId: number, failed: boolean): void {
    // An answer to the picture of a view that was closed meanwhile is nothing wrong.
    const view = this.views.get(owner);
    if (view?.id === viewId) view.stream?.drawn(frameId, failed);
  }

  async input(owner: number, viewId: string, input: PhoneInput): Promise<PhoneInputResult> {
    const view = this.view(owner, viewId);
    return (await view.stream?.input(input)) ?? {};
  }

  async picture(owner: number, viewId: string): Promise<PhonePicture> {
    const { stream, device, status } = this.view(owner, viewId);
    if (!stream || !device || status.state !== "live")
      throw new Error("The phone shows no picture right now.");
    return { name: device.name, imageBase64: (await stream.picture()).toString("base64") };
  }

  async turnOff(owner: number, viewId: string): Promise<void> {
    const view = this.view(owner, viewId);
    const { device } = view;
    if (!device || device.kind === "phone")
      throw new Error("CoWork OS turns off only simulators and emulators.");
    const step = this.nextStep(view);
    this.tell(view, { state: "stopping" });
    try {
      await this.phones.turnOff(device);
      if (!step.aborted) this.tell(view, { state: "off" });
    } catch (error) {
      if (!step.aborted) void this.look(view);
      throw error;
    }
  }

  /** CoWork quits: every view ends, and so do the phones that it turned on. */
  quit(): void {
    for (const owner of this.views.keys()) this.closeWindow(owner);
    this.phones.quit();
  }

  private view(owner: number, viewId: string): View {
    const view = this.views.get(owner);
    if (!view || view.id !== viewId) throw new Error("This phone screen is no longer open.");
    return view;
  }

  private tell(view: View, status: PhoneViewStatus): void {
    if (status.state !== "failed" && status.state === view.status.state) return;
    view.status = status;
    if (this.views.get(view.owner) === view)
      this.send(view.owner, { viewId: view.id, type: "status", status });
  }

  /** Ends the picture and everything the view waited for. Answers with the new step's signal. */
  private nextStep(view: View): AbortSignal {
    view.step.abort();
    view.step = new AbortController();
    clearTimeout(view.lookAgain);
    const { stream } = view;
    view.stream = undefined;
    stream?.stop();
    return view.step.signal;
  }

  private fail(view: View, reason: PhoneFailure, detail?: string): void {
    logger.warn(`Phone screen failed (${reason}): ${detail ?? ""}`);
    this.tell(view, { state: "failed", reason, ...(detail ? { detail } : {}) });
  }

  /** Finds out how the phone is, and shows it, starts it or waits for it. */
  private async look(view: View, { start = false, wake = false } = {}): Promise<void> {
    const step = this.nextStep(view);
    const { devices, problem } = await this.phones.list();
    if (step.aborted) return;
    const device = devices.find((one) => one.id === view.deviceId);
    view.device = device ?? view.device;
    if (!device) {
      // A virtual phone leaves the list only when it was deleted; a real one was unplugged.
      if (view.deviceId.startsWith("phone:")) return this.wait(view, { state: "unplugged" });
      return this.fail(view, "start", problem ?? "It is no longer on this computer.");
    }
    if (device.state === "unauthorized" || device.state === "offline")
      return this.wait(view, { state: device.state });
    if (device.state === "off" && !start) return this.tell(view, { state: "off" });
    if (device.state === "off" || device.state === "starting") {
      this.tell(view, { state: "starting" });
      try {
        await this.phones.start(device, step);
      } catch (error) {
        if (!step.aborted) this.fail(view, "start", message(error));
        return;
      }
      if (step.aborted) return;
      this.tell(view, { state: "connecting" });
    }
    if (view.visible) await this.connect(view, { ...device, state: "on" }, step, wake);
  }

  private wait(view: View, status: PhoneViewStatus): void {
    this.tell(view, status);
    if (view.visible) view.lookAgain = setTimeout(() => void this.look(view), LOOK_AGAIN_MS);
  }

  private async connect(
    view: View,
    device: PhoneDevice,
    step: AbortSignal,
    wake: boolean,
  ): Promise<void> {
    if (view.status.state !== "live") this.tell(view, { state: "connecting" });
    try {
      const stream = await this.phones.open(
        device,
        { side: view.side, wake },
        {
          frame: (frame) => {
            if (step.aborted) return;
            this.tell(view, { state: "live" });
            this.send(view.owner, { viewId: view.id, type: "frame", frame });
          },
          ended: (end) => {
            if (!step.aborted) this.ended(view, end);
          },
        },
      );
      if (step.aborted) stream.stop();
      else view.stream = stream;
    } catch (error) {
      if (!step.aborted) this.fail(view, "viewer", message(error));
    }
  }

  private ended(view: View, end: StreamEnd): void {
    view.stream = undefined;
    if (end.kind === "off") return this.tell(view, { state: "off" });
    if (end.kind === "failed" && end.reason !== "viewer")
      return this.fail(view, end.reason, end.detail);
    // Cables wobble and simulators restart, so try again, but not forever.
    const now = Date.now();
    view.reconnects = [...view.reconnects.filter((at) => now - at < RECONNECTS_WITHIN_MS), now];
    if (view.reconnects.length <= MAX_RECONNECTS) return void this.look(view);
    this.fail(
      view,
      end.kind === "failed" ? end.reason : "stream",
      end.kind === "failed" ? end.detail : undefined,
    );
  }
}
