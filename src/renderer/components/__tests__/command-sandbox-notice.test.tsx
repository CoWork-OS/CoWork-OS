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
    // Docker refuses the folders ordinary sessions work in, so it is no advice.
    expect(html).not.toContain("Docker");
  });

  it("says commands are refused when the administrator requires a sandbox", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "none", unsandboxedAllowed: false }} />,
    );
    expect(html).toContain("refuses them outside Full access");
    expect(html).not.toContain("asks before each command");
  });

  it("says that the Docker container refuses folders CoWork can change", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "docker", unsandboxedAllowed: true }} />,
    );
    expect(html).toContain("Docker container");
    expect(html).toContain("only folders CoWork OS can read but not change");
    expect(html).toContain("With Docker stopped, CoWork OS asks before each command");
  });

  it("offers no way around Docker when the administrator requires a sandbox", () => {
    const html = renderToStaticMarkup(
      <CommandSandboxText status={{ type: "docker", unsandboxedAllowed: false }} />,
    );
    expect(html).toContain("commands are refused");
    expect(html).not.toContain("With Docker stopped");
  });
});
