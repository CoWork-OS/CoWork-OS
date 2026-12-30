import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PhoneDevice, PhoneViewStatus } from "../../../../shared/phone-screen";
import { PhoneChooser } from "../PhoneChooser";
import { PhoneMessage, phoneMessage } from "../PhoneMessage";
import { PhoneScreenPanel } from "../PhoneScreenPanel";

const device: PhoneDevice = {
  id: "phone:R58M",
  name: "Kitchen phone",
  detail: "Android 14",
  kind: "phone",
  state: "on",
};
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const say = (status: PhoneViewStatus) => {
  const message = phoneMessage(status, device);
  return (
    message && words(renderToStaticMarkup(<PhoneMessage message={message} onAction={vi.fn()} />))
  );
};

describe("what the panel says", () => {
  it.each<[PhoneViewStatus, string | null]>([
    [{ state: "live" }, null],
    [{ state: "connecting" }, "Connecting…"],
    [{ state: "starting" }, "Starting Kitchen phone… The first start can take a few minutes."],
    [{ state: "stopping" }, "Turning off Kitchen phone…"],
    [{ state: "off" }, "Kitchen phone is off Start"],
    [
      { state: "unplugged" },
      "Kitchen phone is not connected Plug it in again. Its screen comes back by itself.",
    ],
    [
      { state: "unauthorized" },
      "Allow USB debugging on the phone Unlock the phone and tap Allow. Its screen then appears here.",
    ],
    [
      { state: "offline" },
      "Kitchen phone doesn&#x27;t answer Unlock it, or unplug it and plug it in again.",
    ],
    [
      { state: "failed", reason: "start", detail: "Not enough space" },
      "Kitchen phone did not start Not enough space Try again",
    ],
    [{ state: "failed", reason: "stream" }, "The phone sends no picture Try again"],
    [
      { state: "failed", reason: "viewer", detail: "It crashed." },
      "The simulator&#x27;s screen can&#x27;t be shown It crashed. Try again",
    ],
  ])("%j", (status, expected) => {
    expect(say(status)).toBe(expected);
  });

  it("names the Xcode problem, and what still works", () => {
    const text = say({
      state: "failed",
      reason: "unsupported_xcode",
      detail: "SimScreen is missing",
    });
    expect(text).toContain("This Xcode version is not supported");
    expect(text).toContain("Simulator app");
    expect(text).toContain("SimScreen is missing");
  });
});

describe("the list of phones", () => {
  const show = (devices: PhoneDevice[], problem?: string) =>
    words(renderToStaticMarkup(<PhoneChooser list={{ devices, problem }} onChoose={vi.fn()} />));

  it("says what choosing each one does", () => {
    expect(
      show([
        device,
        { ...device, id: "phone:2", name: "Old phone", state: "unauthorized" },
        { ...device, id: "emulator:x", name: "Pixel 9", detail: "Android emulator", state: "off" },
      ]),
    ).toBe(
      "Choose a phone Kitchen phone Android 14 On Old phone Android 14 Not allowed yet Pixel 9 Android emulator Start",
    );
  });

  it("says how to get one when there is none, and what did not answer", () => {
    const text = show([], "Android&s adb did not answer.");
    expect(text).toContain("No phones found");
    expect(text).toContain("did not answer.");
    expect(renderToStaticMarkup(<PhoneChooser list={null} onChoose={vi.fn()} />)).toContain(
      "Looking for phones…",
    );
  });
});

it("opens with its name, a way out and no tools for a phone that isn't there", () => {
  const html = renderToStaticMarkup(
    <PhoneScreenPanel workspaceId="w" onClose={vi.fn()} onPicture={vi.fn()} />,
  );
  expect(html).toContain('aria-label="Phone screen"');
  expect(html).toContain('aria-label="Close phone screen"');
  expect(html).not.toContain("Add picture to message");
});
