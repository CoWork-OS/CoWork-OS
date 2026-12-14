import { describe, it, expect } from "vitest";

import {
  createLocalEmbedding,
  createCosineScorer,
  cosineSimilarity,
  prepareEmbedding,
  tokenizeForLocalEmbedding,
} from "../local-embedding";

describe("local-embedding", () => {
  it.each(["release notes update", Array.from({ length: 300 }, (_, i) => "topic" + i).join(" ")])(
    "matches dense cosine scores exactly for cached, zero, and older short vectors (%#)",
    (text) => {
      const query = createLocalEmbedding(text);
      const score = createCosineScorer(query);
      const candidate = createLocalEmbedding("release notes draft");
      for (const vector of [
        candidate,
        Float32Array.from(candidate),
        candidate.slice(0, 149),
        new Float32Array(256),
        [],
      ]) {
        expect(score(prepareEmbedding(vector))).toBe(cosineSimilarity(query, vector));
        expect(score({ embedding: vector })).toBe(cosineSimilarity(query, vector));
      }
    },
  );

  it("produces deterministic fixed-size vectors", () => {
    const a = createLocalEmbedding("PMNL Portuguese support for Enes");
    const b = createLocalEmbedding("PMNL Portuguese support for Enes");
    expect(a).toHaveLength(256);
    expect(b).toHaveLength(256);
    expect(a).toEqual(b);
  });

  it("gives high similarity for identical text and low for unrelated text", () => {
    const a = createLocalEmbedding("PMNL Portuguese language support");
    const b = createLocalEmbedding("PMNL Portuguese language support");
    const c = createLocalEmbedding("Kubernetes ingress controller deployment");

    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.9);
    expect(cosineSimilarity(a, c)).toBeLessThan(0.4);
  });

  // The tokenizer used to delete every character outside [a-z0-9_-]: "öğrenci" became
  // "renci", and a text with no ASCII letter embedded as the zero vector.
  it("keeps Turkish words whole, folding case and diacritics", () => {
    expect(
      tokenizeForLocalEmbedding(
        "Öğrenci işleri müdürlüğü Çarşamba günü İstanbul'da toplantı yapacak",
      ),
    ).toEqual([
      "ogrenci",
      "isleri",
      "mudurlugu",
      "carsamba",
      "gunu",
      "istanbul",
      "da",
      "toplanti",
      "yapacak",
    ]);
  });

  // Case folding maps I and İ to i but kept ı: "ığdır" and "Iğdır" shared no token.
  it("embeds every case form of a word with dotless ı alike", () => {
    const groups = [
      ["ığdır", "Iğdır", "IĞDIR"],
      ["çalışan", "ÇALIŞAN", "Çalışan"],
      ["ısparta", "ISPARTA", "Isparta"],
      ["istanbul", "İstanbul", "ISTANBUL"],
    ];
    for (const [first, ...rest] of groups) {
      const embedding = createLocalEmbedding(first);
      for (const variant of rest) {
        expect(tokenizeForLocalEmbedding(variant), variant).toEqual(
          tokenizeForLocalEmbedding(first),
        );
        expect(cosineSimilarity(embedding, createLocalEmbedding(variant)), variant).toBeCloseTo(
          1,
          10,
        );
      }
    }
  });

  it("embeds the same Turkish text alike whatever its case or accents", () => {
    const embedding = createLocalEmbedding("Öğrenci işleri müdürlüğü");
    expect(createLocalEmbedding("ÖĞRENCİ İŞLERİ MÜDÜRLÜĞÜ")).toEqual(embedding);
    expect(createLocalEmbedding("ogrenci isleri mudurlugu")).toEqual(embedding);
  });

  it("tells Turkish texts apart", () => {
    const query = createLocalEmbedding("çağrı merkezi şikâyet kaydı");
    const match = createLocalEmbedding("Çağrı merkezi için şikâyet kaydı açıldı");
    const other = createLocalEmbedding("Öğle yemeği siparişi iptal edildi");

    expect(cosineSimilarity(query, match)).toBeGreaterThan(0.5);
    expect(cosineSimilarity(query, other)).toBeLessThan(0.2);
  });

  it("embeds text with no ASCII letter", () => {
    for (const text of ["ığdır ışığı", "план миграции базы", "新製品の発表計画"]) {
      expect(createLocalEmbedding(text).some((value) => value !== 0)).toBe(true);
    }
  });

  it("tokenizes ASCII text as the ASCII-only tokenizer did, so its embeddings are unchanged", () => {
    expect(
      tokenizeForLocalEmbedding(
        "Don't re-run src/app_main.ts:42, it's the v2.1 API_KEY (e-mail me)",
      ),
    ).toEqual(["don", "re-run", "src", "app_main", "ts", "42", "v2", "api_key", "e-mail"]);
  });
});
