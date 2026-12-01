import { describe, expect, it } from "vitest";
import {
  VOCABULARY_MAX_ENTRIES,
  normalizeVocabulary,
  parseVocabularyText,
  vocabularyPrompt,
} from "../dictation-vocabulary";

describe("dictation vocabulary", () => {
  it("keeps plain words, each once ignoring case, trimmed and capped", () => {
    expect(
      normalizeVocabulary([
        " Priya  Raman ",
        "priya raman",
        "Kuber" + String.fromCharCode(0x202e) + "netes",
        3,
        "",
      ]),
    ).toEqual(["Priya Raman", "Kuber netes"]);
    expect(normalizeVocabulary("not a list")).toEqual([]);
    expect(normalizeVocabulary(["x".repeat(80)])[0]).toHaveLength(40);
    const many = Array.from({ length: 150 }, (_, index) => `word${index}`);
    expect(normalizeVocabulary(many)).toHaveLength(VOCABULARY_MAX_ENTRIES);
  });

  it("reads one entry per line or comma", () => {
    expect(parseVocabularyText("CoWork OS\nKubernetes, Priya Raman\n\n")).toEqual([
      "CoWork OS",
      "Kubernetes",
      "Priya Raman",
    ]);
  });

  it("joins the words into a short hint, or none", () => {
    expect(vocabularyPrompt(["CoWork OS", "Kubernetes"])).toBe("CoWork OS, Kubernetes.");
    expect(vocabularyPrompt([])).toBeUndefined();
    const long = Array.from({ length: 100 }, (_, index) => `longishword${index}`);
    expect((vocabularyPrompt(long) ?? "").length).toBeLessThanOrEqual(601);
  });
});
