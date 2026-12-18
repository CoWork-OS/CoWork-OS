/**
 * Does a task's text talk about making or fixing a video game?
 *
 * Pure and shared. Phrases that use "game" in another sense (a game plan, game theory,
 * a sports result, games-industry research) are stripped first, so they can neither
 * activate game mode on their own nor hide a real signal elsewhere in the text.
 */

export type GameTextSignal = "strong" | "weak" | "negative" | "none";

export interface GameTextClassification {
  signal: GameTextSignal;
  /** Matched phrases (strong first, then weak), unique, at most GAME_TEXT_MAX_MATCHES. */
  matches: string[];
}

const GAME_TEXT_MAX_MATCHES = 8;
/** Longest text examined; task prompts beyond this add little signal. */
const GAME_TEXT_MAX_CHARS = 20_000;

const NEGATIVE_PATTERNS: readonly RegExp[] = [
  /\bgame[\s-]?plan(?:s|ning|ned)?\b/gi,
  /\bgame[\s-]theor(?:y|ies|etic|etical)\b/gi,
  /\bgamif\w*/gi,
  /\bgame[\s-]?chang(?:er|ers|ing)\b/gi,
  /\bgame[\s-]?days?\b/gi,
  /\bend[\s-]?games?\b/gi,
  /\bahead of the game\b/gi,
  /\bname of the game\b/gi,
  /\b(?:long|zero[\s-]sum|blame|waiting|numbers|guessing|shell|power)\s+games?\b/gi,
  /\bmind\s+games\b/gi,
  /\bfair\s+game\b/gi,
  /\bgame\s+of\s+thrones\b/gi,
  /\bgames?\s+(?:industry|market|sales|revenue)\b/gi,
  /\bunity\s+catalog\b/gi,
  /\bplayable\s+ads?\b/gi,
  /\bwho\s+won\s+the\s+game\b/gi,
  /\bthe\s+game\s+(?:last\s+night|tonight|today)\b/gi,
  /\bgames?\s+(?:score|scores|schedule|tickets|odds)\b/gi,
  // A team, night or department named after games is not a request to make one.
  /\b(?:board\s+|card\s+)?games?\s+(?:team|teams|nights?|department|division|group|org|room)\b/gi,
];

const STRONG_PATTERNS: readonly RegExp[] = [
  /\bgame\.md\b/gi,
  /\b(?:godot|gdscript|phaser|pixi(?:\.?js)?|babylon(?:\.?js)?|kaboom(?:\.js)?|kaplay|excalibur(?:\.js)?|bevy|love2d|pygame|monogame|gamemaker|defold|raylib|rpg\s+maker)\b/gi,
  /\bpico-8\b/gi,
  /\bunity\s+(?:engine|editor|project|scene|prefab|urp|hdrp)s?\b/gi,
  /\bmonobehaviou?r\b/gi,
  /\bunreal\s+(?:engine|editor|project|blueprints?)\b/gi,
  /\bue[45]\b/gi,
  /\bgameplay\b/gi,
  /\bgamedev\b/gi,
  /\bgame\s+(?:loop|feel|jam|design|mechanics?|prototype|levels?|scenes?|brief)\b/gi,
  /\bplatformers?\b/gi,
  /\brogue(?:like|lite)s?\b/gi,
  /\bmetroidvanias?\b/gi,
  /\bbullet[\s-]hell\b/gi,
  /\btower[\s-]defen[cs]e\b/gi,
  // "match-3" / "match3" name the genre; "match 3" with a space only next to a game word
  // ("match 3 decimal places" is not a game).
  /\bmatch-?3\b/gi,
  /\bmatch\s+3\s+(?:games?|puzzles?|style|clones?|mechanics?|levels?)\b/gi,
  /\bvisual\s+novels?\b/gi,
  /\bside[\s-]?scrollers?\b/gi,
  /\bendless\s+runners?\b/gi,
  /\bplay[\s-]?test(?:s|ing|ed)?\b/gi,
  /\bplaythroughs?\b/gi,
  /\bdoor\s+(?:test|exercise)\b/gi,
  /\btilemaps?\b/gi,
  /\bsprite\s?sheets?\b/gi,
  /\bhitbox(?:es)?\b/gi,
  /\bboss\s+fights?\b/gi,
  /\bplayable\s+(?:version|build|prototype|demo)\b/gi,
  /\bsmallest\s+playable\b/gi,
  /\w\.(?:gd|tscn|tres|unity|prefab|uasset|umap|uproject)\b/gi,
  // A making verb, at most five words, then "game": "make me a snake game", "port the game".
  // A preposition in between means the game is not the object ("build a dashboard for the
  // games ..."), so the window stops there.
  /\b(?:make|making|build|building|create|creating|code|coding|prototype|finish|port)\s+(?:(?!(?:for|about|with|of|on|in|from|to|at|by|and|or|but|than|into|per|via)\b)[\w'-]+\s+){0,5}games?\b/gi,
];

/** Engine identifiers that only count with their exact capitalisation. */
const CASE_SENSITIVE_STRONG: readonly RegExp[] = [
  /\b(?:GameManager|GameObject|CharacterBody[23]D|Node2D|AActor|UCLASS)\b/g,
];

const WEAK_PATTERNS: readonly RegExp[] = [
  /\bgames?\b/gi,
  /\bplayable\b/gi,
  /\bplayer\s+(?:moves|jumps|character|feels|controls?)\b/gi,
  /\bfloaty\b/gi,
  /\blevels?\b/gi,
  /\bcontrols\b/gi,
];

function collect(text: string, patterns: readonly RegExp[], into: string[]): void {
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const found = match[0].replace(/\s+/g, " ").trim();
      if (found && !into.includes(found)) into.push(found);
    }
  }
}

export function classifyGameTaskText(text: string): GameTextClassification {
  let rest = String(text ?? "").slice(0, GAME_TEXT_MAX_CHARS);
  let negative = false;
  for (const pattern of NEGATIVE_PATTERNS) {
    pattern.lastIndex = 0;
    rest = rest.replace(pattern, () => {
      negative = true;
      // Keep sentence boundaries so later matches cannot bridge a stripped span.
      return " . ";
    });
  }

  const strong: string[] = [];
  collect(rest, STRONG_PATTERNS, strong);
  collect(rest, CASE_SENSITIVE_STRONG, strong);
  if (strong.length > 0) {
    return { signal: "strong", matches: strong.slice(0, GAME_TEXT_MAX_MATCHES) };
  }
  const weak: string[] = [];
  collect(rest, WEAK_PATTERNS, weak);
  if (weak.length > 0) {
    return { signal: "weak", matches: weak.slice(0, GAME_TEXT_MAX_MATCHES) };
  }
  return { signal: negative ? "negative" : "none", matches: [] };
}
