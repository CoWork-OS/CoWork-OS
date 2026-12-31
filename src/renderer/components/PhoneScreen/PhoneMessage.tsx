import type { PhoneDevice, PhoneViewStatus } from "../../../shared/phone-screen";

interface Message {
  title: string;
  text?: string;
  /** What a tool said, for people who know it. */
  detail?: string;
  /** Goes on by itself. */
  working?: boolean;
  action?: string;
}

/** What to say while a phone shows no picture. Null while it does. */
export function phoneMessage(status: PhoneViewStatus, device: PhoneDevice): Message | null {
  switch (status.state) {
    case "live":
      return null;
    case "connecting":
      return { title: "Connecting…", working: true };
    case "starting":
      return {
        title: `Starting ${device.name}…`,
        text: "The first start can take a few minutes.",
        working: true,
      };
    case "stopping":
      return { title: `Turning off ${device.name}…`, working: true };
    case "off":
      return { title: `${device.name} is off`, action: "Start" };
    case "unplugged":
      return {
        title: `${device.name} is not connected`,
        text: "Plug it in again. Its screen comes back by itself.",
      };
    case "unauthorized":
      return {
        title: "Allow USB debugging on the phone",
        text: "Unlock the phone and tap Allow. Its screen then appears here.",
      };
    case "offline":
      return {
        title: `${device.name} doesn't answer`,
        text: "Unlock it, or unplug it and plug it in again.",
      };
    case "failed":
      return failure(status, device);
  }
}

function failure(
  { reason, detail }: Extract<PhoneViewStatus, { state: "failed" }>,
  device: PhoneDevice,
): Message {
  switch (reason) {
    case "unsupported_xcode":
      return {
        title: "This Xcode version is not supported",
        text: "CoWork OS can't show simulators with it. They still work in Apple's Simulator app.",
        detail,
        action: "Try again",
      };
    case "start":
      return { title: `${device.name} did not start`, detail, action: "Try again" };
    case "viewer":
      return { title: "The simulator's screen can't be shown", detail, action: "Try again" };
    case "stream":
      return { title: "The phone sends no picture", detail, action: "Try again" };
  }
}

export function PhoneMessage({
  message: { title, text, detail, working, action },
  onAction,
}: {
  message: Message;
  onAction: () => void;
}) {
  return (
    <div className="phone-screen-message">
      <div role="status">
        <h3 className={working ? "work-sweep" : undefined}>{title}</h3>
        {text && <p>{text}</p>}
        {detail && <small>{detail}</small>}
      </div>
      {action && (
        <button type="button" className="phone-screen-action" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}
