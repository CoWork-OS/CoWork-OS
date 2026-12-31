import {
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  House,
  ImagePlus,
  RotateCwSquare,
  Smartphone,
  Square,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PhoneButton, PhoneDevice, PhoneInput } from "../../../shared/phone-screen";
import { usePageVisible } from "../../hooks/usePageVisible";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { windowCaptureFileStem } from "../../utils/window-capture";
import type { PendingAttachment } from "../MainContent/attachments";
import { PhoneChooser, phoneHint } from "./PhoneChooser";
import { PhoneGlass } from "./PhoneGlass";
import { sideFor } from "./phone-geometry";
import { PhoneMenu } from "./PhoneMenu";
import { PhoneMessage, phoneMessage } from "./PhoneMessage";
import { lastPhone, rememberPhone, usePhoneList } from "./use-phone-list";
import { usePhoneView, type PhoneChoice } from "./use-phone-view";
import "./phone-screen.css";

const NOTICE_MS = 6_000;

/** Beside the session: a phone's live screen, to look at and to use. */
export function PhoneScreenPanel({
  workspaceId,
  onClose,
  onPicture,
}: {
  workspaceId: string;
  onClose: () => void;
  /** Puts a picture into the session's message box. */
  onPicture: (attachment: PendingAttachment) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageVisible = usePageVisible();
  const [choice, setChoice] = useState<PhoneChoice | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const list = usePhoneList(pageVisible && (!choice || menuOpen));
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const [side, setSide] = useState(1_200);
  const view = usePhoneView(choice, canvas, { visible: pageVisible, side });
  const { shape, status } = view;
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const live = status.state === "live";

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  // It was about a screen that is gone, and would cover what is wrong now.
  useEffect(() => {
    if (!live) setNotice("");
  }, [live]);

  const choose = useCallback(
    (device: PhoneDevice, start = device.state === "off") => {
      // What was clicked goes away, and the focus would go with it.
      panel.current?.focus({ preventScroll: true });
      setNotice("");
      setChoice({ device, start });
      rememberPhone(workspaceId, device.id);
    },
    [workspaceId],
  );

  // The last phone of this project comes back by itself, unless that means turning it on.
  const cameBack = useRef(false);
  useEffect(() => {
    if (!list || cameBack.current) return;
    cameBack.current = true;
    const last = list.devices.find((device) => device.id === lastPhone(workspaceId));
    if (last?.state === "on" && !choice) choose(last);
  }, [list, choice, choose, workspaceId]);

  // The focus goes in with the panel, and on to the first thing that can be used.
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  const firstThing = !choice ? !!list : live && !!shape;
  useEffect(() => {
    if (!firstThing || document.activeElement !== panel.current) return;
    panel.current
      ?.querySelector<HTMLElement>(".phone-screen-chooser button, .phone-screen-glass textarea")
      ?.focus({ preventScroll: true });
  }, [firstThing]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSpace({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!space.width || !space.height) return;
    // Not at every step while the panel is being resized.
    const timer = setTimeout(() => setSide(sideFor(space, shape, window.devicePixelRatio)), 200);
    return () => clearTimeout(timer);
  }, [space, shape]);

  const send = (input: PhoneInput) =>
    void view.input(input).then(
      ({ skipped }) => {
        if (skipped) setNotice(`Android can't take these characters from a computer: ${skipped}`);
      },
      // The status says what is wrong with the phone.
      () => {},
    );
  const press = (button: PhoneButton) => send({ kind: "button", button });

  const device = choice?.device;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const addPicture = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { name, imageBase64 } = await view.picture();
      if (!mounted.current) return;
      onPicture({
        id: `phone-screen-${Date.now()}`,
        name: `${windowCaptureFileStem({ appName: name, windowTitle: "" })}.png`,
        size: Math.floor((imageBase64.length * 3) / 4),
        mimeType: "image/png",
        dataBase64: imageBase64,
      });
    } catch (error) {
      setNotice(ipcErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const turnOff = () =>
    void view.turnOff().catch((error: unknown) => setNotice(ipcErrorMessage(error)));

  const message = device ? phoneMessage(status, device) : null;
  const virtual = device?.kind === "simulator" || device?.kind === "emulator";
  const tool = (label: string, icon: ReactNode, onClick: () => void, disabled = !live) => (
    <button
      type="button"
      className="phone-screen-icon"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  return (
    <aside ref={panel} className="phone-screen-panel" aria-label="Phone screen" tabIndex={-1}>
      <header className="phone-screen-header">
        {device ? (
          <PhoneMenu
            label={`${device.name}. Choose another phone`}
            className="phone-screen-name"
            align="start"
            onOpenChange={setMenuOpen}
            items={(list?.devices ?? [device]).map((one) => ({
              id: one.id,
              label: one.name,
              detail: one.detail,
              hint: one.id === device.id ? undefined : phoneHint(one),
              chosen: one.id === device.id,
              onSelect: () => {
                if (one.id !== device.id) choose(one);
              },
            }))}
          >
            <Smartphone size={16} aria-hidden="true" />
            <span>{device.name}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </PhoneMenu>
        ) : (
          <h2>
            <Smartphone size={16} aria-hidden="true" />
            <span>Phone screen</span>
          </h2>
        )}
        <div className="phone-screen-tools">
          {device && (
            <>
              {tool(
                "Add picture to message",
                <ImagePlus size={16} aria-hidden="true" />,
                () => void addPicture(),
                !live || busy,
              )}
              {tool("Home", <House size={16} aria-hidden="true" />, () => press("home"))}
              {device.kind !== "simulator" && (
                <>
                  {tool("Back", <ChevronLeft size={17} aria-hidden="true" />, () => press("back"))}
                  {tool("Recent apps", <Square size={14} aria-hidden="true" />, () =>
                    press("recents"),
                  )}
                </>
              )}
              {virtual &&
                tool("Turn", <RotateCwSquare size={16} aria-hidden="true" />, () => press("turn"))}
              {live && (
                <PhoneMenu
                  label="More"
                  className="phone-screen-icon"
                  align="end"
                  items={[
                    { id: "lock", label: "Lock", onSelect: () => press("lock") },
                    ...(virtual ? [{ id: "off", label: "Turn off", onSelect: turnOff }] : []),
                  ]}
                >
                  <Ellipsis size={16} aria-hidden="true" />
                </PhoneMenu>
              )}
            </>
          )}
          {tool("Close phone screen", <X size={16} aria-hidden="true" />, onClose, false)}
        </div>
      </header>
      <div className="phone-screen-body">
        {!device && <PhoneChooser list={list} onChoose={choose} />}
        {/* The canvas stays, and shows the last picture while the phone connects again. */}
        <div ref={stage} className="phone-screen-stage" hidden={!device} data-state={status.state}>
          <PhoneGlass
            canvas={canvas}
            name={device?.name ?? "the phone"}
            shape={shape}
            live={live}
            kind={device?.kind}
            onInput={send}
            onNotice={setNotice}
          />
        </div>
        {device && message && (
          <PhoneMessage message={message} onAction={() => choose(device, true)} />
        )}
        <p className="phone-screen-notice" role="status">
          {notice}
        </p>
      </div>
    </aside>
  );
}
