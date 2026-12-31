/**
 * Whether a message corrects what the agent just did. Patterns only, no model call.
 *
 * It feeds the memory archive (AgentDaemon.captureToMemory) and skill drafts
 * (skills/SkillDraftService.ts). Both treat a hit as "the person said the result was wrong", so
 * a pattern belongs here only when ordinary requests don't contain it. Callers decide whose
 * words they pass: a skill draft passes only text the person typed.
 */

const ENGLISH = [
  /\bno[,.]?\s+(do it|try|use|make|that['’]?s not|wrong)\b/i,
  /\bthat['’]?s\s+wrong\b/i,
  /\bactually\s+i\s+meant\b/i,
  /\bnot\s+like\s+that\b/i,
  /\binstead\s+of\s+that\b/i,
  /\byou\s+should\s+have\b/i,
  /\bthe\s+correct\s+way\s+is\b/i,
  /\bdon['’]?t\s+do\s+that\b/i,
  /\bstop\b.*\binstead\b/i,
  /\bwrong\s+approach\b/i,
  /\bi\s+didn['’]?t\s+(mean|ask|want)\b/i,
  /\bnot\s+what\s+i\s+(meant|asked|wanted)\b/i,
];

/** Written for `foldTurkish` text: lower case, without dots and accents. */
const TURKISH = [
  // "Hayır, öyle değil", "Hayır, yanlış", "Hayır, şunu kullan". The last one needs its comma:
  // "hayır" also means charity, as in "hayır kurumları için bir liste yap".
  /\bhayir[,.!]?\s+(oyle|boyle|bu|o)\s+degil\b/,
  /\bhayir[,.!]?\s+(yanlis|olmamis|olmadi)\b/,
  /\bhayir[,.!]\s+(\S+\s+){1,4}(kullan|kullanin|yap|yapin|yaz|yazin|dene|deneyin)\b/,
  // "Bu yanlış." but not "bu yanlış anlaşılmayı düzelt" or "bu yanlış mı?"
  /\b(bu|o)\s+yanlis\s*([,.!;:]|$)/,
  /\byanlis\s+(yaptin|yapmissin|olmus|oldu|anladin|anlamissin|yazdin|yazmissin)\b(?!\s+mi)/,
  // "Öyle değil, ..." only at the start: later in a sentence it often compares two things
  /^\s*(oyle|boyle)\s+degil\b(?!\s+mi)/,
  // "Bunu istemedim", "Onu kastetmedim", "İstediğim bu değil"
  /\b(bunu|onu|boyle|oyle)\s+(istemedim|istememistim|demedim|kastetmedim)\b/,
  /\b(bunu|onu)\s+demek\s+istemedim\b/,
  /\bistedigim\s+(bu|o|boyle|oyle)\s+degil(di)?\b(?!\s+mi)/,
  // "Şöyle yapmalıydın", "Doğrusu şöyle", "Öyle yapma"
  /\b(yapmaliydin|kullanmaliydin|yazmaliydin)\b/,
  /\bdogrusu\s+(su|soyle)\b/,
  /\b(oyle|boyle)\s+(yapma|yazma|olmaz)\b/,
];

/**
 * "HAYIR", "Hayır" and "hayir" all become "hayir". Many people type Turkish without its own
 * letters, and `\b` and the `i` flag only understand a-z.
 */
function foldTurkish(text: string): string {
  return text.toLocaleLowerCase("tr").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
}

/** True when `text` reads as a correction of the agent's last work. */
export function detectsCorrection(text: string): boolean {
  if (ENGLISH.some((pattern) => pattern.test(text))) return true;
  const folded = foldTurkish(text);
  return TURKISH.some((pattern) => pattern.test(folded));
}
