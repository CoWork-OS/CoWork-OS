import { describe, expect, it } from "vitest";
import { ChangeQueue } from "../change-queue";

interface Note {
  body: string;
  done: boolean;
}

/** A store that answers later, and a window that never hears of what was saved. */
function setup(known: Note = { body: "old", done: false }) {
  const queue = new ChangeQueue<Note>();
  const sent: Note[] = [];
  const answers: boolean[] = [];
  const change = (part: Partial<Note>) =>
    queue.change(
      part,
      () => known,
      async (value) => {
        await Promise.resolve();
        sent.push(value);
        return answers.shift() ?? true;
      },
    );
  return { queue, sent, answers, change };
}

describe("changes to one stored thing", () => {
  it("keeps the new text of a note that is checked off right after it", async () => {
    const { change, sent } = setup();
    await Promise.all([change({ body: "new" }), change({ done: true })]);
    expect(sent).toEqual([
      { body: "new", done: false },
      { body: "new", done: true },
    ]);
  });

  it("does not carry on what was refused", async () => {
    const { change, sent, answers } = setup();
    answers.push(false);
    expect(await Promise.all([change({ body: "new" }), change({ done: true })])).toEqual([
      false,
      true,
    ]);
    expect(sent.at(-1)).toEqual({ body: "old", done: true });
  });

  it("lets go of what the window knows by now", async () => {
    const known = { body: "old", done: false };
    const { queue, change, sent } = setup(known);
    await change({ body: "new" });
    known.body = "new";
    queue.seen((key, value) => known[key] === value);
    known.body = "from elsewhere";
    await change({ done: true });
    expect(sent.at(-1)).toEqual({ body: "from elsewhere", done: true });
  });

  it("turns two machines off one after the other", async () => {
    const queue = new ChangeQueue<Record<string, boolean>>();
    const lists: string[][] = [];
    const off = (id: string) =>
      queue.change(
        { [id]: false },
        () => ({ a: true, b: true }),
        async (machines) => {
          lists.push(Object.keys(machines).filter((key) => machines[key]));
          return true;
        },
      );
    await Promise.all([off("a"), off("b")]);
    expect(lists).toEqual([["b"], []]);
  });

  it("waits for what is on its way and forgets an older refusal", async () => {
    const { queue, change, answers } = setup();
    expect(await queue.settled()).toBe(true);
    answers.push(false);
    void change({ body: "new" });
    expect(await queue.settled()).toBe(false);
    expect(await queue.settled()).toBe(true);
  });
});
