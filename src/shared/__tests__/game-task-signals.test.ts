import { describe, expect, it } from "vitest";
import { classifyGameTaskText } from "../game-task-signals";

describe("classifyGameTaskText", () => {
  it.each([
    "Build a tiny platformer with a jump button",
    "make me a snake game",
    "fix the CharacterBody2D jump",
    "Read GAME.md and build the smallest playable version",
    "playtest my level",
    "my Godot project",
    "the boss fight in Unreal Engine stutters",
    "update player.gd so the dash cools down",
    "port the game to the web",
  ])("is strong for %j", (text) => {
    const result = classifyGameTaskText(text);
    expect(result.signal).toBe("strong");
    expect(result.matches.length).toBeGreaterThan(0);
  });

  it.each(["the player feels floaty", "my game", "add a pause menu to the game"])(
    "is weak for %j",
    (text) => {
      expect(classifyGameTaskText(text).signal).toBe("weak");
    },
  );

  it.each([
    "game plan for Q3",
    "explain game theory",
    "gamification ideas",
    "GameDay runbook",
    "Unity Catalog permissions",
    "games industry market report",
    "zero-sum game",
    "who won the game last night",
    "pull the playable ads report",
  ])("is negative or none for %j", (text) => {
    const result = classifyGameTaskText(text);
    expect(["negative", "none"]).toContain(result.signal);
    expect(result.matches).toEqual([]);
  });

  it.each([
    "round the totals to match 3 decimal places",
    "build a dashboard for the games team",
    "create a slide deck for the games team",
    "send the games team the Q3 numbers",
    "create an invite for board games night",
    "plan our board games night",
    "make a poster for game night",
  ])("is not strong for %j (another sense of match 3 or games)", (text) => {
    expect(classifyGameTaskText(text).signal).not.toBe("strong");
  });

  it.each([
    "make a match-3 game",
    "build a match 3 puzzle for the browser",
    "build a simple browser puzzle game",
    "create a small 2D space shooter game",
    "make games for kids",
  ])("stays strong for %j", (text) => {
    expect(classifyGameTaskText(text).signal).toBe("strong");
  });

  it("reports negative when only another sense of game was present", () => {
    expect(classifyGameTaskText("explain game theory").signal).toBe("negative");
    expect(classifyGameTaskText("summarize the quarterly numbers").signal).toBe("none");
    expect(classifyGameTaskText("").signal).toBe("none");
  });

  it("still finds a real signal next to a stripped phrase", () => {
    expect(classifyGameTaskText("our game plan: ship the Godot build").signal).toBe("strong");
    expect(classifyGameTaskText("game theory aside, my game crashes").signal).toBe("weak");
  });

  it("only counts engine identifiers with their exact case", () => {
    expect(classifyGameTaskText("the GameObject is null").signal).toBe("strong");
    expect(classifyGameTaskText("the gameobject is null").signal).not.toBe("strong");
    expect(classifyGameTaskText("set up a UCLASS for the pickup").signal).toBe("strong");
  });

  it("returns at most eight unique matches", () => {
    const text =
      "platformer roguelike metroidvania tilemap hitbox gameplay gamedev playtest playthrough sprite sheet godot phaser platformer";
    const result = classifyGameTaskText(text);
    expect(result.matches.length).toBeLessThanOrEqual(8);
    expect(new Set(result.matches).size).toBe(result.matches.length);
  });
});
