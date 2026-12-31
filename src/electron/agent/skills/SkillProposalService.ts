import * as fs from "fs/promises";
import * as path from "path";
import { createHash, randomBytes } from "crypto";
import type { SkillDraftReason } from "../../../shared/skill-drafts";

export type SkillProposalStatus = "pending" | "approved" | "rejected";

export interface SkillProposalDraftSkill {
  id: string;
  name: string;
  description: string;
  prompt: string;
  icon?: string;
  category?: string;
  parameters?: Any[];
  enabled?: boolean;
}

/**
 * Where an automatically generated proposal's evidence comes from. Proposals created from
 * the Playbook evidence ledger carry the evidence IDs they cite.
 */
export interface SkillProposalProvenance {
  source: "playbook_evidence";
  evidenceIds: string[];
  executionCount: number;
}

/**
 * - evidence_backed: cites durable Playbook evidence.
 * - unverified: auto-promoted from legacy reinforcement text without durable evidence;
 *   pending ones are not listed and cannot be approved, approved ones are flagged for review.
 * - not_applicable: authored proposals that make no automatic evidence claim.
 */
export type SkillProposalEvidenceStatus = "evidence_backed" | "unverified" | "not_applicable";

/** What a proposal needs to be offered as a card in its task (docs/skill-suggestions.md). */
export interface SkillProposalOffer {
  /** The task whose conversation shows the card. */
  taskId?: string;
  /** Why it is offered. */
  reason?: SkillDraftReason;
  /** The task had read content from outside when the draft was written. */
  readUntrusted?: boolean;
  /** What the person had asked for, to recognise a similar draft later. Redacted and clipped. */
  request?: string;
  /** When the turn the draft is about ended. */
  turnEndedAt?: number;
}

export interface SkillProposalRecord extends SkillProposalOffer {
  id: string;
  version: 1;
  status: SkillProposalStatus;
  problemStatement: string;
  evidence: string[];
  requiredTools: string[];
  riskNote: string;
  draftSkill: SkillProposalDraftSkill;
  signature: string;
  createdAt: number;
  updatedAt: number;
  approvedAt?: number;
  rejectedAt?: number;
  rejectionReason?: string;
  approvedSkillId?: string;
  provenance?: SkillProposalProvenance;
  evidenceStatus: SkillProposalEvidenceStatus;
}

export interface SkillProposalCreateInput extends SkillProposalOffer {
  problemStatement: string;
  evidence?: string[];
  requiredTools?: string[];
  riskNote?: string;
  draftSkill: SkillProposalDraftSkill;
  provenance?: SkillProposalProvenance;
}

const PROPOSALS_ROOT = path.join(".cowork", "skills", "proposals");
const PROPOSAL_VERSION = 1;
const REJECTED_DUPLICATE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SAFE_RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** The decision under way for each proposal file, shared by every service instance. */
const decisions = new Map<string, Promise<unknown>>();

function nowMs(): number {
  return Date.now();
}

function toNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => String(value || "").trim()).filter(Boolean);
}

/** Zero-width non-joiner and joiner: Persian spelling and combined emoji need them. */
const NEEDED_FORMAT_CHARACTERS = new Set([0x200c, 0x200d]);

/** Text without invisible characters, so the person who decides on a draft sees all of it. */
function visibleText(value: unknown): string {
  return withoutInvisible(String(value || "")).trim();
}

function withoutInvisible(text: string): string {
  return text.replace(/\p{Cf}/gu, (character) =>
    NEEDED_FORMAT_CHARACTERS.has(character.codePointAt(0) ?? 0) ? character : "",
  );
}

/** The same for every text in a parameter: options, defaults and fields nobody expects. */
function visibleValue(value: unknown): unknown {
  if (typeof value === "string") return withoutInvisible(value);
  if (Array.isArray(value)) return value.map(visibleValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [withoutInvisible(key), visibleValue(field)]),
  );
}

/** Parameters as they are saved. One without a name can't be filled in, so it is left out. */
function normalizeParameters(parameters: unknown[]): Record<string, unknown>[] {
  return parameters.flatMap((parameter) => {
    if (!parameter || typeof parameter !== "object" || Array.isArray(parameter)) return [];
    const visible = visibleValue(parameter) as Record<string, unknown>;
    const name = toNonEmptyString(visible.name);
    return name ? [{ ...visible, name }] : [];
  });
}

function normalizeDraftSkill(input: SkillProposalDraftSkill): SkillProposalDraftSkill {
  return {
    id: String(input.id || "").trim(),
    name: visibleText(input.name),
    description: visibleText(input.description),
    prompt: visibleText(input.prompt),
    icon: toNonEmptyString(input.icon),
    category: toNonEmptyString(input.category),
    parameters: Array.isArray(input.parameters) ? normalizeParameters(input.parameters) : undefined,
    enabled: input.enabled !== false,
  };
}

function normalizeProvenance(value: unknown): SkillProposalProvenance | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (record.source !== "playbook_evidence") return undefined;
  const evidenceIds = normalizeStringArray(record.evidenceIds);
  if (evidenceIds.length === 0) return undefined;
  return {
    source: "playbook_evidence",
    evidenceIds,
    executionCount: Math.max(0, Math.trunc(Number(record.executionCount) || 0)),
  };
}

/** The offer fields of a stored or new proposal; anything malformed is left out. */
function normalizeOffer(value: SkillProposalOffer): SkillProposalOffer {
  const taskId = toNonEmptyString(value.taskId);
  const request = toNonEmptyString(value.request);
  const turnEndedAt = Number(value.turnEndedAt) || 0;
  const reason = normalizeReason(value.reason);
  return {
    ...(taskId ? { taskId } : {}),
    ...(reason ? { reason } : {}),
    ...(value.readUntrusted === true ? { readUntrusted: true } : {}),
    ...(request ? { request } : {}),
    ...(turnEndedAt > 0 ? { turnEndedAt } : {}),
  };
}

function normalizeReason(value: unknown): SkillDraftReason | undefined {
  if (!value || typeof value !== "object") return undefined;
  const reason = value as Record<string, unknown>;
  if (reason.kind === "agent") return { kind: "agent" };
  const count = Math.trunc(Number(reason.count) || 0);
  if (reason.kind === "repeated" && count > 0) return { kind: "repeated", count };
  const correction = toNonEmptyString(reason.correction);
  if (reason.kind === "corrected" && correction) return { kind: "corrected", correction };
  return undefined;
}

/** Everything a save would write, so two drafts with the same hash save the same skill. */
export function skillDraftContentHash(draftSkill: SkillProposalDraftSkill): string {
  const draft = normalizeDraftSkill(draftSkill);
  return createHash("sha256")
    .update(
      JSON.stringify([
        draft.name,
        draft.description,
        draft.prompt,
        draft.icon,
        draft.category,
        draft.parameters ?? null,
        draft.enabled,
      ]),
    )
    .digest("hex");
}

/** Auto-promoted proposals written before the evidence ledger existed. */
function isLegacyAutoPromoted(draftSkill: SkillProposalDraftSkill, riskNote: string): boolean {
  return draftSkill.category === "auto-promoted" || /PlaybookSkillPromoter/.test(riskNote);
}

function resolveEvidenceStatus(
  provenance: SkillProposalProvenance | undefined,
  draftSkill: SkillProposalDraftSkill,
  riskNote: string,
): SkillProposalEvidenceStatus {
  if (provenance) return "evidence_backed";
  return isLegacyAutoPromoted(draftSkill, riskNote) ? "unverified" : "not_applicable";
}

function proposalSignature(input: {
  problemStatement: string;
  requiredTools: string[];
  draftSkill: SkillProposalDraftSkill;
}): string {
  const canonical = JSON.stringify({
    problemStatement: input.problemStatement.trim().toLowerCase(),
    requiredTools: [
      ...new Set(input.requiredTools.map((tool) => tool.trim().toLowerCase())),
    ].sort(),
    draftSkill: {
      id: input.draftSkill.id.trim().toLowerCase(),
      promptHash: createHash("sha256")
        .update(input.draftSkill.prompt || "")
        .digest("hex"),
    },
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export class SkillProposalService {
  private proposalsDir: string;

  constructor(private workspacePath: string) {
    this.proposalsDir = path.join(this.workspacePath, PROPOSALS_ROOT);
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.proposalsDir, { recursive: true });
  }

  private isSafeRecordId(id: string): boolean {
    return SAFE_RECORD_ID.test(id);
  }

  private proposalPath(id: string): string {
    if (!this.isSafeRecordId(id)) throw new Error("Invalid skill proposal id");
    return path.join(this.proposalsDir, `${id}.json`);
  }

  private async readProposalFile(filePath: string): Promise<SkillProposalRecord | null> {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<SkillProposalRecord>;
      if (!parsed || typeof parsed !== "object") return null;
      if (typeof parsed.id !== "string" || !parsed.id.trim()) return null;
      if (
        parsed.status !== "pending" &&
        parsed.status !== "approved" &&
        parsed.status !== "rejected"
      ) {
        return null;
      }
      if (!parsed.draftSkill || typeof parsed.draftSkill !== "object") return null;

      const draftSkill = normalizeDraftSkill(parsed.draftSkill as SkillProposalDraftSkill);
      const riskNote = toNonEmptyString(parsed.riskNote);
      const provenance = normalizeProvenance(parsed.provenance);
      return {
        id: parsed.id,
        version: PROPOSAL_VERSION,
        status: parsed.status,
        problemStatement: toNonEmptyString(parsed.problemStatement),
        evidence: normalizeStringArray(parsed.evidence),
        requiredTools: normalizeStringArray(parsed.requiredTools),
        riskNote,
        draftSkill,
        ...(provenance ? { provenance } : {}),
        ...normalizeOffer(parsed),
        evidenceStatus: resolveEvidenceStatus(provenance, draftSkill, riskNote),
        signature: toNonEmptyString(parsed.signature),
        createdAt: Number(parsed.createdAt || 0),
        updatedAt: Number(parsed.updatedAt || 0),
        approvedAt: parsed.approvedAt ? Number(parsed.approvedAt) : undefined,
        rejectedAt: parsed.rejectedAt ? Number(parsed.rejectedAt) : undefined,
        rejectionReason: toNonEmptyString(parsed.rejectionReason),
        approvedSkillId: toNonEmptyString(parsed.approvedSkillId),
      };
    } catch {
      return null;
    }
  }

  /**
   * Proposals, newest first. "pending" leaves out the old automatic ones without evidence: they
   * can never be approved, so nobody has to look at them. "all" still has them.
   */
  async list(status: SkillProposalStatus | "all" = "pending"): Promise<SkillProposalRecord[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.proposalsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const proposals: SkillProposalRecord[] = [];

    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const parsed = await this.readProposalFile(path.join(this.proposalsDir, entry));
      if (!parsed) continue;
      if (status !== "all" && parsed.status !== status) continue;
      if (status === "pending" && parsed.evidenceStatus === "unverified") continue;
      proposals.push(parsed);
    }

    proposals.sort((a, b) => b.createdAt - a.createdAt);
    return proposals;
  }

  async get(id: string): Promise<SkillProposalRecord | null> {
    const trimmedId = id.trim();
    if (!trimmedId || !this.isSafeRecordId(trimmedId)) return null;
    return await this.readProposalFile(this.proposalPath(trimmedId));
  }

  async create(input: SkillProposalCreateInput): Promise<{
    proposal?: SkillProposalRecord;
    blocked?: string;
    duplicateOf?: string;
    cooldownUntil?: number;
  }> {
    const problemStatement = toNonEmptyString(input.problemStatement);
    const riskNote = toNonEmptyString(input.riskNote);
    const evidence = normalizeStringArray(input.evidence);
    const requiredTools = normalizeStringArray(input.requiredTools);
    const draftSkill = normalizeDraftSkill(input.draftSkill);
    const provenance = normalizeProvenance(input.provenance);

    if (!problemStatement) {
      return { blocked: "problem_statement is required" };
    }
    if (!draftSkill.id || !this.isSafeRecordId(draftSkill.id)) {
      return { blocked: "draft_skill.id must contain only letters, numbers, '_' or '-'" };
    }
    if (!draftSkill.name || !draftSkill.description || !draftSkill.prompt) {
      return { blocked: "draft_skill must include id, name, description, and prompt" };
    }

    const signature = proposalSignature({
      problemStatement,
      requiredTools,
      draftSkill,
    });

    const existing = await this.list("all");
    const now = nowMs();
    for (const proposal of existing) {
      if (proposal.signature !== signature) continue;
      if (proposal.status === "pending" || proposal.status === "approved") {
        return { duplicateOf: proposal.id };
      }
      if (proposal.status === "rejected") {
        const rejectedAt = proposal.rejectedAt || proposal.updatedAt || proposal.createdAt;
        const cooldownUntil = rejectedAt + REJECTED_DUPLICATE_COOLDOWN_MS;
        if (cooldownUntil > now) {
          return { duplicateOf: proposal.id, cooldownUntil };
        }
      }
    }

    const proposalId = `sp_${now}_${randomBytes(4).toString("hex")}`;
    const proposal: SkillProposalRecord = {
      id: proposalId,
      version: PROPOSAL_VERSION,
      status: "pending",
      problemStatement,
      evidence,
      requiredTools,
      riskNote,
      draftSkill,
      ...(provenance ? { provenance } : {}),
      ...normalizeOffer(input),
      evidenceStatus: resolveEvidenceStatus(provenance, draftSkill, riskNote),
      signature,
      createdAt: now,
      updatedAt: now,
    };

    await this.ensureDir();
    await fs.writeFile(this.proposalPath(proposalId), JSON.stringify(proposal, null, 2), "utf8");
    return { proposal };
  }

  /**
   * Runs `work` alone for one proposal, so two decisions about it (two clicks, or a click while
   * the agent's own approval request is open) happen one after the other and the second one
   * sees the first.
   */
  async exclusively<T>(id: string, work: () => Promise<T>): Promise<T> {
    const key = this.proposalPath(id.trim());
    const previous = decisions.get(key) ?? Promise.resolve();
    const current = previous.then(work);
    const settled = current.catch(() => undefined);
    decisions.set(key, settled);
    try {
      return await current;
    } finally {
      if (decisions.get(key) === settled) decisions.delete(key);
    }
  }

  /**
   * Marks a proposal as saved. `savedSkill` is the text that was saved when the person edited
   * the draft first.
   */
  async approve(
    id: string,
    approvedSkillId: string,
    savedSkill?: Pick<SkillProposalDraftSkill, "name" | "description" | "prompt">,
  ): Promise<SkillProposalRecord | null> {
    const proposal = await this.get(id);
    if (!proposal || proposal.status !== "pending") return null;
    // Legacy auto-proposals claim repeated success without durable evidence.
    if (proposal.evidenceStatus === "unverified") return null;

    const now = nowMs();
    const updated: SkillProposalRecord = {
      ...proposal,
      ...(savedSkill ? { draftSkill: { ...proposal.draftSkill, ...savedSkill } } : {}),
      status: "approved",
      approvedAt: now,
      approvedSkillId: approvedSkillId.trim(),
      updatedAt: now,
    };

    await fs.writeFile(this.proposalPath(updated.id), JSON.stringify(updated, null, 2), "utf8");
    return updated;
  }

  async reject(id: string, reason?: string): Promise<SkillProposalRecord | null> {
    const proposal = await this.get(id);
    if (!proposal || proposal.status !== "pending") return null;

    const now = nowMs();
    const updated: SkillProposalRecord = {
      ...proposal,
      status: "rejected",
      rejectionReason: toNonEmptyString(reason),
      rejectedAt: now,
      updatedAt: now,
    };

    await fs.writeFile(this.proposalPath(updated.id), JSON.stringify(updated, null, 2), "utf8");
    return updated;
  }
}
