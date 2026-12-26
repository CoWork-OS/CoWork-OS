import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isSameDirectory, stripCommandEcho } from "../CommandOutput";

const componentPath = fileURLToPath(new URL("../CommandOutput.tsx", import.meta.url));
const stylesPath = fileURLToPath(new URL("../../styles/index.css", import.meta.url));

describe("CommandOutput minimal variant", () => {
  const source = readFileSync(componentPath, "utf8");

  it("defaults to the classic terminal window", () => {
    expect(source).toContain('variant = "terminal"');
    expect(source).toContain('const isMinimal = variant === "minimal"');
  });

  it("renders a shell card with the command pinned above scrolling output", () => {
    const minimalBranch = source.slice(
      source.indexOf("if (isMinimal)"),
      source.indexOf('<div className="command-output-minimal command-output-terminal">'),
    );

    expect(minimalBranch).toContain("command-output-minimal command-shell");
    expect(minimalBranch).not.toContain("command-window-dot");
    expect(minimalBranch).not.toContain("command-prompt-glyph");
    // The command sits outside the scroller, so only the output scrolls.
    const commandAt = minimalBranch.indexOf('className="command-shell-command"');
    const scrollAt = minimalBranch.indexOf("command-shell-scroll");
    expect(commandAt).toBeGreaterThan(-1);
    expect(scrollAt).toBeGreaterThan(commandAt);
    expect(minimalBranch).toContain("ref={outputRef}");
  });

  it("drops the echoed command from the output, also when it runs over many lines", () => {
    const script = "cat > a.py <<'EOF'\nprint(1)\nEOF\npython3 a.py";
    expect(stripCommandEcho(`$ app % ${script}\n1\n`, script)).toBe("1");
    expect(stripCommandEcho("$ app % ls\na\nb\n", "ls")).toBe("a\nb");
    expect(stripCommandEcho("$ app % app\nstarted", "app")).toBe("started");
    expect(stripCommandEcho("$ app % ls\n", "ls")).toBe("");
  });

  it("keeps output that is not the command's echo", () => {
    expect(stripCommandEcho("$ app % ls -la\ntotal 0", "ls")).toBe("$ app % ls -la\ntotal 0");
    expect(stripCommandEcho("ls\na", "ls")).toBe("ls\na");
    expect(stripCommandEcho("$ 5 total\nls", "ls")).toBe("$ 5 total\nls");
  });

  it("names the folder only when it is not the workspace, and leaves cutting it to the style", () => {
    expect(isSameDirectory("/work/app/", "/work/app")).toBe(true);
    expect(isSameDirectory("/work/app", "/work/other")).toBe(false);
    expect(isSameDirectory("/work/app", undefined)).toBe(false);
    expect(source).toMatch(
      /!isSameDirectory\(cwd, workspacePath\) && \(\s*<span className="command-shell-cwd" title=\{cwd\}>\s*\{fullDirName\}/,
    );
  });

  it("lets the command and the output be copied separately", () => {
    const minimalBranch = source.slice(
      source.indexOf("if (isMinimal)"),
      source.indexOf('<div className="command-output-minimal command-output-terminal">'),
    );

    expect(source).toContain("navigator.clipboard.writeText(text)");
    expect(minimalBranch).toContain('<CopyTextButton text={command} label="Copy command" />');
    expect(minimalBranch).toContain('<CopyTextButton text={shellText} label="Copy output" />');
  });

  it("keeps stop and stdin controls available while a command runs", () => {
    const minimalBranch = source.slice(
      source.indexOf("if (isMinimal)"),
      source.indexOf('<div className="command-output-minimal command-output-terminal">'),
    );

    expect(minimalBranch).toContain("killCommand");
    expect(minimalBranch).toContain("forceKillCommand");
    expect(minimalBranch).toContain("command-shell-stdin-input");
  });

  it("caps the output body height and scrolls it", () => {
    const styles = readFileSync(stylesPath, "utf8");
    const block = styles.slice(styles.indexOf(".command-output-minimal {"));
    const scrollRule = block.slice(block.indexOf(".command-shell-scroll {"));

    expect(scrollRule).toMatch(/max-height: \d+px;/);
    expect(scrollRule).toContain("overflow: auto;");
    expect(block).toContain(".command-shell-copy::after");
  });
});
