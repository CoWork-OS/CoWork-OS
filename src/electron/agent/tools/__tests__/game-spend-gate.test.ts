import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GAME_SPEND_CARD_LINES,
  GAME_SPEND_UNATTENDED_REFUSAL,
  GameSpendGuard,
  PaidGenerationReceipts,
  buildGameSpendCardLines,
  classifyPaidGenerationCall,
  decideGameSpend,
  listedPriceText,
} from "../game-spend-gate";
import { pendingCharge } from "../../../mcp/tool-costs";

const dirs: string[] = [];
function makeWorkspace(withBrief = false, brief = "# Game\n"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "game-spend-gate-"));
  dirs.push(dir);
  if (withBrief) {
    fs.mkdirSync(path.join(dir, ".cowork"));
    fs.writeFileSync(path.join(dir, ".cowork", "GAME.md"), brief);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      fs.chmodSync(path.join(dir, ".cowork"), 0o755);
    } catch {
      // Not every test changes permissions.
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const classify = (
  toolName: string,
  input: unknown = {},
  hasMcpCharge = false,
  ttsIsLocal = false,
) => classifyPaidGenerationCall({ toolName, input, hasMcpCharge, ttsIsLocal });

describe("classifyPaidGenerationCall", () => {
  it.each([
    ["mcp_meshy_text_to_3d (costed)", classify("mcp_meshy_text_to_3d", {}, true), "mcp_costed"],
    ["unknown-cost MCP (charge returned)", classify("mcp_meshy_new_tool", {}, true), "mcp_costed"],
    ["free MCP tool", classify("mcp_meshy_list_models", {}, false), null],
    ["generate_image", classify("generate_image", { prompt: "x" }), "image"],
    ["Gemini speech", classify("gemini_create_media", { kind: "audio" }), "voice"],
    ["Gemini video", classify("gemini_create_media", { kind: "video" }), "video"],
    ["Gemini image", classify("gemini_create_media", { kind: "image" }), "image"],
    ["generate_video local", classify("generate_video", { provider: "local" }), null],
    ["generate_video auto", classify("generate_video", { provider: "auto" }), "video"],
    ["generate_video no provider", classify("generate_video", {}), "video"],
    ["narration with cloud TTS", classify("generate_narration_audio", {}), "voice"],
    ["narration with local TTS", classify("generate_narration_audio", {}, false, true), null],
    ["video job read", classify("get_video_generation_job", { provider: "auto" }), null],
    ["video job cancel", classify("cancel_video_generation_job", {}), null],
    ["write_file", classify("write_file", {}), null],
  ])("%s", (_label, actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe("GameSpendGuard", () => {
  it("latches at construction when the brief exists", () => {
    const ws = makeWorkspace(true);
    const guard = new GameSpendGuard(ws);
    expect(guard.isActive(ws)).toBe(true);
    expect(guard.reason).toBe("game_brief_present");
  });

  it("stays off without a brief, latches when one appears, and never unlatches", () => {
    const ws = makeWorkspace(false);
    const guard = new GameSpendGuard(ws);
    expect(guard.isActive(ws)).toBe(false);
    fs.mkdirSync(path.join(ws, ".cowork"));
    fs.writeFileSync(path.join(ws, ".cowork", "GAME.md"), "# Game\n");
    expect(guard.isActive(ws)).toBe(true);
    fs.rmSync(path.join(ws, ".cowork", "GAME.md"));
    expect(guard.isActive(ws)).toBe(true);
  });

  it("latch() turns it on without a file", () => {
    const ws = makeWorkspace(false);
    const guard = new GameSpendGuard(ws);
    guard.latch("game_activation");
    expect(guard.isActive(ws)).toBe(true);
    expect(guard.reason).toBe("game_activation");
  });

  it("counts a symlinked .cowork as present", () => {
    const ws = makeWorkspace(false);
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "game-spend-linked-"));
    dirs.push(elsewhere);
    fs.symlinkSync(elsewhere, path.join(ws, ".cowork"));
    expect(new GameSpendGuard(ws).isActive(ws)).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)("counts an unreadable .cowork (EACCES) as present", () => {
    const ws = makeWorkspace(true);
    fs.chmodSync(path.join(ws, ".cowork"), 0o000);
    expect(new GameSpendGuard(ws).isActive(ws)).toBe(true);
  });
});

describe("card lines", () => {
  it("are constant and carry no figure from GAME.md", () => {
    for (const kind of ["mcp_costed", "image", "video", "voice"] as const) {
      for (const listed of [true, false]) {
        const lines = buildGameSpendCardLines(kind, listed);
        expect(lines.slice(0, 2)).toEqual([...GAME_SPEND_CARD_LINES.base]);
        expect(lines.join("\n")).not.toMatch(/\$\s*\d/);
        expect(lines.includes(GAME_SPEND_CARD_LINES.imageFallback)).toBe(kind === "image");
        expect(lines.includes(GAME_SPEND_CARD_LINES.noListedPrice)).toBe(!listed);
      }
    }
  });
});

describe("decideGameSpend", () => {
  it("always asks when a person can answer", () => {
    expect(
      decideGameSpend({ attended: true, listedPrice: "about 5 credits", withinVendorLimit: true }),
    ).toEqual({ action: "ask" });
    expect(
      decideGameSpend({ attended: true, listedPrice: null, withinVendorLimit: false }),
    ).toEqual({ action: "ask" });
  });

  it("runs a listed-price call within the vendor limit when no one can answer", () => {
    expect(
      decideGameSpend({ attended: false, listedPrice: "about 5 credits", withinVendorLimit: true }),
    ).toEqual({ action: "run_unattended", listedPrice: "about 5 credits" });
  });

  it("refuses unpriced or over-limit calls when no one can answer", () => {
    for (const p of [
      { attended: false, listedPrice: null, withinVendorLimit: false },
      { attended: false, listedPrice: null, withinVendorLimit: true },
      { attended: false, listedPrice: "about 5 credits", withinVendorLimit: false },
    ]) {
      expect(decideGameSpend(p)).toEqual({
        action: "refuse",
        message: GAME_SPEND_UNATTENDED_REFUSAL,
      });
    }
    expect(GAME_SPEND_UNATTENDED_REFUSAL).toBe(
      "Paid generation without a listed price needs a person to approve it in a game workspace; run this task interactively or ask the user.",
    );
  });
});

describe("listedPriceText", () => {
  const policy = {
    vendor: "Meshy",
    costs: { text_to_3d: { low: 5, high: 20 }, flat: { low: 3, high: 3 } },
    limit: 100,
    unit: "credits",
  };
  it("names a known range and nothing for unknown cost", () => {
    expect(listedPriceText(pendingCharge(policy, "t", "s", "text_to_3d"))).toBe("5–20 credits");
    expect(listedPriceText(pendingCharge(policy, "t", "s", "flat"))).toBe("about 3 credits");
    expect(listedPriceText(pendingCharge(policy, "t", "s", "brand_new_tool"))).toBeNull();
    expect(listedPriceText(null)).toBeNull();
  });
});

describe("PaidGenerationReceipts", () => {
  it("renders every outcome once and returns an empty footer afterwards", () => {
    const receipts = new PaidGenerationReceipts();
    expect(receipts.takeFooter()).toBe("");
    receipts.record("generate_image", "image", "ran");
    receipts.record("generate_video", "video", "declined");
    receipts.record("mcp_meshy_text_to_3d", "mcp_costed", "ran_unattended", {
      listedPrice: "5–20 credits",
    });
    receipts.record("generate_narration_audio", "voice", "no_approver", { unattended: true });
    receipts.record("mcp_x", "mcp_costed", "blocked");
    receipts.record("generate_image", "image", "failed");
    const footer = receipts.takeFooter();
    expect(footer.split("\n")).toEqual([
      "Paid generation in this task (recorded by CoWork OS):",
      "- generate_image (image): ran after your approval.",
      "- generate_video (video): not run: approval was declined.",
      "- mcp_meshy_text_to_3d (paid connector, listed price 5–20 credits): ran without asking (no one could approve; it has a listed price and fit the vendor's task limit).",
      "- generate_narration_audio (voice): refused: it needed a person's approval and no one could answer.",
      "- mcp_x (paid connector): not run: blocked by policy.",
      "- generate_image (image): approved but failed.",
      "Calls made from scripts, code or raw HTTP are not in this list.",
    ]);
    expect(receipts.takeFooter()).toBe("");
    receipts.record("mcp_meshy_text_to_3d", "mcp_costed", "failed", { unattended: true });
    expect(receipts.takeFooter()).toContain("ran without asking but failed");
  });
});
