import { describe, expect, it } from "vitest";
import type { StudioFilm, StudioShot } from "../../../../shared/studio";
import { studioToolsFor } from "../../tools";
import { BRIEFING_LIMIT, type BriefingInput, briefWasCut, buildBriefing } from "../briefing";

const film = {
  name: "Foundry",
  brief: "A town at noon, no wind.",
  fps: 24,
  width: 1920,
  height: 1080,
} as StudioFilm;
const input = (change: Partial<BriefingInput> = {}): BriefingInput => ({
  film,
  folder: "/films/foundry",
  handle: "light",
  role: "Light and look",
  onServer: false,
  crew: [
    { handle: "light", runtimeLabel: "GLM 5", role: "Light and look", wakesItself: true },
    { handle: "opus", runtimeLabel: "Claude Code", role: "Scenes", wakesItself: false },
  ],
  shots: [
    {
      id: "1",
      code: "s1",
      title: "Well",
      frameStart: 1,
      frameEnd: 48,
      status: "todo",
    } as StudioShot,
  ],
  progress: [],
  machines: ["Lambda 1"],
  ...change,
});

describe("the briefing", () => {
  it("tells an agent on this computer who it is, who else is there and the rules", () => {
    const text = buildBriefing(input());
    for (const part of [
      "You are @light",
      "/films/foundry",
      "A town at noon",
      "s1: Well, ?/48 frames",
      "@opus, Claude Code: Scenes (the director starts its turns)",
      "mac-gpu",
      "Only the director approves",
      "Lambda 1",
    ]) {
      expect(text).toContain(part);
    }
    expect(briefWasCut(text, film)).toBe(false);
  });

  it("leaves a try of a part of a shot out of the film's length", () => {
    const shot = (code: string, frameStart: number, frameEnd: number) =>
      ({ id: code, code, title: "", frameStart, frameEnd, status: "todo" }) as StudioShot;
    const length = (...shots: StudioShot[]) =>
      /24 fps, (\S+) long/.exec(buildBriefing(input({ shots })))?.[1];
    // 0-335 are 14 seconds at 24 fps.
    expect(length(shot("s1", 0, 335), shot("s1-test", 120, 239))).toBe("0:14.00");
    expect(length(shot("s1_test", 0, 47), shot("s1", 0, 335))).toBe("0:14.00");
    // Each shot of this film starts at its own frame 0, so every one of them adds time.
    expect(length(shot("s1", 0, 47), shot("s2", 0, 335), shot("s10", 0, 23))).toBe("0:17.00");
    // It goes on past the end of s1, so it is no part of it.
    expect(length(shot("s1", 0, 335), shot("s1-b", 336, 383))).toBe("0:16.00");
  });

  it("does not call a shot whole while newer frames in another file type are left out", () => {
    const uncounted = "20 newer EXR frames in this folder are not counted.";
    const progress = { shotId: "1", done: 48, total: 48, gaps: [], gapCount: 0, empty: 0 };
    const text = buildBriefing(input({ progress: [{ ...progress, coverage: [], uncounted }] }));
    expect(text).toContain("s1: Well, ?/48 frames");
    expect(text).not.toContain("48/48");
  });

  it("explains the studio command on a server and names no folder or card of the Mac", () => {
    const text = buildBriefing(input({ onServer: true }));
    expect(text).toContain("`studio inbox`");
    expect(text).not.toContain("/films/foundry");
    expect(text).not.toContain("mac-gpu");
  });

  it("asks an agent that may only change files for nothing it can't do", () => {
    const text = buildBriefing(input({ onServer: true, onlyStudioCommand: true }));
    expect(text).toContain("Every shell command except `studio` is refused");
    expect(text).not.toContain("nvidia-smi");
    expect(text).not.toContain("studio_");
  });

  it("has questions of programs an agent started passed on to the director", () => {
    const rule = "send the director its exact words with";
    expect(buildBriefing(input())).toContain(`${rule} studio_send`);
    expect(buildBriefing(input({ onServer: true }))).toContain(`${rule} \`studio send\``);
    const project = { ...film, kind: "writing" } as StudioFilm;
    expect(buildBriefing(input({ film: project }))).toContain(`${rule} studio_send`);
    // It can start no program but `studio`.
    expect(buildBriefing(input({ onServer: true, onlyStudioCommand: true }))).not.toContain(rule);
  });

  it.each([
    ["a film", film],
    ["another project", { ...film, kind: "writing" } as StudioFilm],
  ])("asks for the reason with every handover in %s", (_, project) => {
    for (const change of [{}, { onServer: true }, { onServer: true, onlyStudioCommand: true }]) {
      expect(buildBriefing(input({ film: project, ...change }))).toContain(
        "Give the reason also when it seems obvious",
      );
    }
    const send = studioToolsFor(project.kind).find((tool) => tool.name === "studio_send");
    expect(send?.description).toMatch(/and why|the reason/);
  });

  it.each([false, true])("stays below the limit with everything full (server: %s)", (onServer) => {
    const long = { ...film, name: "N".repeat(80), brief: "b ".repeat(4_000) };
    const text = buildBriefing(
      input({
        film: long,
        onServer,
        folder: `/${"f".repeat(900)}`,
        role: "r ".repeat(1_000),
        crew: Array.from({ length: 24 }, (_, i) => ({
          handle: `agent-${i}`,
          runtimeLabel: "L".repeat(80),
          role: "R".repeat(500),
          wakesItself: false,
        })),
        shots: Array.from(
          { length: 400 },
          (_, i) =>
            ({
              id: `${i}`,
              code: `s${i}`,
              title: "T".repeat(90),
              frameStart: 1,
              frameEnd: 99,
              status: "todo",
            }) as StudioShot,
        ),
        machines: Array.from({ length: 30 }, (_, i) => `Machine ${i}`),
      }),
    );
    expect(text.length).toBeLessThan(BRIEFING_LIMIT);
    expect(text).toContain("then end your turn.");
    expect(text).toContain("GPU machines open to the crew");
    expect(text).toMatch(/What it is about: b b/);
    expect(briefWasCut(text, long)).toBe(true);
  });
});
