/** A live phone screen beside a session: iPhone and iPad simulators, Android phones and emulators. */
export const PHONE_SCREEN_CHANNELS = {
  AVAILABLE: "phoneScreen:available",
  LIST: "phoneScreen:list",
  OPEN: "phoneScreen:open",
  CLOSE: "phoneScreen:close",
  SHOW: "phoneScreen:show",
  DRAWN: "phoneScreen:drawn",
  INPUT: "phoneScreen:input",
  PICTURE: "phoneScreen:picture",
  TURN_OFF: "phoneScreen:turnOff",
  EVENT: "phoneScreen:event",
} as const;

export type PhoneKind = "simulator" | "emulator" | "phone";

export interface PhoneDevice {
  /** Stays the same while the phone is off, on and in the next session. */
  id: string;
  name: string;
  /** For example "iOS 27.2 simulator". */
  detail: string;
  kind: PhoneKind;
  state: PhoneDeviceState;
}

export type PhoneDeviceState =
  | "on"
  | "off"
  | "starting"
  /** Android asks on its screen whether this computer may connect. */
  | "unauthorized"
  /** Plugged in, but it doesn't answer. */
  | "offline";

export interface PhoneList {
  devices: PhoneDevice[];
  /** Set when a tool didn't answer, so the list may be incomplete. */
  problem?: string;
}

export type PhoneFailure =
  /** Xcode's private parts that this view needs are not there. */
  | "unsupported_xcode"
  /** The view of the simulator could not be built or stopped. */
  | "viewer"
  /** The phone did not start. */
  | "start"
  /** The phone is on, but sends no picture. */
  | "stream";

export type PhoneViewStatus =
  | {
      state:
        | "starting"
        | "connecting"
        | "live"
        | "stopping"
        | "off"
        | "unplugged"
        | "unauthorized"
        | "offline";
    }
  | { state: "failed"; reason: PhoneFailure; detail?: string };

/**
 * How the app on the phone stands on its screen, in the simulator's numbers: 1 upright, 2 upside
 * down, 3 and 4 on its side. A simulator sends its picture the way the phone is held, so 3 and 4
 * have to be turned to be read. Android turns its picture itself and is always 1.
 */
export type PhoneOrientation = 1 | 2 | 3 | 4;

export type PhoneFrame = { id: number; data: Uint8Array } & (
  | { kind: "jpeg"; orientation: PhoneOrientation }
  | {
      kind: "h264";
      /** Can be shown without the frames before it. */
      key: boolean;
      /** Set where a recording begins: it needs a new decoder, for this codec. */
      codec?: string;
    }
);

export type PhoneViewEvent = { viewId: string } & (
  | { type: "status"; status: PhoneViewStatus }
  | { type: "frame"; frame: PhoneFrame }
);

/** From 0 to 1, from the left and the top of the phone as it is held. */
export type PhonePoint = [x: number, y: number];

export const PHONE_KEYS = [
  "enter",
  "backspace",
  "delete",
  "escape",
  "up",
  "down",
  "left",
  "right",
  "home",
  "end",
  "pageup",
  "pagedown",
] as const;
export type PhoneKey = (typeof PHONE_KEYS)[number];

export const PHONE_BUTTONS = ["home", "back", "recents", "lock", "turn"] as const;
export type PhoneButton = (typeof PHONE_BUTTONS)[number];

export type PhoneInput =
  /** Two points are two fingers, for simulators only. */
  | { kind: "touch"; phase: "down" | "move" | "up"; points: PhonePoint[] }
  | { kind: "text"; text: string }
  | { kind: "key"; key: PhoneKey }
  | { kind: "button"; button: PhoneButton };

export type PhoneInputResult = {
  /** Characters this phone can't take from a computer. The rest was typed. */
  skipped?: string;
};

export interface PhonePicture {
  name: string;
  imageBase64: string;
}

export interface OpenPhone {
  /** Chosen by the window, so that it knows the first event as its own. */
  viewId: string;
  deviceId: string;
  /** Turns the phone on first when it is off. */
  start: boolean;
  /** The longer side of the picture in the panel, in real pixels. */
  side: number;
}

/** What the longer side of the picture may be, in pixels. */
export const PHONE_SIDE = { min: 400, max: 2600 } as const;
/** The most text that one paste sends. */
export const MAX_PHONE_TEXT = 5_000;

/** `window.electronAPI.phoneScreen`. The browser version of the app has none. */
export interface PhoneScreenApi {
  /** Whether this computer has Xcode's simulators or Android's `adb`. */
  available: () => Promise<boolean>;
  list: () => Promise<PhoneList>;
  /** Shows a phone in this window, in place of the one shown before. */
  open: (request: OpenPhone) => Promise<void>;
  close: (viewId: string) => Promise<void>;
  /** Hidden views cost nothing: the picture stops until the view shows again. */
  show: (viewId: string, visible: boolean, side?: number) => Promise<void>;
  /** The next picture waits for this. `failed` asks for a fresh start of the picture. */
  drawn: (viewId: string, frameId: number, failed?: boolean) => Promise<void>;
  input: (viewId: string, input: PhoneInput) => Promise<PhoneInputResult>;
  /** The whole screen as a PNG in full size. */
  picture: (viewId: string) => Promise<PhonePicture>;
  turnOff: (viewId: string) => Promise<void>;
  onEvent: (listener: (event: PhoneViewEvent) => void) => () => void;
}
