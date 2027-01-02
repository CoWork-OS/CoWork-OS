import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ManualUpdate } from "../UpdateSettings";

describe("updating by hand", () => {
  it("offers the download, not source commands, to an installed app", () => {
    const markup = renderToStaticMarkup(<ManualUpdate isNpmGlobal={false} isGitRepo={false} />);
    expect(markup).toContain("https://github.com/CoWork-OS/CoWork-OS/releases/latest");
    expect(markup).not.toContain("git pull");
    expect(markup).not.toContain("npm");
  });

  it("keeps the commands for copies that came from a terminal", () => {
    expect(renderToStaticMarkup(<ManualUpdate isGitRepo />)).toContain("git pull origin main");
    const npm = renderToStaticMarkup(<ManualUpdate isNpmGlobal />);
    expect(npm).toContain("npm update -g cowork-os");
    expect(npm).not.toContain("git pull");
  });
});
