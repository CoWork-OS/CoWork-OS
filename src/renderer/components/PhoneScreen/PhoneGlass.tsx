import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import {
  MAX_PHONE_TEXT,
  type PhoneInput,
  type PhoneKind,
  type PhonePoint,
} from "../../../shared/phone-screen";
import { onPhone, pointIn, type PhoneShape } from "./phone-geometry";
import { phoneKey } from "./phone-keys";
import { PhoneTouches } from "./phone-touches";

/** Lines of a mouse wheel, in pixels. Trackpads send pixels already. */
const LINE_PX = 32;

/** The corners as a share of the shorter side: round on phones, nearly square on tablets. */
function cornersOf({ width, height }: PhoneShape, kind: PhoneKind | undefined): CSSProperties {
  const shorter = Math.min(width, height);
  const long = shorter / Math.max(width, height) < 0.5;
  // Simulators cut the corners out of the picture themselves, as round as the phone's glass is.
  const radius = !long ? 0.025 : kind === "simulator" ? 0.135 : 0.07;
  return {
    "--phone-ratio": width / height,
    borderRadius: `${((radius * shorter) / width) * 100}% / ${((radius * shorter) / height) * 100}%`,
  } as CSSProperties;
}

/**
 * The phone's screen. A text field without looks lies over the picture: it takes the mouse, and
 * typing, pasting and input methods work in it as in any other field.
 */
export function PhoneGlass({
  canvas,
  name,
  shape,
  live,
  kind,
  onInput,
  onNotice,
}: {
  canvas: RefObject<HTMLCanvasElement | null>;
  name: string;
  shape: PhoneShape | null;
  live: boolean;
  kind: PhoneKind | undefined;
  onInput: (input: PhoneInput) => void;
  onNotice: (text: string) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ shape, live, onInput });
  latest.current = { shape, live, onInput };
  const touches = useRef<PhoneTouches | null>(null);
  touches.current ??= new PhoneTouches((phase, points) => {
    const { shape: now, onInput: send } = latest.current;
    const orientation = now?.orientation ?? 1;
    send({ kind: "touch", phase, points: points.map((point) => onPhone(point, orientation)) });
  });

  useEffect(() => {
    const element = field.current;
    const fingers = touches.current;
    if (!element || !fingers) return;
    // React listens to the wheel without a way to keep the panel from scrolling.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (!latest.current.live) return;
      const box = element.getBoundingClientRect();
      const px = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? box.height : 1;
      fingers.wheel(
        pointIn(box, event.clientX, event.clientY),
        (event.deltaX * px) / box.width,
        (event.deltaY * px) / box.height,
      );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
      fingers.end();
    };
  }, []);

  const at = (event: React.PointerEvent): PhonePoint =>
    pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
  const lift = (event: React.PointerEvent) => touches.current?.up(at(event));

  const type = (text: string) => {
    if (!text || !live) return;
    if (text.length > MAX_PHONE_TEXT)
      onNotice(`Only the first ${MAX_PHONE_TEXT.toLocaleString("en-US")} characters were typed.`);
    onInput({ kind: "text", text: text.slice(0, MAX_PHONE_TEXT) });
  };
  /** Hands over what the field took, and empties it for what comes next. */
  const takeTyped = (element: HTMLTextAreaElement) => {
    const text = element.value;
    element.value = "";
    type(text);
  };

  return (
    <div
      className="phone-screen-glass"
      data-ready={shape ? "" : undefined}
      style={shape ? cornersOf(shape, kind) : undefined}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <textarea
        ref={field}
        aria-label={`Screen of ${name}. What you type goes to the phone. Tab leaves it.`}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        rows={1}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          // The press must not select in the field, but it does focus it.
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          if (!live) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          // Android's `input` command has only one finger.
          touches.current?.down(at(event), kind === "simulator" && event.altKey);
        }}
        onPointerMove={(event) => touches.current?.move(at(event))}
        onPointerUp={lift}
        onPointerCancel={lift}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          const key = phoneKey(event.nativeEvent);
          if (!key) return;
          // Keys that CoWork would act on too, such as Escape, are for the phone here.
          event.preventDefault();
          event.stopPropagation();
          if (live) onInput({ kind: "key", key });
        }}
        onInput={(event) => {
          if (!(event.nativeEvent as InputEvent).isComposing) takeTyped(event.currentTarget);
        }}
        onCompositionEnd={(event) => takeTyped(event.currentTarget)}
        onPaste={(event) => {
          event.preventDefault();
          const text = event.clipboardData.getData("text/plain");
          if (text) type(text);
          else onNotice("Only text can be pasted on the phone.");
        }}
        onDrop={(event) => event.preventDefault()}
      />
    </div>
  );
}
