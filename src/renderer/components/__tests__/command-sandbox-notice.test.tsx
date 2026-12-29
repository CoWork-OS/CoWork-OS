import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandSandboxText } from "../CommandSandboxNotice";

describe("CommandSandboxText", () => {
  it("warns that an approved command runs with full permissions when there is no sandbox", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "none", unsandboxedAllowed: true }} />,
    );
    expect(html).toContain("No sandbox for shell commands on this computer.");
    expect(html).toContain("asks before each command");
    expect(html).toContain("full user permissions");
    expect(html).toContain("Docker");
  });

  it("says commands are refused when the administrator requires a sandbox", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "none", unsandboxedAllowed: false }} />,
    );
    expect(html).toContain("refuses them outside Full access");
    expect(html).not.toContain("asks before each command");
  });

  it("names the Docker container without a warning", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "docker", unsandboxedAllowed: true }} />,
    );
    expect(html).toContain("Docker container");
    expect(html).not.toContain("warning");
  });
});
