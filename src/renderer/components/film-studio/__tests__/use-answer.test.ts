import { describe, expect, it } from "vitest";
import { RepeatedQuestion, type Answered } from "../use-answer";

/** A question whose answers come when the test says so. */
function setup() {
  const waiting: Array<{ resolve: (value: number) => void; reject: (error: Error) => void }> = [];
  const told: Array<[Answered<number>, boolean]> = [];
  const question = new RepeatedQuestion<number>(
    () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
    (answer, more) => told.push([answer, more]),
  );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { question, waiting, told, settle };
}

describe("a question asked again and again", () => {
  it("shows an answer although a newer one is wanted, and asks one at a time", async () => {
    const { question, waiting, told, settle } = setup();
    void question.read();
    void question.read();
    void question.read();
    expect(waiting).toHaveLength(1);
    waiting[0].resolve(1);
    await settle();
    expect(told).toEqual([[{ data: 1 }, true]]);
    expect(waiting).toHaveLength(2);
    waiting[1].resolve(2);
    await settle();
    expect(told.at(-1)).toEqual([{ data: 2 }, false]);
    expect(waiting).toHaveLength(2);
  });

  it("tells a failure in words and can be asked again", async () => {
    const { question, waiting, told, settle } = setup();
    void question.read();
    waiting[0].reject(new Error("No answer."));
    await settle();
    expect(told).toEqual([[{ error: "No answer." }, false]]);
    void question.read();
    expect(waiting).toHaveLength(2);
  });

  it("says nothing after it is closed", async () => {
    const { question, waiting, told, settle } = setup();
    void question.read();
    question.close();
    waiting[0].resolve(1);
    await settle();
    expect(told).toEqual([]);
  });
});
