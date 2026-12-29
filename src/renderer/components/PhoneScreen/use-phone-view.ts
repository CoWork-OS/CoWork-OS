import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type {
  PhoneDevice,
  PhoneInput,
  PhoneInputResult,
  PhonePicture,
  PhoneViewStatus,
} from "../../../shared/phone-screen";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { FramePainter } from "./frame-painter";
import type { PhoneShape } from "./phone-geometry";

/** A phone the person chose. Every new object is a new try. */
export interface PhoneChoice {
  device: PhoneDevice;
  /** Turns it on when it is off. */
  start: boolean;
}

export interface PhoneView {
  status: PhoneViewStatus;
  /** Null until the first picture is here. */
  shape: PhoneShape | null;
  input: (input: PhoneInput) => Promise<PhoneInputResult>;
  picture: () => Promise<PhonePicture>;
  turnOff: () => Promise<void>;
}

/** The chosen phone's picture on `canvas`, and the way to it. The last choice is the only view. */
export function usePhoneView(
  choice: PhoneChoice | null,
  canvas: RefObject<HTMLCanvasElement | null>,
  { visible, side }: { visible: boolean; side: number },
): PhoneView {
  const [status, setStatus] = useState<PhoneViewStatus>({ state: "connecting" });
  const [shape, setShape] = useState<PhoneShape | null>(null);
  const viewId = useRef("");
  const wanted = useRef({ visible, side });
  wanted.current = { visible, side };

  useEffect(() => {
    if (!choice) return;
    const id = crypto.randomUUID();
    viewId.current = id;
    setStatus({ state: "connecting" });
    setShape(null);
    const api = window.electronAPI.phoneScreen;
    const painter = new FramePainter({
      canvas: () => canvas.current,
      // The view may be closed by now, and then nobody waits for this.
      onDrawn: (frameId, failed) => void api.drawn(id, frameId, failed).catch(() => {}),
      onShape: setShape,
    });
    const stopListening = api.onEvent((event) => {
      if (event.viewId !== id) return;
      if (event.type === "frame") painter.paint(event.frame);
      else setStatus(event.status);
    });
    const { visible: shown, side: longerSide } = wanted.current;
    api
      .open({ viewId: id, deviceId: choice.device.id, start: choice.start, side: longerSide })
      .then(() => (shown ? undefined : api.show(id, false)))
      .catch((error: unknown) =>
        setStatus({ state: "failed", reason: "start", detail: ipcErrorMessage(error) }),
      );
    return () => {
      viewId.current = "";
      stopListening();
      painter.close();
      void api.close(id).catch(() => {});
    };
  }, [choice, canvas]);

  useEffect(() => {
    if (!viewId.current) return;
    void window.electronAPI.phoneScreen.show(viewId.current, visible, side).catch(() => {});
  }, [visible, side]);

  const input = useCallback(
    (value: PhoneInput) => window.electronAPI.phoneScreen.input(viewId.current, value),
    [],
  );
  const picture = useCallback(() => window.electronAPI.phoneScreen.picture(viewId.current), []);
  const turnOff = useCallback(() => window.electronAPI.phoneScreen.turnOff(viewId.current), []);
  return { status, shape, input, picture, turnOff };
}
