import { describe, expect, it } from "vitest";
import { buildConnectorScreenPolicy } from "../screen-csp";

const build = (
  connectDomains: string[],
  resourceDomains: string[] = [],
  allowed: (url: string) => boolean = () => true,
  deniesBelow: (name: string) => boolean = () => false,
) => buildConnectorScreenPolicy({ connectDomains, resourceDomains }, allowed, deniesBelow);

describe("the content policy of a connector screen", () => {
  it("gives a page that names nothing no network at all", () => {
    const { csp, hosts, blockedHosts } = build([]);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline' blob:;");
    for (const shut of ["frame-src", "object-src", "form-action", "base-uri"])
      expect(csp).toContain(`${shut} 'none'`);
    expect(csp).not.toMatch(/https?:|wss?:|unsafe-eval/);
    expect([hosts, blockedHosts]).toEqual([[], []]);
  });

  it("opens exactly the named hosts, each where it was named", () => {
    const { csp, hosts } = build(
      ["https://api.example.com", "wss://live.example.com:8443/"],
      ["https://*.cdn.example.com"],
    );
    expect(csp).toContain("connect-src https://api.example.com wss://live.example.com:8443;");
    expect(csp).toContain("script-src 'unsafe-inline' blob: https://*.cdn.example.com;");
    expect(csp).toContain("img-src data: blob: https://*.cdn.example.com;");
    expect(hosts).toEqual(["api.example.com", "live.example.com:8443", "*.cdn.example.com"]);
  });

  it("refuses this machine, private networks, plain http and anything that is not one host", () => {
    const refused = [
      "http://api.example.com",
      "https://localhost",
      "https://127.0.0.1",
      "https://192.168.1.4",
      "https://[::1]",
      "https://printer.local",
      "https://db.internal",
      "https://metadata.google.internal",
      "https://*.com",
      "https://*",
      "*",
      "https:",
      "data:",
      "https://a.example.com/path",
      "https://a.example.com; script-src *",
      "https://a.example.com 'unsafe-eval'",
      "https://user@a.example.com",
      "https://a.example.com:99999",
    ];
    for (const entry of refused) {
      const { csp, hosts, blockedHosts } = build([entry], [entry]);
      expect(hosts, entry).toEqual([]);
      expect(blockedHosts.length, entry).toBe(1);
      expect(csp, entry).toBe(build([]).csp);
    }
  });

  it("follows the conversation's network rules", () => {
    const { csp, hosts, blockedHosts } = build(
      ["https://ok.example.com", "https://no.example.com"],
      [],
      (url) => url === "https://ok.example.com/",
    );
    expect(csp).toContain("connect-src https://ok.example.com;");
    expect(hosts).toEqual(["ok.example.com"]);
    expect(blockedHosts).toEqual(["no.example.com"]);
  });

  it("refuses a wildcard that would open a denied name below it", () => {
    const denies = (name: string) => name === "example.com";
    const { hosts, blockedHosts } = build(
      ["https://*.example.com", "https://example.com", "https://*.other.com"],
      [],
      undefined,
      denies,
    );
    expect(hosts).toEqual(["example.com", "*.other.com"]);
    expect(blockedHosts).toEqual(["*.example.com"]);
  });

  it("does not take a websocket address for scripts", () => {
    expect(build([], ["wss://a.example.com"]).csp).toBe(build([]).csp);
  });
});
