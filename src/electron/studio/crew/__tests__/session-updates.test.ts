import { describe, expect, it } from "vitest";
import type { StudioTurn } from "../../../../shared/studio";
import {
  updatesOfSession,
  updatesOfTurns,
  type UpdateEvent,
  type UpdateEventType,
} from "../session-updates";

const MINUTE = 60_000;
let count = 0;
const event = (type: UpdateEventType, minute: number, payload: unknown): UpdateEvent => ({
  type,
  id: `e${(count += 1)}`,
  at: minute * MINUTE,
  payload,
});
const says = (minute: number, message: string, more = {}) =>
  event("assistant_message", minute, { message, ...more });
const ran = (minute: number, tool: string, more = {}) =>
  event("tool_result", minute, { tool, success: true, ...more });

describe("the updates of a session", () => {
  it("puts what an agent did under what it wrote before, newest first", () => {
    const updates = updatesOfSession([
      event("user_message", 0, { message: "Build the ridge" }),
      says(1, "I start with the ridge."),
      ran(2, "run_command"),
      ran(2, "run_command"),
      ran(3, "read_file"),
      ran(3, "web_fetch"),
      ran(3, "studio_send"),
      event("file_created", 3, { path: "src/ridge.cpp" }),
      event("file_modified", 4, { path: "src/ridge.cpp" }),
      event("file_created", 4, { path: "out/ridge.png" }),
      says(5, "The ridge stands. Next is the light."),
    ]);
    expect(updates).toMatchObject([
      { text: "The ridge stands. Next is the light.", commands: 0, files: [], pictures: [] },
      {
        text: "I start with the ridge.",
        at: MINUTE,
        commands: 2,
        reads: 1,
        pages: 1,
        files: ["ridge.cpp"],
        pictures: [{ name: "out/ridge.png", file: "out/ridge.png", seen: false }],
      },
    ]);
  });

  it("leaves out the line over a permission card, whose buttons are not below it here", () => {
    const updates = updatesOfSession([
      says(1, "I need one package."),
      says(
        2,
        "I need your decision before I can continue. Choose **Deny** or **Allow once** below.",
        {
          source: "assistant_approval_request",
        },
      ),
      ran(3, "run_command"),
    ]);
    expect(updates).toMatchObject([{ text: "I need one package.", commands: 1 }]);
  });

  it("leaves out the person's own answer to a card, which the agent did not write", () => {
    const answers = (minute: number, answer: string) =>
      says(minute, `You chose:\n- ${answer}`, { source: "structured_input_selection" });
    const updates = updatesOfSession([
      event("user_message", 0, {}),
      says(1, "I compare the two grades."),
      answers(2, "Permission: Allow once"),
      ran(2, "run_command"),
      answers(3, "Look: Blue night"),
      event("task_completed", 4, { resultSummary: "I compare the two grades." }),
    ]);
    expect(updates).toMatchObject([{ text: "I compare the two grades.", commands: 1 }]);
    expect(updatesOfSession([answers(1, "Permission: Allow once")])).toEqual([]);
  });

  it("shows work without a word, in stretches", () => {
    const updates = updatesOfSession([
      event("user_message", 0, {}),
      ran(1, "run_command"),
      ran(3, "run_command"),
      ran(9, "run_command"),
      event("user_message", 10, {}),
      ran(10, "run_command"),
    ]);
    expect(updates.map(({ at, commands, text }) => [at / MINUTE, commands, text])).toEqual([
      [10, 1, undefined],
      [9, 1, undefined],
      [1, 2, undefined],
    ]);
  });

  it("shows the kept copy of a picture under its own name, once in its newest state", () => {
    const look = (minute: number, copy: string) =>
      ran(minute, "read_file", { picturePath: copy, pictureSource: "test/ridge.jpg" });
    const [update] = updatesOfSession([look(1, "kept/a.jpg"), look(2, "kept/b.jpg")]);
    expect(update.pictures).toMatchObject([
      { name: "test/ridge.jpg", file: "kept/b.jpg", seen: true },
    ]);
    expect(update.reads).toBe(0);
  });

  it("leaves out notes on steps, and shows the full answer at the end once", () => {
    const answer = "No frames are there yet.\n\nHold the render.";
    const events = [
      says(0, "I’ll start with the folder.", { kickoffSummary: true }),
      says(1, "Checked the folder", { internal: true }),
      says(2, "No frames are there yet."),
      event("task_completed", 3, { resultSummary: answer }),
    ];
    expect(updatesOfSession(events).map(({ text }) => text)).toEqual([answer]);
    const repeated = [says(1, answer), event("task_completed", 2, { resultSummary: answer })];
    expect(updatesOfSession(repeated).map(({ text }) => text)).toEqual([answer]);
    const only = [event("task_completed", 2, { resultSummary: answer })];
    expect(updatesOfSession(only).map(({ text }) => text)).toEqual([answer]);
  });

  it("shows a renamed file under its new name only", () => {
    const [work] = updatesOfSession([
      event("file_created", 1, { path: "draft.md" }),
      event("file_modified", 2, { action: "rename", from: "draft.md", to: "notes/ridge.md" }),
    ]);
    expect(work.files).toEqual(["ridge.md"]);
    const updates = updatesOfSession([
      event("file_created", 1, { path: "draft.png" }),
      event("user_message", 2, {}),
      event("file_modified", 3, { action: "rename", from: "draft.png", to: "stills/ridge.png" }),
    ]);
    expect(updates.map(({ pictures }) => pictures.map(({ name }) => name))).toEqual([
      ["stills/ridge.png"],
    ]);
  });

  it("finds the pictures of the project that the text shows, however they got there", () => {
    const shown = (text: string) =>
      updatesOfSession([says(1, text)])[0].pictures.map(({ name, inText }) => [name, inText]);
    // Downloaded with a command, so no event names the file.
    expect(shown("**Done.**\n\n![A red boat](red-boat.png)\n\n- Cost: $0.003")).toEqual([
      ["red-boat.png", true],
    ]);
    expect(
      shown(
        '![a](./out/a.png) ![b](<out/b 2.jpg> "B") ![c](out/c%203.webp) ![d](d(1).png) ![a](out/a.png)',
      ),
    ).toEqual([
      ["out/a.png", true],
      ["out/b 2.jpg", true],
      ["out/c 3.webp", true],
      ["d(1).png", true],
    ]);
    // Nothing from the web, no other files, and a link is not a picture.
    expect(
      shown(
        "![a](https://example.com/a.png) ![b](//example.com/b.png) ![c](data:image/png;base64,AA) " +
          "![d](file:///etc/d.png) ![e](notes.md) [f](f.png) ![g](https%3A//example.com/g.png)",
      ),
    ).toEqual([]);

    // The full answer at the end counts, not the shorter one it takes the place of.
    const [answer] = updatesOfSession([
      says(1, "Done."),
      event("task_completed", 2, { resultSummary: "Done. ![A red boat](red-boat.png)" }),
    ]);
    expect(answer.pictures).toMatchObject([{ file: "red-boat.png", seen: false, inText: true }]);
  });

  it("leaves the answer of an earlier turn as it was", () => {
    const done = (minute: number, resultSummary: string) =>
      event("task_completed", minute, { resultSummary });
    const updates = updatesOfSession([
      says(1, "Done."),
      done(1, "Done."),
      event("user_message", 2, {}),
      done(3, "Done. The ridge is rendered."),
    ]);
    expect(updates.map(({ text }) => text)).toEqual(["Done. The ridge is rendered.", "Done."]);
  });

  it("gives a sound file that the agent wrote or names once, in the newest update about it", () => {
    const updates = updatesOfSession([
      says(1, "I save it as `takes/boat song.mp3`."),
      event("file_created", 2, { path: "takes/wind.wav" }),
      says(3, "**Saved:** boat.mp3. See [the take](takes/boat%20song.mp3), ![wave](wave.ogg)"),
      says(4, "Ready: /work/film/boat.mp3, from https://example.com/web.mp3?key=1"),
    ]);
    expect(updates.map(({ sounds }) => sounds?.map(({ name }) => name))).toEqual([
      ["/work/film/boat.mp3"],
      ["takes/boat song.mp3", "wave.ogg"],
      ["takes/wind.wav"],
    ]);
    expect(updates[2].files).toEqual(["wind.wav"]);
    expect(updates[2].sounds?.[0].inText).toBeUndefined();
    expect(updates[0].sounds?.[0].inText).toBe(true);
  });

  it("keeps the longer name of a sound to find it by, and two files of one text apart", () => {
    const [last, ...before] = updatesOfSession([
      says(1, "Recording."),
      event("file_created", 2, { path: "boat/takes/voice.mp3" }),
      says(3, "Saved voice.mp3"),
    ]);
    expect(last.sounds).toMatchObject([
      { name: "voice.mp3", others: [{ name: "boat/takes/voice.mp3", inText: undefined }] },
    ]);
    expect(before[0].sounds).toBeUndefined();
    const [both] = updatesOfSession([says(1, "old/voice.mp3 is now voice.mp3")]);
    expect(both.sounds?.map(({ name }) => name)).toEqual(["old/voice.mp3", "voice.mp3"]);
  });

  it("forgets the old name of a sound and gives a new state of it a new id", () => {
    const wrote = (minute: number, more = {}) =>
      event("file_modified", minute, { path: "a.mp3", ...more });
    const id = (events: UpdateEvent[]) => updatesOfSession(events)[0].sounds?.[0].id;
    expect(id([wrote(1)])).not.toBe(id([wrote(1), wrote(2)]));
    const renamed = updatesOfSession([
      wrote(1),
      wrote(2, { action: "rename", from: "a.mp3", to: "b.mp3" }),
    ]);
    expect(renamed[0].sounds?.map(({ name }) => name)).toEqual(["b.mp3"]);
  });

  it("takes events in any order, damaged ones too, and keeps the newest", () => {
    const many = Array.from({ length: 60 }, (_, index) => says(index, `Step ${index}`));
    const updates = updatesOfSession([
      ...many.reverse(),
      event("tool_result", 1, null),
      event("file_created", 1, {}),
      event("file_created", 59, { path: "out", type: "directory" }),
    ]);
    expect(updates).toHaveLength(40);
    expect(updates[0]).toMatchObject({ text: "Step 59", files: [] });
  });
});

it("reads the same out of the turns on a server", () => {
  const turn = (id: string, startedAt: number, events: StudioTurn["events"]): StudioTurn => ({
    id,
    seatId: "s",
    prompt: "",
    state: "done",
    startedAt,
    events,
  });
  const updates = updatesOfTurns([
    turn("t2", 20, [{ type: "text", text: "Second" }]),
    turn("t1", 10, [
      { type: "tool", id: "a", name: "Bash", summary: "ls" },
      { type: "text", text: "First" },
      { type: "tool", id: "b", name: "Read", summary: "a.py" },
    ]),
  ]);
  expect(updates).toMatchObject([
    { at: 20, text: "Second" },
    { at: 10, text: "First", reads: 1 },
    { at: 10, commands: 1 },
  ]);
});
