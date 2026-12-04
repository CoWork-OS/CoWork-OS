/**
 * Words and names speech-to-text should get right (Settings > Voice > Vocabulary): people,
 * products, jargon. They are sent to the provider as its transcription hint, which is short,
 * so the list is kept small.
 */

export const VOCABULARY_MAX_ENTRIES = 100;
export const VOCABULARY_MAX_ENTRY_CHARS = 40;
/** The hint stays well inside the provider's limit (about 224 tokens). */
const VOCABULARY_PROMPT_MAX_CHARS = 600;

/** Plain-text entries, trimmed, each once (ignoring case), capped in count and length. */
export function normalizeVocabulary(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const word = entry
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, VOCABULARY_MAX_ENTRY_CHARS)
      .trim();
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push(word);
    if (out.length >= VOCABULARY_MAX_ENTRIES) break;
  }
  return out;
}

/** One entry per line, as the Settings field shows them. */
export function parseVocabularyText(text: string): string[] {
  return normalizeVocabulary(String(text || "").split(/\r?\n|,/));
}

/** The transcription hint for these words, or undefined when there are none. */
export function vocabularyPrompt(words: unknown): string | undefined {
  const list = normalizeVocabulary(words);
  let prompt = "";
  for (const word of list) {
    const next = prompt ? `${prompt}, ${word}` : word;
    if (next.length > VOCABULARY_PROMPT_MAX_CHARS) break;
    prompt = next;
  }
  return prompt ? `${prompt}.` : undefined;
}
