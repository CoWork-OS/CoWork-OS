/** Turns what the session and the driver report into one state a person can act on. */

import type { LinuxDesktopState } from "../../../shared/linux-computer-use";
import type { LinuxDriverFileError } from "./driver-binary";

export interface DriverCheck {
  name: string;
  status: string;
  message?: string;
}

const SIGN_IN_X11 =
  'For full control, sign out and choose an X11 (or "Xorg") session on the sign-in screen, if your Linux offers one.';

export const WAYLAND_LIMIT =
  "In this Wayland session CoWork OS can use only the buttons, menus and text fields that an app offers to accessibility tools. It can't press keys, scroll, drag, right-click or click anywhere else.";

export function linuxSession(env: NodeJS.ProcessEnv = process.env): LinuxDesktopState["session"] {
  // An X11 sign-in can still carry WAYLAND_DISPLAY from an earlier Wayland one.
  if (env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE?.trim().toLowerCase() !== "x11") return "wayland";
  return env.DISPLAY ? "x11" : "none";
}

export function driverFileState(
  session: LinuxDesktopState["session"],
  error: LinuxDriverFileError,
): LinuxDesktopState {
  return error.problem === "unsupported"
    ? {
        kind: "unavailable",
        session,
        title: "Not available on this computer",
        detail: error.message,
      }
    : {
        kind: "missing",
        session,
        title: "Part of CoWork OS is missing",
        detail: error.message,
        fix: "Install CoWork OS again from its .deb or .rpm package.",
      };
}

export const NO_DESKTOP: LinuxDesktopState = {
  kind: "unavailable",
  session: "none",
  title: "No desktop here",
  detail:
    "CoWork OS is running without a desktop, for example over a remote connection, so there are no apps to control.",
};

/**
 * Whether the driver can take a picture of one window. On Wayland its check also passes when only
 * the desktop portal or X11 is left, and those show the whole screen. That is what GNOME and KDE
 * offer. A passed `wayland_backend` means that the desktop has a helper that knows its windows.
 */
function canPictureWindows(session: "x11" | "wayland", checks: DriverCheck[]): boolean {
  const passed = (name: string) => checks.find((c) => c.name === name && c.status === "pass");
  const capture = passed("screen_capture_capability");
  if (!capture || session === "x11") return Boolean(capture);
  return !capture.message?.includes("xdg-desktop-portal") || Boolean(passed("wayland_backend"));
}

export function describeLinuxDesktop(
  session: "x11" | "wayland",
  checks: DriverCheck[],
): LinuxDesktopState {
  const passed = (name: string) => checks.some((c) => c.name === name && c.status === "pass");
  if (!canPictureWindows(session, checks)) {
    return session === "wayland"
      ? {
          kind: "unavailable",
          session,
          title: "Not possible in this Wayland session",
          detail:
            "This desktop doesn't let other programs take pictures of a window, so CoWork OS can't see the apps it would control.",
          fix: SIGN_IN_X11,
        }
      : {
          kind: "unavailable",
          session,
          title: "The display can't be reached",
          detail: "CoWork OS can't read the screen of this X11 session.",
          fix: "Start CoWork OS from the app menu of the desktop you are signed in to.",
        };
  }
  if (!passed("ax_capability")) {
    return {
      kind: "missing",
      session,
      title: "The accessibility service isn't running",
      detail:
        "CoWork OS reads buttons and text fields through the desktop's accessibility service (AT-SPI), and it doesn't answer.",
      fix: "Install the at-spi2-core package, then sign out and in again.",
    };
  }
  return session === "wayland"
    ? {
        kind: "limited",
        session,
        title: "Works with limits (Wayland)",
        detail: WAYLAND_LIMIT,
        fix: SIGN_IN_X11,
      }
    : {
        kind: "ready",
        session,
        title: "Ready",
        detail:
          "CoWork OS can use the apps on this desktop. It asks you before the first use of each app.",
      };
}

/** One message for the agent, which passes it on to the person. */
export function linuxDesktopProblem(state: LinuxDesktopState): string | null {
  if (state.kind === "ready" || state.kind === "limited") return null;
  return `Computer use is not available on this Linux desktop. ${state.detail}${
    state.fix ? ` Tell the person: ${state.fix}` : ""
  }`;
}
