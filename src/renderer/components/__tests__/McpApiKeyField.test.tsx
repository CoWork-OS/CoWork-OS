import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { McpApiKeyField, mcpApiKeyUpdate } from "../McpApiKeyField";

const MASK = "***configured***";
const auth = { type: "api-key" as const, headerName: "X-Vendor-Key", apiKey: MASK };
const render = (shown: Parameters<typeof mcpApiKeyUpdate>[0]) =>
  renderToStaticMarkup(<McpApiKeyField auth={shown} value="" onChange={() => undefined} />);

describe("API key of a remote server", () => {
  it("saves a typed key with the server's own header", () => {
    expect(mcpApiKeyUpdate(auth, "  fixture-key \n")).toEqual({
      auth: { type: "api-key", headerName: "X-Vendor-Key", apiKey: "fixture-key" },
    });
  });

  it("leaves the saved key alone when the field is blank", () => {
    expect(mcpApiKeyUpdate(auth, " ")).toEqual({});
    expect(render(auth)).toContain("Saved key");
    expect(render(auth)).not.toContain(MASK);
  });

  it("hides what is typed, and says what to do after the first key", () => {
    const html = render({ type: "api-key", headerName: "X-Vendor-Key" });
    expect(html).toContain('type="password"');
    expect(html).toContain("then turn the server on");
  });

  it("is absent for a server that signs in another way", () => {
    expect(mcpApiKeyUpdate({ type: "bearer" }, "fixture-key")).toEqual({});
    expect(render({ type: "bearer" })).toBe("");
    expect(render(undefined)).toBe("");
  });
});
