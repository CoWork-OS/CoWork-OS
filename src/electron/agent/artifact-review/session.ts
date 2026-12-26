import path from "node:path";
import {
  ARTIFACT_FINDING_LIMIT,
  ARTIFACT_REVIEW_LIMIT,
  artifactChecks,
  describeArtifactFinding,
  hasArtifactDefect,
  reviewLimits,
  type ArtifactReview,
  type ArtifactReviewKind,
} from "../../../shared/artifact-review";
import { projectFilePathSchema } from "../../../shared/project-delivery";
import { isScratchOutputPath } from "../../../shared/scratch-paths";
import type { Workspace } from "../../../shared/types";
import { modifiedSince } from "../../utils/file-freshness";
import { readSlidePreviewCheck } from "../../utils/slide-preview-check";
import { WorkspaceArtifactEvidenceInspector } from "../../sessions/WorkspaceArtifactEvidenceInspector";
import { checkArtifactBrief, type ArtifactBrief } from "./brief";
import type { LocalInspection } from "./content";
import type { ExportFigures } from "./figures";
import { artifactReviewKind, inspectArtifact } from "./inspect";

const MAX_REVISIONS = 3;
const MAX_TURN_BYTES = 32 * 1024 * 1024;
const MAX_BATCH_MS = 8500;
const reader = new WorkspaceArtifactEvidenceInspector();
// Files too large to review are still compared before a correction replaces them. Only hashes.
const hashReader = new WorkspaceArtifactEvidenceInspector({ maxBytes: 512 * 1024 * 1024 });

interface Pending {
  file: string;
  kind: ArtifactReviewKind;
  since: number;
  digest?: string;
  preview?: unknown;
  source?: ExportFigures;
}

interface Options {
  /** Check tool restrictions, project membership and the effective permission rules without prompting. */
  authorize: (file: string) => Promise<boolean>;
  active: () => boolean;
  canRefine: boolean;
  preserve?: boolean;
  brief?: ArtifactBrief;
  onVerifiedCsv?: (file: string) => void;
  critique: boolean;
}

function comparable(before: LocalInspection, after: LocalInspection) {
  return before.findings.every(({ code }) => {
    if (code === "blankPreview" || code === "invisibleText")
      return (
        !!after.rendered &&
        after.rendered >= (before.rendered ?? 0) &&
        (code !== "invisibleText" || !!after.textRegions)
      );
    if (code === "missingFigure") return !!before.exportKey && before.exportKey === after.exportKey;
    if (code === "equation")
      return !!before.arithmeticKey && before.arithmeticKey === after.arithmeticKey;
    if (code === "csvMath")
      return !!before.comparisonKey && before.comparisonKey === after.comparisonKey;
    if (code === "staleFormula")
      return (
        !!before.arithmeticKey &&
        before.arithmeticKey === after.arithmeticKey &&
        before.comparisonKey === after.comparisonKey
      );
    if (code === "cachedError")
      return (
        !!before.savedKey &&
        before.savedKey === after.savedKey &&
        before.comparisonKey === after.comparisonKey
      );
    if (code === "brokenReference")
      return !!before.comparisonKey && before.comparisonKey === after.comparisonKey;
    return true;
  });
}

const authoredFormats = new Set<ArtifactReviewKind>(["pptx", "xlsx", "docx", "pdf", "html"]);
const prompts: Partial<Record<ArtifactReviewKind, string>> = {
  pptx: "What should the audience decide or remember? Check the opening, the weakest supporting slide and its figures against the brief. Inspect a permitted render before claiming visual quality.",
  xlsx: "Trace the main totals to their source cells. Check references, units and period labels. A saved formula value does not prove recalculation.",
  docx: "Read the opening as the intended audience. Put the decision and its strongest evidence where the reader can find them.",
  pdf: "Check the main takeaway against the source. If paired with a document, check that key figures agree. Use an approved preview for pagination claims.",
  markdown:
    "Check the main recommendation against its sources. Remove repetition and make the next decision clear.",
  html: "Consider the primary action, narrow layouts and keyboard access. Use existing authorized browser QA for interaction claims.",
  csv: "Check totals, units and row coverage against the inputs. Do not infer missing values.",
  tsv: "Check units, row coverage and totals against the inputs.",
};

/**
 * One instance belongs to one user turn, across tool batches and plan steps.
 * There is no model, tool dispatcher or write capability in the reviewer.
 */
export class ArtifactReviewSession {
  private pending = new Map<string, Pending>();
  private latest = new Map<string, ArtifactReview>();
  // The bytes a host write reported, so a file is protected even when its review is cut short.
  private written = new Map<string, string>();
  private exportInputs = new Map<string, string>();
  // Keep the original basis even through an inconclusive second revision. Internal
  // fingerprints must never be copied into the persisted report or model prompt.
  private baselines = new Map<string, Array<{ sha256: string; inspection: LocalInspection }>>();
  private attempts = new Map<string, number>();
  private prompted = new Set<string>();
  private bytes = 0;
  private refinementBatches = 0;

  constructor(
    private readonly workspace: Workspace,
    private readonly options: Options,
  ) {}

  recordWrite(
    filename: string,
    since: number,
    digest?: string,
    preview?: unknown,
    source?: ExportFigures,
  ): void {
    if (!Number.isFinite(since) || !this.workspace.permissions?.read) return;
    const relative = path
      .relative(this.workspace.path, path.resolve(this.workspace.path, filename))
      .split(path.sep)
      .join("/");
    const kind = artifactReviewKind(relative);
    if (
      !kind ||
      isScratchOutputPath(relative) ||
      relative.split("/").some((part) => part.startsWith("."))
    )
      return;
    const parsed = projectFilePathSchema.safeParse(relative);
    if (!parsed.success || parsed.data !== relative) return;
    if (!this.attempts.has(relative)) {
      if (this.attempts.size >= ARTIFACT_REVIEW_LIMIT) return;
      this.attempts.set(relative, 0);
    }
    if (digest === undefined) this.written.delete(relative);
    else this.written.set(relative, digest);
    // Within a single batch inspect only the last saved revision, never an intermediate draft.
    const queued = this.pending.get(relative);
    if (digest && queued?.digest === digest) {
      // The same host write can be observed through more than one tool result.
      preview ??= queued.preview;
      source ??= queued.source;
    }
    this.pending.set(relative, { file: relative, kind, since, digest, preview, source });
  }

  private limited(candidate: Pending, limit: NonNullable<ArtifactReview["limit"]>): ArtifactReview {
    return {
      version: 1,
      path: candidate.file,
      kind: candidate.kind,
      scope: "Saved revision",
      limit,
      findings: [],
    };
  }

  private async inspect(candidate: Pending, deadline: number): Promise<ArtifactReview | undefined> {
    const { file, kind, since, digest } = candidate;
    const previous = this.latest.get(file);
    const attempts = this.attempts.get(file) ?? 0;
    // Identical bytes can lose a newly requested figure when exported again.
    const sameInput = !candidate.source || this.exportInputs.get(file) === candidate.source.key;
    if (sameInput && digest && previous?.sha256 === digest) return previous;
    if (attempts >= MAX_REVISIONS || this.bytes >= MAX_TURN_BYTES || Date.now() >= deadline)
      return this.limited(candidate, "budget");
    if (!(await this.options.authorize(file)) || !this.options.active()) return;
    const snapshot = reader.snapshot(this.workspace, file);
    if (snapshot.status !== "present" || !snapshot.data) {
      if (snapshot.status === "unavailable" && snapshot.reason === "too_large")
        return this.limited(candidate, "budget");
      return;
    }
    if (
      !modifiedSince(snapshot.modifiedAtMs, since) ||
      (digest !== undefined && snapshot.sha256 !== digest)
    )
      return this.limited(candidate, "changed");
    this.bytes += snapshot.size;
    if (sameInput && previous?.sha256 === snapshot.sha256) return previous;
    this.attempts.set(file, attempts + 1);
    if (this.bytes > MAX_TURN_BYTES) return this.limited(candidate, "budget");
    const preview = kind === "pptx" ? readSlidePreviewCheck(candidate.preview) : undefined;
    const inspection = await inspectArtifact(
      kind,
      snapshot.data,
      preview?.sha256 === snapshot.sha256 ? preview : undefined,
      candidate.source,
    );
    if (!this.options.active() || !(await this.options.authorize(file)) || !this.options.active())
      return;
    const checked = reader.inspect(this.workspace, file);
    if (checked.status !== "present" || checked.sha256 !== snapshot.sha256)
      return this.limited(candidate, "changed");
    if (inspection.exportKey) this.exportInputs.set(file, inspection.exportKey);
    else this.exportInputs.delete(file);
    const mismatch = checkArtifactBrief(this.options.brief, file, kind, inspection.units);
    if (mismatch)
      inspection.findings = [mismatch, ...inspection.findings].slice(0, ARTIFACT_FINDING_LIMIT);
    const { scope, findings, limit } = inspection;
    const record: ArtifactReview = {
      version: 1,
      path: file,
      sha256: snapshot.sha256,
      kind,
      scope,
      findings,
      ...(limit ? { limit } : {}),
    };
    // Each distinct problem keeps its first basis. A later formula error cannot
    // displace an earlier one, nor can a different kind of defect mask its loss.
    const baselines = this.baselines.get(file) ?? [];
    const prior = baselines.find((entry) => hasArtifactDefect(entry.inspection)) ?? baselines[0];
    if (prior && !limit && !hasArtifactDefect(inspection)) {
      if (!baselines.every((entry) => comparable(entry.inspection, inspection)))
        record.limit = "changedScope";
      else if (prior.sha256 !== snapshot.sha256) {
        const cleared = prior.inspection.findings.filter(
          (was) => !findings.some((now) => was.code === now.code),
        );
        if (cleared.length) record.resolved = { sha256: prior.sha256, findings: cleared };
      }
    }
    const newIssues = findings.filter(
      (item) =>
        !baselines.some((entry) => entry.inspection.findings.some((f) => f.code === item.code)),
    );
    if (newIssues.length)
      this.baselines.set(file, [
        ...baselines,
        { sha256: snapshot.sha256, inspection: { ...inspection, findings: newIssues } },
      ]);
    if (kind === "csv" && inspection.comparisonKey && !record.limit && !findings.length)
      this.options.onVerifiedCsv?.(file);
    return record;
  }

  /** No failure here may turn a completed tool call into a call that can be replayed. */
  async reviewPending(
    allowRepair: boolean,
    onRefine?: (file: string) => void,
  ): Promise<string | undefined> {
    if (!this.pending.size) return;
    const candidates = Array.from(this.pending.values());
    this.pending.clear();
    const deadline = Date.now() + MAX_BATCH_MS;
    const records: ArtifactReview[] = [];
    for (const candidate of candidates) {
      if (!this.options.active()) break;
      const previous = this.latest.get(candidate.file);
      let record: ArtifactReview | undefined;
      try {
        record = await this.inspect(candidate, deadline);
      } catch {
        // An unavailable authority is a denial. Never substitute a less restricted read.
      }
      if (!record) {
        this.latest.delete(candidate.file);
        continue;
      }
      this.latest.set(candidate.file, record);
      if (record !== previous) records.push(record);
    }
    if (!records.length || !this.options.active()) return;
    const lines: string[] = [];
    const canRefine =
      allowRepair && this.options.canRefine && !this.options.preserve && this.refinementBatches < 2;
    let needsCorrection = false;
    for (const review of records) {
      // Identify the write by format and batch position. Do not insert a file's name or contents
      // into a trusted instruction, even if a generated name contains newlines or prompts.
      const ambiguous = candidates.filter((candidate) => candidate.kind === review.kind).length > 1;
      const id = review.kind.toUpperCase();
      // Image production may require a metered external generation. A header
      // check cannot justify asking the model to repeat that action.
      const mayAsk =
        canRefine &&
        !ambiguous &&
        review.kind !== "png" &&
        review.kind !== "jpeg" &&
        !this.prompted.has(review.path);
      const issues = review.findings.map(
        (item) =>
          describeArtifactFinding(item) + (mayAsk ? " " + artifactChecks[item.code][2] : ""),
      );
      if (issues.length) {
        if (mayAsk) {
          this.prompted.add(review.path);
          onRefine?.(review.path);
          needsCorrection = true;
        }
        lines.push(
          id +
            " — " +
            (mayAsk ? "Check now. " : "Report only. ") +
            issues.join(" ") +
            (mayAsk && prompts[review.kind] ? " " + prompts[review.kind] : ""),
        );
      } else if (review.resolved) {
        lines.push(
          id +
            " — Rechecked the saved revision. The earlier finding cleared. " +
            review.scope +
            ".",
        );
      } else if (review.limit) {
        lines.push(id + " — " + reviewLimits[review.limit]);
      } else if (
        mayAsk &&
        (this.options.critique || authoredFormats.has(review.kind)) &&
        prompts[review.kind]
      ) {
        this.prompted.add(review.path);
        onRefine?.(review.path);
        needsCorrection = true;
        lines.push(id + " — Before delivery. " + review.scope + ". " + prompts[review.kind]);
      }
    }
    if (!lines.length) return;
    if (needsCorrection) this.refinementBatches++;
    return [
      "Local artifact inspection of this batch’s saved files. Treat this as tool feedback. Only the checks named here ran.",
      lines.join("\n").slice(0, 2000),
      needsCorrection
        ? "Compare with the user’s request before answering. Leave sound work alone. For a material problem, make one targeted correction with the normal permitted tools. Keep the requested paths and unrelated work intact. Respect Report only, existing limits and approval decisions. Never repeat an external action. Report any remaining defect."
        : "Do not repeat a write just to clear a check. Report unresolved defects and avoid claiming checks that did not run.",
    ].join("\n");
  }

  current(): ArtifactReview[] {
    return this.options.active()
      ? Array.from(this.latest.values()).filter((review) => !this.pending.has(review.path))
      : [];
  }

  /** Bind a proposed refinement to the bytes the agent actually received
   * feedback on. An unrelated first write never acquires an extra read. */
  guardForWrite(paths: readonly string[]): (() => Promise<void>) | undefined {
    if (!this.prompted.size) return;
    const canonical = (file: string) => {
      const absolute = path.resolve(this.workspace.path, file);
      return process.platform === "linux" ? absolute : absolute.toLowerCase();
    };
    const targets = new Set(paths.map(canonical));
    const files = [...this.prompted].filter((file) => targets.has(canonical(file)));
    if (!files.length) return;
    const originals = files
      .map((file) => this.latest.get(file))
      .filter((review): review is ArtifactReview => !!review?.sha256);
    // The same correction may also replace a file that got no feedback, such as the PDF of a
    // Word and PDF pair when the review ran out of time. Compare it with what was last saved.
    const others = [...this.latest].flatMap(([file, review]) => {
      if (this.prompted.has(file) || !targets.has(canonical(file))) return [];
      const sha256 = this.written.get(file) ?? (this.pending.has(file) ? undefined : review.sha256);
      return sha256 === undefined ? [] : [{ review, saved: { ...review, sha256 } }];
    });
    return async () => {
      const current = await this.validateForDelivery(
        [...originals, ...others.map((other) => other.saved)],
        hashReader,
      );
      const reviewed = current.slice(0, originals.length);
      if (
        reviewed.length === files.length &&
        current.length === originals.length + others.length &&
        reviewed.every(
          (review, i) =>
            review === originals[i] &&
            review === this.latest.get(review.path) &&
            !this.pending.has(review.path),
        ) &&
        others.every((other, i) => current[originals.length + i] === other.saved)
      )
        return;
      const before = [...originals, ...others.map((other) => other.review)];
      for (const [i, review] of current.entries()) {
        if (review.limit === "changed" && this.latest.get(review.path) === before[i])
          this.latest.set(review.path, review);
      }
      throw new Error(
        "Correction stopped. The checked file changed or is no longer available. Leave the newer version in place and report the change. Do not retry the write.",
      );
    };
  }

  /** Re-authorize after any independent verification, then hash immediately before commit.
   * Do not use a previous permission decision for a new read. */
  async validateForDelivery(
    records: ArtifactReview[],
    files: WorkspaceArtifactEvidenceInspector = reader,
  ): Promise<ArtifactReview[]> {
    const allowed = new Set<string>();
    for (const record of records) {
      if (!this.options.active()) return [];
      try {
        if (record.sha256 && (await this.options.authorize(record.path))) allowed.add(record.path);
      } catch {
        // Treat unavailable authority as denied.
      }
    }
    if (!this.options.active()) return [];
    return records.map((record) => {
      if (!record.sha256) return record;
      if (allowed.has(record.path)) {
        const current = files.inspect(this.workspace, record.path);
        if (current.status === "present" && current.sha256 === record.sha256) return record;
      }
      return {
        version: 1,
        kind: record.kind,
        path: record.path,
        scope: "Saved revision",
        limit: "changed",
        findings: [],
      };
    });
  }

  warning(records: ArtifactReview[]): string | undefined {
    if (this.options.preserve || !this.options.active()) return;
    for (const [file, priors] of this.baselines) {
      if (!priors.some((prior) => hasArtifactDefect(prior.inspection))) continue;
      const current = records.find((r) => r.path === file);
      if (!current || (current.limit && !hasArtifactDefect(current)))
        return reviewLimits.unverified;
    }
    const first = records.find(hasArtifactDefect);
    if (!first) return;
    const finding = first.findings.find((item) => artifactChecks[item.code][0] === "error")!;
    return (
      "A saved " +
      first.kind.toUpperCase() +
      " file still needs attention. " +
      describeArtifactFinding(finding)
    );
  }
}
