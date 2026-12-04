import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildWebPickerCommand,
  parseWebPickerReply,
  type PickedWebElement,
} from "../../shared/web-element-picker";

export type WebElementPickerState = "idle" | "picking" | "picked";

function newNonce(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

/**
 * Drives the click-to-edit picker inside a preview frame: start asks the page's picker to
 * outline and report the element the person clicks; only replies from that frame, for this
 * pick, are taken.
 */
export function useWebElementPicker(frameRef: React.RefObject<HTMLIFrameElement | null>) {
  const [state, setState] = useState<WebElementPickerState>("idle");
  const [element, setElement] = useState<PickedWebElement | null>(null);
  const nonceRef = useRef("");

  const post = useCallback(
    (type: "start" | "stop") => {
      try {
        frameRef.current?.contentWindow?.postMessage(
          buildWebPickerCommand(type, nonceRef.current),
          "*",
        );
      } catch {
        // The frame went away; nothing to stop.
      }
    },
    [frameRef],
  );

  const start = useCallback(() => {
    nonceRef.current = newNonce();
    setElement(null);
    setState("picking");
    post("start");
    frameRef.current?.focus();
  }, [frameRef, post]);

  const reset = useCallback(() => {
    if (nonceRef.current) post("stop");
    nonceRef.current = "";
    setElement(null);
    setState("idle");
  }, [post]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const reply = parseWebPickerReply(event.data, nonceRef.current);
      if (!reply) return;
      if (reply.type === "cancelled") {
        nonceRef.current = "";
        setState("idle");
        return;
      }
      // One pick per start: the page saw the code, so a later "pick" for it is not taken.
      nonceRef.current = "";
      setElement(reply.element);
      setState("picked");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameRef]);

  // Escape in the app (outside the frame) cancels picking too.
  useEffect(() => {
    if (state !== "picking") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        reset();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reset, state]);

  return { state, element, start, reset };
}
