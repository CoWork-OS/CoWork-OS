/**
 * Lint checks for the workspace game brief (`.cowork/GAME.md`).
 *
 * The secret patterns are deliberately narrow: a brief talks about keys, doors and
 * passwords inside the game, so only shapes that look like real credentials or signed
 * links are flagged. The spend checks only warn; the brief never approves anything.
 */
import { classifyGameDoc, parseGameBrief, parseSpendCeiling } from "../../shared/game-brief";
import type { KitLintIssue } from "./kit-linter";
import type { ParsedKitDoc } from "./kit-parser";

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Z][A-Z0-9_]*(KEY|TOKEN|SECRET)\s*=\s*\S{8,}/,
  /[0-9a-f]{8}-[0-9a-f-]{27}:[0-9a-f]{32,}/,
  /X-Amz-Signature=|X-Goog-Signature=/,
  /[?&](sig|signature|token)=[^&\s]{16,}/,
];

const SPEND_APPROVAL_WORDING = /approved[_ ]?(cap|budget|spend)|pre-?approved|auto-?approve/i;

export function lintGameBrief(doc: ParsedKitDoc): KitLintIssue[] {
  const issues: KitLintIssue[] = [];
  const raw = doc.rawBody;

  if (SECRET_PATTERNS.some((pattern) => pattern.test(raw))) {
    issues.push({
      level: "error",
      code: "possible_secret",
      message: `${doc.file} appears to contain a key, token or signed link`,
    });
  }

  if (classifyGameDoc(raw, Buffer.byteLength(raw, "utf8")) === "guide") {
    issues.push({
      level: "warning",
      code: "game_guide_pasted",
      message:
        "GAME.md looks like a long guide; keep only this game's facts here (the method lives in the game-md skill).",
    });
  }

  if (SPEND_APPROVAL_WORDING.test(raw)) {
    issues.push({
      level: "warning",
      code: "game_spend_approval_wording",
      message: "Paid calls are approved on each call's card, not in this file.",
    });
  }

  const ceiling = parseSpendCeiling(parseGameBrief(raw).values.spendCeiling);
  if (ceiling.kind === "invalid") {
    issues.push({
      level: "warning",
      code: "game_spend_ceiling_invalid",
      message: `The paid generation ceiling "${ceiling.text}" is not an amount; write a figure such as $0 or $5.`,
    });
  }

  return issues;
}
