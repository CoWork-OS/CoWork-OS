import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TraceEngineConnect } from "../TraceEngineConnect";

const render = () => renderToStaticMarkup(<TraceEngineConnect onConnected={() => undefined} />);

describe("Connect Trace", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers the button in the desktop app", () => {
    const html = render();
    expect(html).toContain("Connect Trace</button>");
    expect(html).not.toContain("disabled");
  });

  it("points to the API key in a browser session, which has no connect method", () => {
    vi.stubGlobal("window", { coworkBrowserHost: true });
    const html = render();
    expect(html).toContain("disabled");
    expect(html).toContain("You can enter an API key below instead.");
  });
});
