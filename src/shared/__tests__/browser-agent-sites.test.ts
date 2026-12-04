import { describe, expect, it } from "vitest";
import {
  agentSitePermission,
  agentSiteRuleFor,
  browserToolCapability,
  normalizeAgentSite,
  normalizeAgentSiteRules,
  normalizeBrowserSettings,
} from "../browser-settings";

describe("what CoWork may do on each site", () => {
  it("turns what you type into a bare domain", () => {
    expect(normalizeAgentSite("https://www.Example.com/path?x=1")).toBe("www.example.com");
    expect(normalizeAgentSite("*.bank.com")).toBe("bank.com");
    expect(normalizeAgentSite("shop.test:8443")).toBe("shop.test");
    expect(normalizeAgentSite("localhost")).toBe("localhost");
    expect(normalizeAgentSite("10.0.0.1")).toBe("10.0.0.1");
    expect(normalizeAgentSite("bücher.de")).toBe("xn--bcher-kva.de");
    expect(normalizeAgentSite("Example.COM.")).toBe("example.com");
    for (const bad of ["", "not a site", "javascript:alert(1)", "single", 42]) {
      expect(normalizeAgentSite(bad)).toBe("");
    }
  });

  it("keeps valid rules, each site once, dropping bad permissions", () => {
    expect(
      normalizeAgentSiteRules([
        { site: "bank.com", act: "block", upload: "nope" },
        { site: "bad site", act: "allow" },
        { site: "BANK.com", browse: "ask" },
      ]),
    ).toEqual([{ site: "bank.com", browse: "ask" }]);
    expect(normalizeBrowserSettings({}).agentSites).toEqual([]);
  });

  it("uses the most specific site, and the defaults otherwise", () => {
    const settings = {
      agentDownloads: "ask" as const,
      agentUploads: "block" as const,
      agentSites: [
        { site: "example.com", act: "ask" as const, upload: "allow" as const },
        { site: "pay.example.com", act: "block" as const },
      ],
    };
    expect(agentSiteRuleFor("a.pay.example.com", settings.agentSites)?.site).toBe(
      "pay.example.com",
    );
    expect(agentSitePermission("https://pay.example.com/x", "act", settings)).toBe("block");
    expect(agentSitePermission("https://www.example.com/", "act", settings)).toBe("ask");
    expect(agentSitePermission("https://www.example.com/", "upload", settings)).toBe("allow");
    expect(agentSitePermission("https://other.org/", "act", settings)).toBe("allow");
    expect(agentSitePermission("https://other.org/", "download", settings)).toBe("ask");
    expect(agentSitePermission("https://other.org/", "upload", settings)).toBe("block");
    expect(agentSitePermission("about:blank", "act", settings)).toBe("allow");
    expect(agentSitePermission("https://notexample.com/", "act", settings)).toBe("allow");
  });

  it("knows which tools browse, act or upload", () => {
    expect(browserToolCapability("browser_navigate")).toBe("browse");
    expect(browserToolCapability("browser_get_text")).toBe("browse");
    expect(browserToolCapability("browser_click")).toBe("act");
    expect(browserToolCapability("browser_act_batch")).toBe("act");
    expect(browserToolCapability("browser_upload_file")).toBe("upload");
    expect(browserToolCapability("browser_downloads")).toBeNull();
  });
});
