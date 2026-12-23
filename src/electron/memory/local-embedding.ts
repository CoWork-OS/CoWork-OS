import { foldSearchText, splitSearchTokens } from "../database/fts-query";

const VECTOR_DIMS = 256;

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "if",
  "then",
  "else",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "by",
  "as",
  "at",
  "from",
  "that",
  "this",
  "it",
  "its",
  "into",
  "about",
  "over",
  "under",
  "we",
  "you",
  "they",
  "i",
  "he",
  "she",
  "them",
  "our",
  "your",
  "my",
  "me",
  "us",
  "do",
  "does",
  "did",
  "done",
  "can",
  "could",
  "should",
  "would",
  "will",
  "shall",
  "may",
  "might",
  "not",
  "no",
  "yes",
]);

const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Tokens for the local embedding, in any script: lower-cased, Latin accents folded
 * (`Öğrenci` → `ogrenci`), dotless `ı` folded to `i` (`ığdır` and `IĞDIR` → `igdir`),
 * split on anything but letters, digits, marks, `_` and `-`.
 * The same dialect as `tokenizeForMemorySearch` in the markdown index. A one-character
 * token is kept only for Chinese, Japanese and Korean, where one character can be a word.
 *
 * ASCII text tokenizes exactly as the earlier ASCII-only version did, so its embeddings
 * are unchanged. That version deleted every other character, which cut Turkish, German
 * or French words into fragments (`öğrenci` → `renci`) and dropped non-Latin text
 * entirely. Embeddings it wrote for such text, and those written before `ı` was folded,
 * are dropped once by post-startup maintenance (`dropLegacyNonAsciiEmbeddingsRange`) and
 * recomputed by the backfills.
 */
export function tokenizeForLocalEmbedding(text: string): string[] {
  return splitSearchTokens(foldSearchText(text), 1).filter(
    (token) => (token.length > 1 || CJK_CHARACTER.test(token)) && !STOP_WORDS.has(token),
  );
}

function hashToken(token: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash >>> 0;
}

export function createLocalEmbedding(text: string): number[] {
  const tokens = tokenizeForLocalEmbedding(text);
  if (tokens.length === 0) return Array(VECTOR_DIMS).fill(0);

  const vec = new Float32Array(VECTOR_DIMS);
  const tokenCounts = new Map<string, number>();

  for (const token of tokens) {
    tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
  }

  for (const [token, count] of tokenCounts.entries()) {
    const weight = 1 + Math.log1p(count);
    const hashA = hashToken(token, 2166136261);
    const hashB = hashToken(token, 2654435761);
    const idxA = hashA % VECTOR_DIMS;
    const idxB = hashB % VECTOR_DIMS;
    vec[idxA] += weight;
    vec[idxB] -= weight * 0.5;
  }

  for (let i = 0; i < tokens.length - 1; i++) {
    const bigram = `${tokens[i]}_${tokens[i + 1]}`;
    const hash = hashToken(bigram, 16777619);
    const idx = hash % VECTOR_DIMS;
    vec[idx] += 0.35;
  }

  let norm = 0;
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i];
  }
  if (norm <= 0) return Array(VECTOR_DIMS).fill(0);

  const invNorm = 1 / Math.sqrt(norm);
  for (let i = 0; i < vec.length; i++) {
    vec[i] *= invNorm;
  }

  return Array.from(vec);
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || b.length === 0) return 0;
  const dims = Math.min(a.length, b.length);
  let dot = 0;
  let aNorm = 0;
  let bNorm = 0;
  for (let i = 0; i < dims; i++) {
    dot += a[i] * b[i];
    aNorm += a[i] * a[i];
    bNorm += b[i] * b[i];
  }
  if (aNorm === 0 || bNorm === 0) return 0;
  return dot / Math.sqrt(aNorm * bNorm);
}

/** Store the norm alongside the cache's immutable vector, after any Float32 rounding. */
export function prepareEmbedding<T extends ArrayLike<number>>(embedding: T) {
  let squaredNorm = 0;
  for (let i = 0; i < embedding.length; i++) squaredNorm += embedding[i] * embedding[i];
  return { embedding, squaredNorm };
}

/** Queries usually touch only a few of the 256 dimensions. Keep their original
 * order so skipping the zero products preserves the dense calculation's score. */
export function createCosineScorer(query: number[]) {
  const { squaredNorm: queryNorm } = prepareEmbedding(query);
  const indices: number[] = [];
  for (let i = 0; i < query.length; i++) {
    if (query[i] !== 0) indices.push(i);
  }
  // Indirect loads only pay off for sparse queries. Long prompts touch most
  // dimensions and are faster to scan sequentially.
  const sparse = indices.length <= query.length / 4;
  return ({ embedding, squaredNorm }: { embedding: ArrayLike<number>; squaredNorm?: number }) => {
    // Older vectors of different lengths use norms over the shared prefix only.
    if (
      embedding.length !== query.length ||
      squaredNorm === undefined ||
      !Number.isFinite(squaredNorm)
    ) {
      return cosineSimilarity(query, embedding);
    }
    if (!queryNorm || !squaredNorm) return 0;
    let dot = 0;
    if (sparse) {
      for (const i of indices) dot += query[i] * embedding[i];
    } else {
      for (let i = 0; i < query.length; i++) dot += query[i] * embedding[i];
    }
    return dot / Math.sqrt(queryNorm * squaredNorm);
  };
}
