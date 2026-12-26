import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandOutput } from "../CommandOutput";

const command = "cat > a.py <<'EOF'\nprint('body line')\nEOF";
const output = "$ app % " + command + "\nprinted result\n";

describe.each(["minimal", "terminal"] as const)("CommandOutput folding (%s)", (variant) => {
  const render = (props: { isRunning: boolean; defaultOpen?: boolean }) =>
    renderToStaticMarkup(
      <CommandOutput command={command} output={output} variant={variant} taskId="t" {...props} />,
    );

  it.each([
    [true, "Running"],
    [false, "Ran"],
  ])("shows one line while folded (running: %s)", (isRunning, verb) => {
    const html = render({ isRunning });
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(`${verb} cat &gt; a.py`);
    expect(html).not.toContain("printed result");
    expect(html).not.toContain("<pre");
    expect(html).not.toContain("<input");
  });

  it("shows the command and its output when open", () => {
    const html = render({ isRunning: true, defaultOpen: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("printed result");
    expect(html).toContain("<input");
  });
});
