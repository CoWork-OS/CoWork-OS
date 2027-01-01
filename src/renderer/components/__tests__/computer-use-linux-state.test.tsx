import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { LinuxDesktopState } from "../../../shared/linux-computer-use";
import { LinuxDesktopCards } from "../ComputerUseSettings";

const render = (state: LinuxDesktopState) =>
  renderToStaticMarkup(React.createElement(LinuxDesktopCards, { state }));

it("shows what is missing on this Linux desktop and what to do", () => {
  const html = render({
    kind: "missing",
    session: "x11",
    title: "The accessibility service does not run",
    detail: "It does not answer.",
    fix: "Install the at-spi2-core package.",
  });
  expect(html).toContain("It does not answer.");
  expect(html).toContain("Install the at-spi2-core package.");
  expect(html).toContain("X11");
  expect(html).not.toContain("computer-use-status-value ok");
});

it("marks only a desktop without limits as ready", () => {
  const state = { session: "wayland", title: "Works with limits (Wayland)", detail: "d" } as const;
  expect(render({ ...state, kind: "limited" })).not.toContain("computer-use-status-value ok");
  expect(render({ ...state, session: "x11", title: "Ready", kind: "ready" })).toContain(
    "computer-use-status-value ok",
  );
});
