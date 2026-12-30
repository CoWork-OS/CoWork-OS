import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioShot, StudioShotChange } from "../../../../shared/studio";
import type { StudioActions } from "../../../state/film-studio-store";
import { MessageBoxes } from "../message-drafts";
import { NOTHING_SETTLED, parseSettled } from "../settled-messages";
import { movedTo, saveShot } from "../shot-saves";
import { UnsavedTexts } from "../unsaved-text";
import { filmSnapshot } from "./fixtures";

/** A save whose answers are given by hand. */
function byHand() {
  const waiting: Array<(done: boolean) => void> = [];
  const save = vi.fn((_text: string) => new Promise<boolean>((resolve) => waiting.push(resolve)));
  const answer = async (done: boolean) => {
    waiting.shift()?.(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { save, answer };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a text that is not saved yet", () => {
  it("is sent again when it changed while its first save was on its way", async () => {
    const texts = new UnsavedTexts();
    const { save, answer } = byHand();
    texts.type("a", "one");
    void texts.leave("a", "", save);
    texts.type("a", "one two");
    void texts.leave("a", "", save);
    expect(save.mock.calls).toEqual([["one"]]);
    const settled = vi.fn();
    void texts.settled("a").then(settled);
    await answer(true);
    expect(settled).not.toHaveBeenCalled();
    expect(save.mock.calls).toEqual([["one"], ["one two"]]);
    expect(texts.get("a")?.text).toBe("one two");
    await answer(true);
    expect(settled).toHaveBeenCalledWith(true);
    expect(texts.get("a")).toBeUndefined();
  });

  it("goes back to the old text when that was typed during the save", async () => {
    const texts = new UnsavedTexts();
    const { save, answer } = byHand();
    texts.type("a", "new");
    void texts.leave("a", "old", save);
    texts.type("a", "old");
    void texts.leave("a", "old", save);
    await answer(true);
    expect(save).toHaveBeenLastCalledWith("old");
  });

  it("stays after a failure until it was saved or given up", async () => {
    const texts = new UnsavedTexts();
    const { save, answer } = byHand();
    texts.type("a", "kept");
    void texts.leave("a", "", save);
    await answer(false);
    expect(texts.get("a")).toEqual({ text: "kept", saving: false, failed: true });
    expect(await texts.settled("a")).toBe(false);
    void texts.leave("a", "", save);
    await answer(true);
    expect(texts.get("a")).toBeUndefined();
  });

  it("is not sent when nothing changed", async () => {
    const texts = new UnsavedTexts();
    const { save } = byHand();
    texts.type("a", "same ");
    await texts.leave("a", "same", save);
    expect(save).not.toHaveBeenCalled();
    expect(texts.get("a")).toBeUndefined();
  });
});

describe("changes of a shot", () => {
  it("wait for one another, and each holds nothing but itself", async () => {
    const shot: StudioShot = filmSnapshot().shots[0];
    const sent: StudioShotChange[] = [];
    let finish: () => void = () => undefined;
    const request = vi.fn((_key: string, _method: string, input: StudioShotChange) => {
      sent.push(input);
      return new Promise((resolve) => {
        finish = () => resolve({ ok: true, value: { ...shot, ...input } });
      });
    });
    const actions = { request } as unknown as Pick<StudioActions, "request">;
    const notes = saveShot(actions, "notes", shot, { notes: "First." });
    const status = saveShot(actions, "status", shot, { status: "review" });
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    finish();
    await notes;
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    finish();
    await status;
    const { id, filmId } = shot;
    expect(sent).toEqual([
      { id, filmId, notes: "First." },
      { id, filmId, status: "review" },
    ]);
  });

  it("put a shot at any place", () => {
    expect(movedTo(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(movedTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(movedTo(["a", "b"], "a", 9)).toEqual(["b", "a"]);
  });
});

describe("a message box", () => {
  it("is empty after sending, also when it was closed meanwhile", async () => {
    const boxes = new MessageBoxes();
    boxes.change("film", (draft) => ({ ...draft, body: "Go on." }));
    let finish: (answer: { ok: true }) => void = () => undefined;
    const request = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)));
    const sent = boxes.send("film", request);
    expect(boxes.get("film").sending).toBe(true);
    expect(await boxes.send("film", request)).toBe(false);
    finish({ ok: true });
    expect(await sent).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(boxes.get("film")).toMatchObject({ draft: { body: "" }, sending: false });
  });

  it("restores the original recipient, shot and reply after a failed send was retargeted", async () => {
    const boxes = new MessageBoxes();
    const draft = {
      body: "Please review.",
      to: { everyone: false, seatIds: ["a"] },
      shotId: "s1",
      answers: { id: "m1", body: "Which scene?" },
    };
    boxes.change("film", () => draft);
    const sent = boxes.send("film", async () => ({ ok: false, error: "Try again." }));
    boxes.change("film", () => ({
      body: draft.body,
      to: { everyone: false, seatIds: ["b"] },
      shotId: "s2",
    }));
    expect(await sent).toBe(false);
    expect(boxes.get("film")).toEqual({ draft, sending: false, error: "Try again." });
    expect(boxes.lastReceivers("film")).toBeUndefined();
  });

  it("publishes the new default with the sent draft and preserves the next reply", async () => {
    const boxes = new MessageBoxes();
    const first = { everyone: false, seatIds: ["a"] };
    const next = { everyone: false, seatIds: ["b"] };
    boxes.remember("film", { everyone: true, seatIds: [] });
    boxes.change("film", () => ({ body: "First", to: first }));
    const published = vi.fn();
    boxes.subscribe(() => {
      if (!boxes.get("film").sending) published(boxes.lastReceivers("film"));
    });
    const sending = boxes.send("film", async () => ({ ok: true }), first);
    boxes.change("film", (draft) => ({ ...draft, to: next, shotId: "s2" }));
    expect(await sending).toBe(true);
    expect(published).toHaveBeenCalledWith(first);
    expect(boxes.get("film").draft).toEqual({ body: "", to: next, shotId: "s2" });
  });

  it("keeps the text and says why it was not sent", async () => {
    const boxes = new MessageBoxes();
    boxes.change("film", (draft) => ({ ...draft, body: "Go on." }));
    await boxes.send("film", async () => ({ ok: false, error: "No connection." }));
    expect(boxes.get("film")).toMatchObject({ draft: { body: "Go on." }, error: "No connection." });
    boxes.clearError("film");
    expect(boxes.get("film").error).toBeNull();
  });
});

describe("messages the person is done with", () => {
  it("reads what is usable of a damaged store", () => {
    expect(parseSettled(null).size).toBe(0);
    expect(parseSettled("{oops").size).toBe(0);
    expect(parseSettled("[1]").size).toBe(0);
    const films = parseSettled(
      JSON.stringify({ a: { upTo: 4, ids: ["m5", 6] }, b: { upTo: "x" }, c: null }),
    );
    expect(films.get("a")).toEqual({ upTo: 4, ids: ["m5"] });
    expect(films.get("b")).toEqual(NOTHING_SETTLED);
    expect(films.get("c")).toEqual(NOTHING_SETTLED);
  });
});
