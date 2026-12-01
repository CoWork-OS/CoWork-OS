import type { CronRunNotify } from "./types";

/**
 * Whether a finished scheduled run shows a notification, by the automation's setting: every run
 * (the default), only one that needs attention (anything but a plain success or a skipped run),
 * or never.
 */
export function shouldNotifyCronRun(notify: CronRunNotify | undefined, status: string | undefined) {
  if (notify === "none") return false;
  if (notify === "attention") return status !== "ok" && status !== "skipped";
  return true;
}
