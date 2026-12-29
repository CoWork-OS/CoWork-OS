import { describe, expect, it } from "vitest";
import {
  connectorToolTitle,
  isConnectorScreenMimeType,
  readScreenPageMeta,
  readToolScreenLink,
} from "../connector-screens";
import { getTaskEventStatus } from "../task-event-status-map";

describe("connector screen metadata", () => {
  it("reads the page and who may call the tool, in both spellings", () => {
    expect(readToolScreenLink({ ui: { resourceUri: "ui://a/b.html" } })).toEqual({
      resourceUri: "ui://a/b.html",
      forModel: true,
      forScreen: true,
    });
    expect(readToolScreenLink({ "ui/resourceUri": "ui://a/old.html" }).resourceUri).toBe(
      "ui://a/old.html",
    );
    expect(readToolScreenLink({ ui: { visibility: ["app"] } })).toEqual({
      forModel: false,
      forScreen: true,
    });
    expect(readToolScreenLink({ ui: { visibility: ["model"] } }).forScreen).toBe(false);
  });

  it("takes only ui:// addresses and ignores malformed metadata", () => {
    for (const uri of ["https://evil.example/x", "file:///etc/passwd", "ui://", "ui://a b", 7]) {
      expect(readToolScreenLink({ ui: { resourceUri: uri } }).resourceUri, String(uri)).toBe(
        undefined,
      );
    }
    for (const meta of [undefined, null, "x", [], { ui: "x" }]) {
      expect(readToolScreenLink(meta)).toEqual({ forModel: true, forScreen: true });
    }
  });

  it("accepts only the profile the standard names", () => {
    expect(isConnectorScreenMimeType("text/html;profile=mcp-app")).toBe(true);
    expect(isConnectorScreenMimeType('Text/HTML; charset=utf-8; profile="mcp-app"')).toBe(true);
    expect(isConnectorScreenMimeType("text/html")).toBe(false);
    expect(isConnectorScreenMimeType("application/json;profile=mcp-app")).toBe(false);
  });

  it("keeps only text addresses of the page's needs", () => {
    expect(
      readScreenPageMeta({
        ui: {
          csp: { connectDomains: ["https://a.example", 4], resourceDomains: "https://b.example" },
          prefersBorder: false,
        },
      }),
    ).toEqual({ connectDomains: ["https://a.example"], resourceDomains: [], prefersBorder: false });
  });

  it("never changes the task's status, however long after the run a screen is used", () => {
    for (const legacyType of ["connector_screen_created", "connector_screen_call"]) {
      expect(getTaskEventStatus("timeline_step_updated", { legacyType })).toBeUndefined();
      expect(getTaskEventStatus(legacyType, {})).toBeUndefined();
    }
  });

  it("names a tool for people", () => {
    expect(connectorToolTitle({ name: "close_ticket" })).toBe("Close ticket");
    expect(connectorToolTitle({ name: "x", annotations: { title: "Close it" } })).toBe("Close it");
    expect(connectorToolTitle({ name: "x", title: "Shut", annotations: { title: "B" } })).toBe(
      "Shut",
    );
  });
});
