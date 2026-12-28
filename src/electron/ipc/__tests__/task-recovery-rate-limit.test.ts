import { afterEach, describe, expect, it } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../../utils/rate-limiter";
import { TASK_RETRY_VERIFICATION_LIMIT } from "../handlers";

/** Calls allowed at once, up to 100. */
const allowed = (channel: string) => {
  let count = 0;
  while (count < 100 && rateLimiter.check(channel)) count++;
  return count;
};

describe("run recovery rate limits", () => {
  afterEach(() => rateLimiter.resetAll());

  it("leaves room to review every change of a run in one go", () => {
    expect(allowed(IPC_CHANNELS.TASK_RECOVER_RUN)).toBe(RATE_LIMIT_CONFIGS.standard.maxRequests);
  });

  it("keeps the low limit for a verification retry, which runs a model", () => {
    expect(allowed(TASK_RETRY_VERIFICATION_LIMIT)).toBe(RATE_LIMIT_CONFIGS.limited.maxRequests);
  });
});
