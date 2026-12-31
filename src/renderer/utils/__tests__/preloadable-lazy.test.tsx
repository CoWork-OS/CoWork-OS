import { Suspense } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { preloadableLazy } from "../preloadable-lazy";

const draw = (Screen: React.ComponentType) =>
  renderToString(
    <Suspense fallback={<p>placeholder</p>}>
      <Screen />
    </Suspense>,
  );

describe("preloadableLazy", () => {
  it("shows a screen that has loaded without its placeholder", async () => {
    const load = vi.fn(async () => () => <h1>Library</h1>);
    const Screen = preloadableLazy(load);
    expect(draw(Screen)).toContain("placeholder");

    await Screen.preload();
    expect(draw(Screen)).toContain("Library");
    expect(draw(Screen)).not.toContain("placeholder");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads again after a failure", async () => {
    const load = vi
      .fn<() => Promise<() => React.JSX.Element>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(() => <h1>Build</h1>);
    const Screen = preloadableLazy(load);
    await expect(Screen.preload()).rejects.toThrow("offline");
    await Screen.preload();
    expect(draw(Screen)).toContain("Build");
  });
});
