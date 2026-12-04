import { constants } from "node:os";
import { describe, expect, it } from "vitest";
import { classifyStepFailure, isUserActionReason } from "../failure-reason";

describe("step failure reason", () => {
  it.each([
    [{ reasonCode: "approval_denied" }, "approval_denied", true],
    [{ code: "EAUTH" }, "auth_required", true],
    [{ code: "INTEGRATION_DISCONNECTED" }, "integration_disconnected", true],
    [{ code: "ACCESS_PROFILE_DENIED" }, "access_profile_denied", true],
    [{ cause: { code: "EACCES" } }, "local_io", false],
    [{ errno: -constants.errno.ENAMETOOLONG }, "local_io", false],
    [{ response: { status: 429 } }, "rate_limited", false],
    [{ $metadata: { httpStatusCode: 429 } }, "rate_limited", false],
    [{ statusCode: 402 }, "quota_exhausted", false],
    [{ status: 429, code: "insufficient_quota" }, "quota_exhausted", false],
    [{ status: 429, error: { code: "insufficient_quota" } }, "quota_exhausted", false],
    [{ status: 429, cause: { code: "insufficient_quota" } }, "quota_exhausted", false],
    [
      { status: 429, cause: { code: "UNKNOWN" }, error: { code: "insufficient_quota" } },
      "quota_exhausted",
      false,
    ],
    [{ status: 429, cause: { code: "EACCES" } }, "local_io", false],
    [{ status: 429, cause: { code: "ACCESS_PROFILE_DENIED" } }, "access_profile_denied", true],
    [{ errno: -constants.errno.EINPROGRESS }, "untyped", false],
    [{ status: 403 }, "untyped", false],
  ] as const)(
    "classifies structured evidence %j without English message text",
    (error, code, pause) => {
      const actual = classifyStepFailure("操作を完了できませんでした", { error });
      expect(actual).toBe(code);
      expect(isUserActionReason(actual)).toBe(pause);
    },
  );

  it.each([
    ["Falló EACCES al abrir el archivo", "local_io"],
    ["Fehler: HTTP 429.", "rate_limited"],
    ["エラー: status 432.", "quota_exhausted"],
    ["请求失败: INSUFFICIENT_QUOTA", "quota_exhausted"],
    ["HTTP 429 Too Many Requests", "rate_limited"],
    ["Rate limit exceeded, user approval required before retry", "rate_limited"],
    ["You exceeded your current quota", "quota_exhausted"],
    ["HTTP status 429: You exceeded your current quota", "quota_exhausted"],
    ["HTTP 429 RATE_LIMITED: INSUFFICIENT_QUOTA", "quota_exhausted"],
    ["Tool read_file failed: EACCES: permission denied", "local_io"],
    ["Accessibility permission denied", "system_permission_required"],
    ["Full Disk Access permission denied", "system_permission_required"],
    ["Please provide the path to the config file", "user_action_required"],
    ["Please reconnect your Slack integration", "integration_disconnected"],
    ["API key required", "auth_required"],
    ["Approval for the shell command was denied", "approval_denied"],
    ["Tool disabled by policy", "access_profile_denied"],
    ["Failed to connect to provider", "untyped"],
    ["Tool web_fetch failed: HTTP 403 Forbidden", "untyped"],
    ["Syntax error at line 429", "local_io"],
    ["could not read billing/429.txt", "untyped"],
    ["Unexpected 403 results", "untyped"],
    ["Account operation failed at line 401", "untyped"],
  ] as const)("classifies %s with bounded text fallback", (message, code) => {
    expect(classifyStepFailure(message)).toBe(code);
  });

  it.each([
    [{ status: 429 }, "quota_exhausted"],
    [{ status: 429, code: "EACCES" }, "local_io"],
    [{ status: 429, code: "ACCESS_PROFILE_DENIED" }, "access_profile_denied"],
  ] as const)(
    "uses quota wording to refine generic status without overriding typed %j",
    (error, code) => {
      expect(classifyStepFailure("You exceeded your current quota", { error })).toBe(code);
    },
  );

  it("keeps a macOS privacy denial actionable with generic EACCES metadata", () => {
    expect(
      classifyStepFailure("Screen Recording permission denied", { error: { code: "EACCES" } }),
    ).toBe("system_permission_required");
  });
});
