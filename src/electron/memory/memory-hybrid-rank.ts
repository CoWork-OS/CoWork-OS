import {
  createCosineScorer,
  createLocalEmbedding,
  tokenizeForLocalEmbedding,
} from "./local-embedding";
import { TopMatches } from "./top-matches";

/**
 * The hybrid (BM25 + local embedding) memory ranking, as a pure function so the host
 * and the FTS worker rank identically (async SQLite migration plan, DB4). Callers supply
 * the lexical candidates, the embedding caches, and a loader for full rows.
 */

export interface HybridLexicalResult {
  id: string;
  snippet: string;
  type: string;
  relevanceScore?: number;
  createdAt: number;
  taskId?: string;
  source: "db";
}

export interface HybridCandidateRow {
  id: string;
  summary?: string | null;
  content: string;
  type: string;
  createdAt: number;
  taskId?: string | null;
}

export type EmbeddingEntries = Iterable<
  [string, { embedding: ArrayLike<number>; squaredNorm?: number }]
>;

export function hybridSemanticK(limit: number): number {
  return Math.min(Math.max(limit * 3, 30), 120);
}

export function truncateMemorySnippet(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}

/** Imported (cross-workspace) matches count half as much as this workspace's own. */
export const IMPORTED_LEXICAL_FACTOR = 0.5;

/**
 * Local matches first, then imported ones. A raw `|bm25|` score is unbounded, so a result
 * that carries `relevanceScore` gets the rank-based score the hybrid stage uses
 * (`1 / (1 + rank)`, halved for imports) and stays comparable with hybrid results.
 */
export function mergeLexicalOnly<T extends { id: string; relevanceScore?: number }>(
  local: T[],
  imported: T[],
  limit: number,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  const add = (r: T, score: number): boolean => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    out.push(typeof r.relevanceScore === "number" ? { ...r, relevanceScore: score } : r);
    return out.length >= limit;
  };
  for (const [idx, r] of local.entries()) if (add(r, 1 / (1 + idx))) return out;
  for (const [idx, r] of imported.entries()) {
    if (add(r, IMPORTED_LEXICAL_FACTOR / (1 + idx))) return out;
  }
  return out;
}

/** True when the query carries enough signal for the semantic stage. */
export function wantsSemanticStage(query: string): boolean {
  return tokenizeForLocalEmbedding(query).length >= 2;
}

interface HybridRankInput<T extends { id: string; relevanceScore?: number }> {
  query: string;
  limit: number;
  lexicalLocal: T[];
  lexicalImportedGlobal: T[];
  workspaceEmbeddings: EmbeddingEntries | null | undefined;
  importedEmbeddings: EmbeddingEntries | null | undefined;
}

/**
 * The first phase of hybrid ranking: either the final lexical-only results, or the
 * candidate ids whose full rows the second phase, `rank`, scores. Callers that read rows
 * asynchronously load them between the phases.
 */
export type HybridRankPlan<T> =
  | { results: Array<T | HybridLexicalResult> }
  | { candidateIds: string[]; rank(rows: HybridCandidateRow[]): HybridLexicalResult[] };

/**
 * Lexical-only queries return the lexical candidates themselves; otherwise every result
 * is rebuilt from its full row.
 */
export function rankHybridMemories<T extends { id: string; relevanceScore?: number }>(
  params: HybridRankInput<T> & { loadRows(ids: string[]): HybridCandidateRow[] },
): Array<T | HybridLexicalResult> {
  const plan = planHybridMemories(params);
  return "results" in plan ? plan.results : plan.rank(params.loadRows(plan.candidateIds));
}

export function planHybridMemories<T extends { id: string; relevanceScore?: number }>(
  params: HybridRankInput<T>,
): HybridRankPlan<T> {
  const { query, limit, lexicalLocal, lexicalImportedGlobal } = params;
  if (!wantsSemanticStage(query)) {
    return { results: mergeLexicalOnly(lexicalLocal, lexicalImportedGlobal, limit) };
  }
  const queryEmbedding = createLocalEmbedding(query);
  if (queryEmbedding.every((v) => v === 0)) {
    return { results: mergeLexicalOnly(lexicalLocal, lexicalImportedGlobal, limit) };
  }

  const candidateIds = new Set<string>();
  for (const r of lexicalLocal) candidateIds.add(r.id);
  for (const r of lexicalImportedGlobal) candidateIds.add(r.id);

  // Keep scores for every lexical hit, even outside the semantic top K. All
  // other rows can only reach the ranking stage by making the top K.
  const semanticK = hybridSemanticK(limit);
  const semanticCandidates = new TopMatches<string>(semanticK);
  const similarity = createCosineScorer(queryEmbedding);
  const semanticScoreById = new Map<string, number>();
  for (const source of [params.workspaceEmbeddings, params.importedEmbeddings]) {
    if (!source) continue;
    for (const [memoryId, entry] of source) {
      const score = similarity(entry);
      if (!Number.isFinite(score) || score <= 0) continue;
      semanticCandidates.add(memoryId, score);
      if (candidateIds.has(memoryId)) {
        semanticScoreById.set(memoryId, Math.max(score, semanticScoreById.get(memoryId) ?? 0));
      }
    }
  }
  // Preserve duplicate slots across the two sources. The first occurrence
  // in descending order supplies that ID's best score.
  for (const { value: id, score } of semanticCandidates.sorted()) {
    candidateIds.add(id);
    if (!semanticScoreById.has(id)) semanticScoreById.set(id, score);
  }

  const lexicalRankLocal = new Map<string, number>();
  lexicalLocal.forEach((r, idx) => lexicalRankLocal.set(r.id, idx));
  const lexicalRankImported = new Map<string, number>();
  lexicalImportedGlobal.forEach((r, idx) => lexicalRankImported.set(r.id, idx));

  const rank = (rows: HybridCandidateRow[]): HybridLexicalResult[] => {
    const scored: Array<{ result: HybridLexicalResult; score: number }> = [];
    for (const mem of rows) {
      const semantic = semanticScoreById.get(mem.id) ?? 0;
      const idxLocal = lexicalRankLocal.get(mem.id);
      const idxImported = lexicalRankImported.get(mem.id);
      const baselineLocal = idxLocal === undefined ? 0 : 1 / (1 + idxLocal);
      const baselineImported =
        idxImported === undefined ? 0 : IMPORTED_LEXICAL_FACTOR / (1 + idxImported);
      const baseline = Math.max(baselineLocal, baselineImported);
      // Weighted hybrid score. Favor lexical when present but allow semantic to lift matches.
      const hybrid = 0.55 * semantic + 0.45 * baseline;
      scored.push({
        result: {
          id: mem.id,
          snippet: mem.summary || truncateMemorySnippet(mem.content, 200),
          type: mem.type,
          relevanceScore: hybrid,
          createdAt: mem.createdAt,
          taskId: mem.taskId || undefined,
          source: "db",
        },
        score: hybrid,
      });
    }
    scored.sort((a, b) => b.score - a.score || b.result.createdAt - a.result.createdAt);
    return scored.slice(0, limit).map((s) => s.result);
  };
  return { candidateIds: Array.from(candidateIds), rank };
}
