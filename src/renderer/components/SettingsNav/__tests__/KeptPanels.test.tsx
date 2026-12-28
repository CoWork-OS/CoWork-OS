import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { KeptPanels } from "../KeptPanels";

// The suite has no DOM, so the one ref is kept here from render to render.
const kept = vi.hoisted(() => ({ ref: undefined as { current: unknown } | undefined }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: (initial: unknown) => (kept.ref ??= { current: initial }),
}));

describe("kept settings panels", () => {
  it("loads a panel when it is first opened, then only hides it", () => {
    const panels = { guardrails: () => "limits", policies: () => "organization" };
    const shown = (active: string) =>
      (KeptPanels({ active, panels, fallback: null }) as ReactElement<{ hidden: boolean }>[]).map(
        (panel) => `${panel.key}${panel.props.hidden ? " (hidden)" : ""}`,
      );

    expect(shown("system")).toEqual([]);
    expect(shown("guardrails")).toEqual(["guardrails"]);
    expect(shown("system")).toEqual(["guardrails (hidden)"]);
    expect(shown("policies")).toEqual(["guardrails (hidden)", "policies"]);
    expect(shown("guardrails")).toEqual(["guardrails", "policies (hidden)"]);
  });
});
