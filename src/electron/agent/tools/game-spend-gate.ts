/**
 * Paid generation in a game workspace.
 *
 * A workspace with `.cowork/GAME.md` (or a task that turned game activation on) is where
 * an agent is most tempted to loop on paid image, video, voice and 3D generation. This
 * module decides which calls are paid, whether the game context is on, what the approval
 * card says and what the end-of-task receipt lists. The registry wires it in after the
 * ToolPolicyPipeline decision: it can only add an ask or a refusal, never an allow, and it
 * never reads any number from GAME.md or changes `ToolCostPolicy.limit` (0 means "off").
 *
 * Attended and unattended runs differ (owner decision, 2026-12-18):
 * - When a person can answer, every paid call asks explicitly, one approval per call.
 * - When no one can answer, a call with a listed price that fits the vendor's existing
 *   per-task limit runs as it would outside a game workspace and is recorded; any other
 *   paid call (no listed price, unknown cost or over the limit) is refused, not queued.
 */
import { gameBriefExistsFailClosed } from "../../context/game-brief-file";
import { costSentence, type PendingCharge } from "../../mcp/tool-costs";

export type PaidGenerationKind = "mcp_costed" | "image" | "video" | "voice";

/**
 * Which kind of paid generation a call is, or null for a call that spends nothing.
 * `hasMcpCharge` is true when the MCP server's cost policy returned a charge for the call,
 * which includes tools of unknown cost; free tools return no charge.
 */
export function classifyPaidGenerationCall(p: {
  toolName: string;
  input: unknown;
  hasMcpCharge: boolean;
  ttsIsLocal: boolean;
}): PaidGenerationKind | null {
  if (p.hasMcpCharge) return "mcp_costed";
  const input =
    p.input && typeof p.input === "object" ? (p.input as Record<string, unknown>) : undefined;
  switch (p.toolName) {
    case "gemini_create_media":
      return input?.kind === "audio" ? "voice" : input?.kind === "video" ? "video" : "image";
    case "generate_image":
      return "image";
    case "generate_video":
      // Mirrors the registry's own split: a local render never reaches a paid service.
      return input?.provider === "local" ? null : "video";
    case "generate_narration_audio":
      return p.ttsIsLocal ? null : "voice";
    default:
      return null;
  }
}

/**
 * Whether the game context is on for a task. It latches: once a brief was seen (or game
 * activation latched it), deleting the file mid-task cannot lift the gate. Presence checks
 * fail closed, so a linked `.cowork` or a permission error counts as present.
 */
export class GameSpendGuard {
  private latched: boolean;
  private latchedReason: string | null;

  constructor(workspacePath: string) {
    this.latched = gameBriefExistsFailClosed(workspacePath);
    this.latchedReason = this.latched ? "game_brief_present" : null;
  }

  isActive(workspacePath: string): boolean {
    if (this.latched) return true;
    if (gameBriefExistsFailClosed(workspacePath)) this.latch("game_brief_present");
    return this.latched;
  }

  latch(reason: string): void {
    if (this.latched) return;
    this.latched = true;
    this.latchedReason = reason || "latched";
  }

  /** True once latched; unlike isActive, this never touches the filesystem. */
  get isLatched(): boolean {
    return this.latched;
  }

  get reason(): string | null {
    return this.latchedReason;
  }
}

/** Constant card lines; none of them ever carries a figure from GAME.md. */
export const GAME_SPEND_CARD_LINES = {
  base: [
    "Game workspace: this approval covers this one paid generation call; the next one asks again.",
    "A spending figure in GAME.md is a note, not an approval.",
  ],
  imageFallback:
    "If the first image service does not answer in time, CoWork OS may try the next configured one, and both can bill.",
  noListedPrice:
    "CoWork OS has no listed price for this call. Ask for the price before you allow it; a run no one can answer refuses calls like this.",
} as const;

export function buildGameSpendCardLines(
  kind: PaidGenerationKind,
  hasListedPrice: boolean,
): string[] {
  const lines: string[] = [...GAME_SPEND_CARD_LINES.base];
  if (kind === "image") lines.push(GAME_SPEND_CARD_LINES.imageFallback);
  if (!hasListedPrice) lines.push(GAME_SPEND_CARD_LINES.noListedPrice);
  return lines;
}

/** The error an unattended game task gets for a paid call it may not make on its own. */
export const GAME_SPEND_UNATTENDED_REFUSAL =
  "Paid generation without a listed price needs a person to approve it in a game workspace; run this task interactively or ask the user.";

/** A costed MCP call's listed price as receipt text ("about 20 credits"), or null. */
export function listedPriceText(charge: PendingCharge | null | undefined): string | null {
  if (!charge || charge.unknown) return null;
  return costSentence(charge)
    .replace(/^Costs\s+/, "")
    .replace(/\.$/, "");
}

export type GameSpendDecision =
  | { action: "ask" }
  | { action: "run_unattended"; listedPrice: string }
  | { action: "refuse"; message: string };

/**
 * What the gate does with a paid call in an active game context, after the pipeline has
 * allowed or asked. Attended calls always ask. Unattended calls run only with a listed
 * price inside the vendor's per-task limit (booked exactly as outside a game workspace);
 * everything else is refused.
 */
export function decideGameSpend(p: {
  attended: boolean;
  listedPrice: string | null;
  withinVendorLimit: boolean;
}): GameSpendDecision {
  if (p.attended) return { action: "ask" };
  if (p.listedPrice !== null && p.withinVendorLimit) {
    return { action: "run_unattended", listedPrice: p.listedPrice };
  }
  return { action: "refuse", message: GAME_SPEND_UNATTENDED_REFUSAL };
}

export type PaidGenerationOutcome =
  | "blocked"
  | "declined"
  | "no_approver"
  | "ran"
  | "ran_unattended"
  | "failed";

interface PaidGenerationReceipt {
  toolName: string;
  kind: PaidGenerationKind;
  outcome: PaidGenerationOutcome;
  listedPrice?: string;
  unattended: boolean;
  reported: boolean;
}

const KIND_LABEL: Record<PaidGenerationKind, string> = {
  mcp_costed: "paid connector",
  image: "image",
  video: "video",
  voice: "voice",
};

function describeOutcome(receipt: PaidGenerationReceipt): string {
  switch (receipt.outcome) {
    case "ran":
      return "ran after your approval";
    case "ran_unattended":
      return "ran without asking (no one could approve; it has a listed price and fit the vendor's task limit)";
    case "declined":
      return "not run: approval was declined";
    case "blocked":
      return "not run: blocked by policy";
    case "no_approver":
      return "refused: it needed a person's approval and no one could answer";
    case "failed":
      return receipt.unattended ? "ran without asking but failed" : "approved but failed";
  }
}

/** Per-task record of paid generation calls the registry saw, for the completion footer. */
export class PaidGenerationReceipts {
  private readonly entries: PaidGenerationReceipt[] = [];

  record(
    toolName: string,
    kind: PaidGenerationKind,
    outcome: PaidGenerationOutcome,
    detail: { listedPrice?: string | null; unattended?: boolean } = {},
  ): void {
    this.entries.push({
      toolName,
      kind,
      outcome,
      ...(detail.listedPrice ? { listedPrice: detail.listedPrice } : {}),
      unattended: detail.unattended === true || outcome === "ran_unattended",
      reported: false,
    });
  }

  /** Footer text for calls not yet reported, or "" when there is nothing new. */
  takeFooter(): string {
    const pending = this.entries.filter((entry) => !entry.reported);
    if (pending.length === 0) return "";
    for (const entry of pending) entry.reported = true;
    const bullets = pending.map((entry) => {
      const price = entry.listedPrice ? `, listed price ${entry.listedPrice}` : "";
      return `- ${entry.toolName} (${KIND_LABEL[entry.kind]}${price}): ${describeOutcome(entry)}.`;
    });
    return [
      "Paid generation in this task (recorded by CoWork OS):",
      ...bullets,
      "Calls made from scripts, code or raw HTTP are not in this list.",
    ].join("\n");
  }
}
