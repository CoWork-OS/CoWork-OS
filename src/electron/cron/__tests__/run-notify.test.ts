import { describe, expect, it } from "vitest";
import { shouldNotifyCronRun } from "../run-notify";

describe("notifications for a finished scheduled run", () => {
  it("notifies every run by default", () => {
    for (const status of ["ok", "error", "skipped", "needs_user_action"]) {
      expect(shouldNotifyCronRun(undefined, status)).toBe(true);
      expect(shouldNotifyCronRun("all", status)).toBe(true);
    }
  });

  it("with 'attention', notifies only a run that isn't a plain success or a skip", () => {
    expect(shouldNotifyCronRun("attention", "ok")).toBe(false);
    expect(shouldNotifyCronRun("attention", "skipped")).toBe(false);
    for (const status of [
      "error",
      "timeout",
      "partial_success",
      "needs_user_action",
      "cancelled",
    ]) {
      expect(shouldNotifyCronRun("attention", status)).toBe(true);
    }
  });

  it("with 'none', never notifies", () => {
    expect(shouldNotifyCronRun("none", "error")).toBe(false);
    expect(shouldNotifyCronRun("none", "ok")).toBe(false);
  });
});
