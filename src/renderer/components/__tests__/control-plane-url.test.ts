import { describe, expect, it } from "vitest";

import { localControlPlaneUrl } from "../control-plane-url";

describe("the local Remote Access address", () => {
  it.each([
    ["0.0.0.0", "ws://127.0.0.1:18789"],
    ["::", "ws://127.0.0.1:18789"],
    ["127.0.0.1", "ws://127.0.0.1:18789"],
    ["::1", "ws://[::1]:18789"],
    ["192.168.1.20", "ws://192.168.1.20:18789"],
  ])("for a server on %s is %s", (host, url) => {
    expect(localControlPlaneUrl({ host, port: 18789 })).toBe(url);
  });
});
