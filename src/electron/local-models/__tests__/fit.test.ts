import { describe, expect, it } from "vitest";
import { contextThatFits, MIN_CONTEXT_TOKENS, memoryNeeded, recommend } from "../fit";
import { appleModelMemory } from "../hardware";

const GIB = 1024 ** 3;
const model = (gib: number, maxContextTokens = 262_144) => ({
  sizeBytes: gib * GIB,
  maxContextTokens,
  bytesPerContextToken: 32 * 1024,
  overheadBytes: GIB / 2,
});
const memory = (gib: number) => ({ modelMemoryBytes: gib * GIB });

describe("memory a model may take on a Mac", () => {
  it("follows the share macOS gives the GPU", () => {
    expect(appleModelMemory(24 * GIB)).toBe(16 * GIB);
    expect(appleModelMemory(64 * GIB)).toBe(48 * GIB);
  });

  it("leaves at least 4 GB for the rest of the computer", () => {
    expect(appleModelMemory(8 * GIB)).toBe(4 * GIB);
    expect(appleModelMemory(16 * GIB, 15 * 1024)).toBe(12 * GIB);
    expect(appleModelMemory(2 * GIB)).toBe(0);
  });

  it("respects a limit the person set", () => {
    expect(appleModelMemory(64 * GIB, 20 * 1024)).toBe(20 * GIB);
  });
});

describe("whether a model fits", () => {
  it("takes the longest context that fits", () => {
    // 4 GiB of weights, 0.5 GiB besides, and 1, 2 or 4 GiB for the context.
    expect(contextThatFits(model(4), memory(9))).toBe(131_072);
    expect(contextThatFits(model(4), memory(8))).toBe(65_536);
    expect(contextThatFits(model(4), memory(5.5))).toBe(MIN_CONTEXT_TOKENS);
  });

  it("does not fit when only a context too short to work with would", () => {
    expect(contextThatFits(model(4), memory(5.4))).toBeNull();
    expect(contextThatFits(model(1, 16_384), memory(64))).toBeNull();
  });

  it("stays within the context the model was made for", () => {
    expect(contextThatFits(model(4, 65_536), memory(64))).toBe(65_536);
  });

  it("counts weights, context and what the engine needs", () => {
    expect(memoryNeeded(model(4), 65_536)).toBe(6.5 * GIB);
  });

  it("does not recommend one that only just fits when another has room", () => {
    const [large, small] = [model(20), model(4)];
    // 20 GB and half a GB, with 1 GB for each 32,768 tokens.
    expect(contextThatFits(large, memory(22))).toBe(32_768);
    expect(recommend([large, small], memory(22))).toBe(small);
    expect(recommend([large], memory(22))).toBe(large);
  });

  it("recommends the best model that fits, or none", () => {
    const [large, small] = [model(20), model(4)];
    expect(recommend([large, small], memory(48))).toBe(large);
    expect(recommend([large, small], memory(10))).toBe(small);
    expect(recommend([large, small], memory(4))).toBeNull();
  });
});
