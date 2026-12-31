import { expect, it } from "vitest";
import { keysFor, SIMULATOR_KEYS } from "../simulator-keys";

it("has a key for everything an American keyboard types", () => {
  const typeable = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index));
  const keys = typeable.map((character) => keysFor(character)?.[0]);
  expect(keys).not.toContain(undefined);
  // No two characters share a key.
  expect(new Set(keys.map(String)).size).toBe(95);
});

it("presses the right ones", () => {
  expect(keysFor("aZ1!0)")).toEqual([
    [4, 0],
    [29, 2],
    [30, 0],
    [30, 2],
    [39, 0],
    [39, 2],
  ]);
  expect(keysFor("-_=+[{]}\\|;:'\"`~,<.>/?")).toEqual(
    [45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56].flatMap((key) => [
      [key, 0],
      [key, 2],
    ]),
  );
  expect(keysFor(" \t\n")).toEqual([
    [44, 0],
    [43, 0],
    [40, 0],
  ]);
  expect(keysFor("aé")).toBeUndefined();
  expect(SIMULATOR_KEYS.backspace).toEqual([42, 0]);
});
