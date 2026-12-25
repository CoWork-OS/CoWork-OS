import { asksForSubAgentsInEnglish } from "./english-delegation-intent";
import { asksForSubAgentsInTurkish } from "./turkish-delegation-intent";

/** The text without code, quotes and what follows a colon: none of it is an instruction. */
function withoutQuotedText(text: string): string {
  return (
    String(text || "")
      .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|~~~[\s\S]*?(?:~~~|$)/g, " ")
      .replace(/^[\t ]*>.*$/gm, " ")
      .replace(
        /\x60[^\x60\n]*\x60|"[^"]*"|“[^”]*”|‘[^’]*’|«[^»]*»|(?<!\p{L})'[^'\n]*'(?!\p{L})/gu,
        " ",
      )
      // A quoted instruction or pasted example after a colon is not an imperative.
      .replace(/[:：][^.!?;]*/g, " ")
  );
}

/**
 * A local planning hint only. The caller must pass the user's request without
 * generated titles, tool output or agent notes. It grants no external authority.
 */
export function affirmativeDelegationText(text: string): string {
  const request = withoutQuotedText(text)
    // Line wrapping and commas can continue a prohibition. A new sentence,
    // semicolon or explicit contrast can introduce a distinct request.
    .replace(
      /\b(?:do\s+not|don['’]?t|must\s+not|should\s+not|never|without|no|avoid|não|nunca|sin|sem|sans|pas|nicht|kein|yapma)\b[^.!?;]*?(?=\b(?:but|however|instead)\b|[.!?;]|$)/gi,
      " ",
    );
  return request
    .split(/(?<=[.!?;])\s+/)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) =>
        !/^(?:how|what|when|who|why|where|which|whether|explain|describe|translate|quote|summari[sz]e)\b/i.test(
          sentence,
        ),
    )
    .join(" ");
}

export const DELEGATION_REQUEST_LEAD =
  "(?:^|[.!?;]\\s*|\\b(?:please|then|also|but|instead|and|let['’]?s|(?:can|could|would|will)\\s+you|i\\s+(?:want|need)\\s+you\\s+to)\\s+)(?:please\\s+)?";

// Require an agent as the object of "spawn", "use", etc. Spawning a process
// or using an API to list agents does not ask a teammate to perform work.
const AGENT = String.raw`(?:sub-?)?agents?`;
const TEAMMATE = String.raw`(?:teammates?|bots?|${AGENT}|bot team)`;
const MODIFIERS = String.raw`(?:(?!(?:to|for|of|about|with|from|into|and|or|list|show|find)\b)[\p{L}\p{N}-]+\s+){0,5}`;
const ACTION = new RegExp(
  `${DELEGATION_REQUEST_LEAD}(?:delegate\\b|(?:use|call|invoke)\\s+(?:the\\s+)?send_agent_message\\b|` +
    `(?:spawn|orchestrate|use|assign|involve|have)\\s+${MODIFIERS}${TEAMMATE}\\b|` +
    // Asking a named bot is handled by the configured team selector.
    `(?:ask|get)\\s+${MODIFIERS}${AGENT}\\b)`,
  "iu",
);

/**
 * English only, and only the verbs above: what bot conversations use. See `requestsSubAgents` for
 * the reason. Everyday wording such as "start two sub-agents" is in english-delegation-intent.ts.
 */
export function hasEnglishDelegationAction(text: string): boolean {
  return ACTION.test(affirmativeDelegationText(text));
}

/** Whether the person asked for sub-agents, in English or in Turkish. */
export function hasAffirmativeDelegationAction(text: string): boolean {
  if (hasEnglishDelegationAction(text)) return true;
  if (asksForSubAgentsInEnglish(affirmativeDelegationText(text))) return true;
  // The Turkish rules read the text as typed: the English clean-up would cut a sentence at
  // "GPU no 1". An apostrophe inside a word is made curly, or the quote rule would take the one
  // in "GPU 2'yi" for an opening quote.
  const typed = String(text || "").replace(/(?<=[\p{L}\p{N}])'(?=\p{L})/gu, "’");
  return asksForSubAgentsInTurkish(withoutQuotedText(typed));
}
