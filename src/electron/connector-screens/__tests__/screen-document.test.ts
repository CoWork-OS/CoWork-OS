import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { prepareConnectorScreenDocument } from "../screen-document";

const guardAt = (html: string) => html.indexOf('"use strict"');

describe("a connector screen's document", () => {
  it("puts the guard before anything of the page, whatever the page writes first", () => {
    for (const page of [
      "<!doctype html><html><head><script>first()</script></head></html>",
      "<!doctype html><!-- <head> --><script>first()</script>",
      "<script>first()</script>",
      "\n<!DOCTYPE HTML>\n<svg onload='first()'></svg><head></head>",
    ]) {
      const html = prepareConnectorScreenDocument(page);
      expect(guardAt(html), page).toBeGreaterThan(-1);
      expect(guardAt(html), page).toBeLessThan(html.indexOf("first()"));
      expect(html.slice(0, guardAt(html)), page).not.toContain("<!--");
    }
  });

  it("keeps the doctype first, so the page is not drawn in quirks mode", () => {
    expect(prepareConnectorScreenDocument("<!doctype html><p>x")).toMatch(
      /^<!doctype html><script>/,
    );
  });

  it("drops hints that would look up other hosts", () => {
    const html = prepareConnectorScreenDocument(
      '<link rel="dns-prefetch" href="//leak.example"><link rel="stylesheet" href="a.css">',
    );
    expect(html).not.toContain("leak.example");
    expect(html).toContain("a.css");
  });

  it("takes peer connections away for good and gives storage that lasts as long as the page", () => {
    const html = prepareConnectorScreenDocument("<p>x");
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
    const window: Record<string, unknown> = { RTCPeerConnection: class {} };
    window.window = window;
    vm.runInNewContext(script, window);
    vm.runInNewContext("window.RTCPeerConnection = function () {}", window);
    expect(window.RTCPeerConnection).toBeUndefined();
    const storage = window.localStorage as Storage;
    storage.setItem("tab", "open");
    expect(storage.getItem("tab")).toBe("open");
    expect(storage.length).toBe(1);
    expect(storage.key(0)).toBe("tab");
    storage.removeItem("tab");
    expect(storage.getItem("tab")).toBeNull();
    expect((window.sessionStorage as Storage).length).toBe(0);
  });
});
