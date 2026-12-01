/**
 * The microphone the person picked for CoWork (Settings > Voice), used by every place that
 * records: the message box, dictation into other apps, voice tasks and the meeting recorder.
 *
 * It is saved by its name, not its device id: the recording windows each have their own browser
 * session, and a device's id is only promised to stay the same within one origin and session,
 * while its name is the same everywhere.
 * When the picked microphone isn't connected, recording uses the system default.
 */

/** Longest microphone name kept. */
export const MICROPHONE_LABEL_MAX = 200;

/** Device ids that stand for whichever microphone the system picks, not a microphone. */
const ALIAS_DEVICE_IDS = new Set(["default", "communications"]);

/**
 * A saved microphone name, or undefined for the system default: text only, no control,
 * format or line separator characters, trimmed and capped.
 */
export function normalizeMicrophoneLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const label = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .trim()
    .slice(0, MICROPHONE_LABEL_MAX)
    .trim();
  return label || undefined;
}

export interface MicrophoneDeviceInfo {
  deviceId: string;
  kind: string;
  label: string;
}

/** The microphones a page can list, by name: real devices only, each name once, in order. */
export function listMicrophoneLabels(devices: readonly MicrophoneDeviceInfo[]): {
  labels: string[];
  /** Some microphones are listed without names: the page hasn't been allowed the microphone yet. */
  namesHidden: boolean;
} {
  const labels: string[] = [];
  let namesHidden = false;
  for (const device of devices) {
    if (device.kind !== "audioinput" || ALIAS_DEVICE_IDS.has(device.deviceId)) continue;
    const label = normalizeMicrophoneLabel(device.label);
    if (!label) {
      namesHidden = true;
      continue;
    }
    if (!labels.includes(label)) labels.push(label);
  }
  return { labels, namesHidden };
}

/** The device id of the microphone with this name in this page, if it is connected. */
export function microphoneDeviceIdFor(
  devices: readonly MicrophoneDeviceInfo[],
  label: string | undefined,
): string | undefined {
  const wanted = normalizeMicrophoneLabel(label);
  if (!wanted) return undefined;
  const match = devices.find(
    (device) =>
      device.kind === "audioinput" &&
      !ALIAS_DEVICE_IDS.has(device.deviceId) &&
      Boolean(device.deviceId) &&
      normalizeMicrophoneLabel(device.label) === wanted,
  );
  return match?.deviceId;
}

/** The parts of a media stream used here (this module also builds where there is no DOM). */
interface MicrophoneStreamLike {
  getTracks(): { stop(): void }[];
  getAudioTracks(): { label: string }[];
}

interface MediaDevicesLike<S extends MicrophoneStreamLike> {
  getUserMedia(constraints: { audio: Record<string, unknown> }): Promise<S>;
  enumerateDevices(): Promise<MicrophoneDeviceInfo[]>;
}

function stopStream(stream: MicrophoneStreamLike): void {
  for (const track of stream.getTracks()) track.stop();
}

/**
 * Opens the picked microphone, or the system default when none is picked or it isn't
 * connected. Names are hidden until a page is allowed the microphone, so when the picked one
 * can't be found yet this opens the default, looks again, and switches if it is there.
 */
export async function openPreferredMicrophone<S extends MicrophoneStreamLike>(
  mediaDevices: MediaDevicesLike<S>,
  audio: Record<string, unknown>,
  preferredLabel: string | undefined,
): Promise<S> {
  const preferred = normalizeMicrophoneLabel(preferredLabel);
  const open = (deviceId?: string) =>
    mediaDevices.getUserMedia({
      audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio,
    });
  if (!preferred) return open();
  const find = async () => {
    try {
      return microphoneDeviceIdFor(await mediaDevices.enumerateDevices(), preferred);
    } catch {
      return undefined;
    }
  };
  const known = await find();
  if (known) {
    try {
      return await open(known);
    } catch (error) {
      // Unplugged since it was listed, or busy: the default still works.
      const name = (error as { name?: string } | null)?.name;
      if (
        name !== "OverconstrainedError" &&
        name !== "NotFoundError" &&
        name !== "NotReadableError"
      ) {
        throw error;
      }
      return open();
    }
  }
  const fallback = await open();
  if (normalizeMicrophoneLabel(fallback.getAudioTracks()[0]?.label) === preferred) return fallback;
  const found = await find();
  if (!found) return fallback;
  try {
    const chosen = await open(found);
    stopStream(fallback);
    return chosen;
  } catch {
    return fallback;
  }
}

/**
 * The same as openPreferredMicrophone, as plain script for the recording pages main serves
 * itself (the dictation pill and the meeting recorder), which can't import modules. It defines
 * `openPreferredMicrophone(audio, preferredLabel)`; the label it gets is already normalized.
 * Kept in step with the function above by the tests, which run both on the same cases.
 */
export const OPEN_PREFERRED_MICROPHONE_SCRIPT = String.raw`
async function openPreferredMicrophone(audio, preferred) {
  const aliases = ["default", "communications"];
  const clean = (value) =>
    String(value || "")
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
      .trim()
      .slice(0, 200)
      .trim();
  const open = (deviceId) =>
    navigator.mediaDevices.getUserMedia({
      audio: deviceId ? Object.assign({}, audio, { deviceId: { exact: deviceId } }) : audio,
    });
  if (typeof preferred !== "string" || !preferred) return open();
  const find = async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const match = devices.find(
        (device) =>
          device.kind === "audioinput" &&
          aliases.indexOf(device.deviceId) < 0 &&
          Boolean(device.deviceId) &&
          clean(device.label) === preferred,
      );
      return match ? match.deviceId : undefined;
    } catch (error) {
      return undefined;
    }
  };
  const known = await find();
  if (known) {
    try {
      return await open(known);
    } catch (error) {
      const name = error && error.name;
      if (name !== "OverconstrainedError" && name !== "NotFoundError" && name !== "NotReadableError") {
        throw error;
      }
      return open();
    }
  }
  const fallback = await open();
  const first = fallback.getAudioTracks()[0];
  if (first && clean(first.label) === preferred) return fallback;
  const found = await find();
  if (!found) return fallback;
  try {
    const chosen = await open(found);
    fallback.getTracks().forEach((track) => track.stop());
    return chosen;
  } catch (error) {
    return fallback;
  }
}
`;
