/**
 * Decides whether a task is game work and how much game guidance it gets. Pure.
 *
 * Tiers, from least to most: `off`, `facts` (writing and research: the brief's facts
 * only), `labels` (media: facts, two takes and honest labels) and `full` (code and
 * general work: the brief, the working method and the verification exemptions).
 */
import type { GameBriefTier } from "../../../shared/game-brief";
import type { GameTextClassification } from "../../../shared/game-task-signals";
import type { TaskDomain } from "../../../shared/types";
import type { GameWorkspaceProbe } from "./game-workspace-signals";

export type GameActivationTier = "off" | GameBriefTier;

export interface GameActivationInput {
  text: GameTextClassification;
  skillApplied: boolean;
  probe: GameWorkspaceProbe;
  domain: TaskDomain;
  companionMode: boolean;
  textHintsWeb: boolean;
}

export interface GameActivation {
  active: boolean;
  tier: GameActivationTier;
  surface: "web" | "native" | "unknown";
  briefPresent: boolean;
  engine?: string;
  reasons: string[];
}

export const GAME_ACTIVATION_OFF: Readonly<GameActivation> = Object.freeze({
  active: false,
  tier: "off",
  surface: "unknown",
  briefPresent: false,
  reasons: [],
});

const TIER_RANK: Record<GameActivationTier, number> = { off: 0, facts: 1, labels: 2, full: 3 };

/** Domains where a game brief alone is enough to turn game mode on. */
const BRIEF_DOMAINS: ReadonlySet<TaskDomain> = new Set<TaskDomain>([
  "code",
  "operations",
  "general",
  "auto",
  "media",
]);

const WEB_TEXT_HINT = /\b(?:html|browser|canvas|web)\b/i;

/** Task text that points at a browser game (used for the surface only). */
export function gameTextHintsWeb(text: string): boolean {
  return WEB_TEXT_HINT.test(String(text ?? ""));
}

function tierForDomain(domain: TaskDomain): GameBriefTier {
  if (domain === "writing" || domain === "research") return "facts";
  if (domain === "media") return "labels";
  return "full";
}

export function resolveGameActivation(input: GameActivationInput): GameActivation {
  const { text, skillApplied, probe, domain, companionMode, textHintsWeb } = input;
  const engineMarker = probe.marker === "native" || probe.marker === "web";
  const surface: GameActivation["surface"] =
    probe.marker === "native"
      ? "native"
      : probe.marker === "web" || probe.hasRootHtml || probe.rootEntryCount <= 3 || textHintsWeb
        ? "web"
        : "unknown";
  const base = {
    surface,
    briefPresent: probe.briefPresent,
    ...(engineMarker && probe.engine ? { engine: probe.engine } : {}),
  };
  if (companionMode) {
    return { ...base, active: false, tier: "off", reasons: ["companion_mode"] };
  }

  const reasons: string[] = [];
  if (skillApplied) reasons.push("skill:game-md");
  if (text.signal === "strong") reasons.push("text:strong");
  if (text.signal === "weak" && probe.briefPresent) reasons.push("text:weak+brief");
  if (text.signal === "weak" && engineMarker) reasons.push(`text:weak+marker:${probe.marker}`);
  if (probe.briefPresent && text.signal !== "negative" && BRIEF_DOMAINS.has(domain)) {
    reasons.push(`brief+domain:${domain}`);
  }
  if (engineMarker && domain === "code" && text.signal !== "negative") {
    reasons.push(`marker:${probe.marker}+domain:code`);
  }

  if (reasons.length === 0) return { ...base, active: false, tier: "off", reasons: [] };
  return { ...base, active: true, tier: tierForDomain(domain), reasons };
}

/**
 * The more active of two results (off < facts < labels < full), with the reasons of
 * both. Game mode is only ever raised within a task; a redirect resets it instead.
 */
export function upgradeGameActivation(prev: GameActivation, next: GameActivation): GameActivation {
  const nextWins = TIER_RANK[next.tier] > TIER_RANK[prev.tier];
  const winner = nextWins ? next : prev;
  const other = nextWins ? prev : next;
  const reasons = [...new Set([...prev.reasons, ...next.reasons])].filter(
    (reason) => winner.active === false || reason !== "companion_mode",
  );
  const engine = winner.engine ?? other.engine;
  return {
    active: winner.active,
    tier: winner.tier,
    surface: winner.surface === "unknown" ? other.surface : winner.surface,
    briefPresent: prev.briefPresent || next.briefPresent,
    ...(engine ? { engine } : {}),
    reasons,
  };
}
