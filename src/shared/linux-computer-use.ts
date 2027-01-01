/**
 * What computer use can do on this Linux desktop:
 * - `ready`: everything works, in an X11 session.
 * - `limited`: a Wayland session, where only controls an app exposes for accessibility work.
 * - `missing`: something has to be installed or turned on first; `fix` says what.
 * - `unavailable`: not possible in this session.
 */
export type LinuxDesktopStateKind = "ready" | "limited" | "missing" | "unavailable";

export interface LinuxDesktopState {
  kind: LinuxDesktopStateKind;
  session: "x11" | "wayland" | "none";
  title: string;
  detail: string;
  /** What the person can do about it. */
  fix?: string;
}
