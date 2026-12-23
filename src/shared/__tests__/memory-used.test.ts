import { describe, expect, it } from "vitest";
import {
  attributeMemoryUse,
  countMemoryUsedRefs,
  GAME_BRIEF_MEMORY_USED_REF,
  parseMemoryUsedRef,
  MEMORY_USED_MAX_REFS,
} from "../memory-used";

const used = (timestamp: number, surface: string, refs: unknown[]) => ({
  id: `mu-${timestamp}`,
  type: "memory_used",
  timestamp,
  payload: { surface, refs },
});
const reply = (id: string, timestamp: number, type = "assistant_message") => ({
  id,
  type,
  timestamp,
  payload: {},
});
const user = (timestamp: number) => ({ id: `u-${timestamp}`, type: "user_message", timestamp });

describe("memory used attribution", () => {
  it("gives each reply the memory used since the previous reply or user message", () => {
    const result = attributeMemoryUse("t", [
      user(1),
      used(2, "pinned_profile", ["memory:a", "memory:b"]),
      used(3, "step", ["memory:b", "archive:c"]),
      reply("r1", 4),
      used(5, "step", ["archive:d"]),
      reply("r2", 6, "task_completed"),
      reply("r3", 7),
    ]);
    expect(result.replies).toEqual({
      r1: {
        eventId: "r1",
        refs: ["memory:a", "memory:b", "archive:c"],
        surfaces: ["pinned_profile", "step"],
      },
      r2: { eventId: "r2", refs: ["archive:d"], surfaces: ["step"] },
    });
    expect(result.replyEventIds).toEqual(["r1", "r2", "r3"]);
  });

  it("drops memory of a turn that ended without a reply and orders by time", () => {
    const result = attributeMemoryUse("t", [
      reply("r2", 6),
      used(5, "chat", ["memory:new"]),
      used(2, "chat", ["memory:old"]),
      user(3),
    ]);
    expect(result.replies.r2.refs).toEqual(["memory:new"]);
  });

  it("ignores malformed refs and caps the list", () => {
    const many = Array.from({ length: MEMORY_USED_MAX_REFS + 20 }, (_, i) => `memory:m${i}`);
    const result = attributeMemoryUse("t", [
      used(1, "chat", [42, "nope", "memory:", ...many]),
      { type: "memory_used", timestamp: 2, payload: "garbage" },
      reply("r", 3),
    ]);
    expect(result.replies.r.refs).toHaveLength(MEMORY_USED_MAX_REFS);
    expect(result.replies.r.refs[0]).toBe("memory:m0");
  });

  it("parses and counts refs by lane", () => {
    expect(parseMemoryUsedRef("archive:123")).toEqual({
      ref: "archive:123",
      lane: "archive",
      id: "123",
    });
    expect(parseMemoryUsedRef("event:1")).toBeNull();
    expect(countMemoryUsedRefs(["memory:a", "memory:b", "external:x", "bad"])).toEqual({
      memory: 2,
      archive: 0,
      repo: 0,
      kit: 0,
    });
  });

  it("parses memory folder refs into the repo lane", () => {
    expect(parseMemoryUsedRef("repo:workspaces/billing-service.md#L4")).toEqual({
      ref: "repo:workspaces/billing-service.md#L4",
      lane: "repo",
      id: "workspaces/billing-service.md#L4",
    });
    expect(parseMemoryUsedRef("repo:MEMORY.md#L0")).toBeNull();
    expect(parseMemoryUsedRef("repo:MEMORY.md")).toBeNull();
    expect(parseMemoryUsedRef("repo:notes.txt#L1")).toBeNull();
    expect(
      countMemoryUsedRefs(["repo:MEMORY.md#L3", "repo:me.md#L5", "memory:a", "repo:x#L1"]),
    ).toEqual({ memory: 1, archive: 0, repo: 2, kit: 0 });
  });

  it("attributes repo refs to the reply that follows", () => {
    const result = attributeMemoryUse("t", [
      {
        type: "memory_used",
        timestamp: 1,
        payload: { surface: "memory_repo", refs: ["repo:MEMORY.md#L3", "repo:MEMORY.md#L3"] },
      },
      { id: "r", type: "assistant_message", timestamp: 2 },
    ]);
    expect(result.replies.r).toEqual({
      eventId: "r",
      refs: ["repo:MEMORY.md#L3"],
      surfaces: ["memory_repo"],
    });
  });

  it("parses top-level kit files into the kit lane", () => {
    expect(GAME_BRIEF_MEMORY_USED_REF).toBe("kit:.cowork/GAME.md");
    expect(parseMemoryUsedRef("kit:.cowork/GAME.md")).toEqual({
      ref: "kit:.cowork/GAME.md",
      lane: "kit",
      id: "GAME.md",
    });
    expect(parseMemoryUsedRef("kit:../GAME.md")).toBeNull();
    expect(parseMemoryUsedRef("kit:.cowork/a/b.md")).toBeNull();
    expect(parseMemoryUsedRef("kit:.cowork/../GAME.md")).toBeNull();
    expect(parseMemoryUsedRef("kit:.cowork/game.md")).toBeNull();
    expect(parseMemoryUsedRef(`kit:.cowork/${"A".repeat(40)}.md`)).toBeNull();
    expect(parseMemoryUsedRef("kit:.cowork/GAME.txt")).toBeNull();
    expect(countMemoryUsedRefs(["kit:.cowork/GAME.md", "memory:a", "kit:game.md"])).toEqual({
      memory: 1,
      archive: 0,
      repo: 0,
      kit: 1,
    });
  });

  it("keeps kit refs when attributing a reply", () => {
    const result = attributeMemoryUse("t", [
      user(1),
      used(2, "game_brief", [GAME_BRIEF_MEMORY_USED_REF, "kit:../x.md", "memory:a"]),
      reply("r", 3),
    ]);
    expect(result.replies.r).toEqual({
      eventId: "r",
      refs: [GAME_BRIEF_MEMORY_USED_REF, "memory:a"],
      surfaces: ["game_brief"],
    });
  });
});
