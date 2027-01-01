import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CrewPausedNotice } from "../CrewPausedNotice";

const crew = { filmId: "f", filmName: "First light", handle: "light", paused: true };
const show = (working: boolean, paused = true) =>
  renderToStaticMarkup(<CrewPausedNotice crew={{ ...crew, paused }} working={working} />);

describe("the pause of a crew in an agent's session", () => {
  it("says who paused, what the agent still does and how to end it", () => {
    expect(show(false)).toContain("Paused by the director");
    expect(show(false)).toContain("@light starts only when you write to it");
    expect(show(false)).toContain("End pause");
    expect(show(true)).toContain("@light finishes this turn");
  });

  it("is absent outside of a paused crew", () => {
    expect(show(false, false)).toBe("");
    expect(renderToStaticMarkup(<CrewPausedNotice crew={null} working={false} />)).toBe("");
  });
});
