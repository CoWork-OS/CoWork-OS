import path from "node:path";
import { projectFilePathSchema } from "../../../shared/project-delivery";
import type { Workspace } from "../../../shared/types";
import { assertProjectFileContents, readProjectFile } from "../../projects/project-delivery";
import { WorkspaceArtifactEvidenceInspector } from "../../sessions/WorkspaceArtifactEvidenceInspector";
import { modifiedSince } from "../../utils/file-freshness";
import { hasMp4Header, MAX_VIDEO_BYTES } from "../skills/video-file";
import type { ArtifactReviewSession } from "../artifact-review/session";
import { outputsStillOwed } from "../executor-child-sessions";
import {
  detectReadOnlyConstraint,
  extractExplicitOutputRequirements,
  normalizePromptForContracts,
} from "../executor-completion-utils";

const videoInspector = new WorkspaceArtifactEvidenceInspector({ maxBytes: MAX_VIDEO_BYTES });

// Only direct, complete imperatives qualify. A document mentioned as the
// source, a quoted example, a question or a negated instruction is not an output.
const documentTarget = String.raw`([\p{L}\p{N}_-]+(?:[./][\p{L}\p{N}_-]+)*\.)?(pdf|docx|xlsx)`;
const directDocumentCommands = [
  new RegExp(
    String.raw`^(?:(?:por favor|s'il vous plaît),?\s+)?(?:crie|gere|crea|genera|crée|génère)\s+` +
      String.raw`(?:(?:um|un|o|el|le)\s+)?(?:(?:arquivo|ficheiro|archivo|documento|fichier|document)\s+)?${documentTarget}[.!]?$`,
    "iu",
  ),
  new RegExp(
    String.raw`^(?:lütfen\s+)?(?:bir\s+)?${documentTarget}(?:\s+dosyası)?\s+oluştur(?:un)?[.!]?$`,
    "iu",
  ),
  new RegExp(
    String.raw`^(?:请)?(?:生成|创建)(?:一份|一个)?\s*${documentTarget}\s*(?:文件|文档)?[。！!]?$`,
    "iu",
  ),
];

function directDocumentRequest(prompt: string) {
  for (const command of directDocumentCommands) {
    const match = command.exec(prompt);
    if (!match) continue;
    const [, stem, format] = match;
    return {
      paths: stem ? [stem + format] : [],
      extensions: ["." + format!.toLowerCase()],
      alternatives: [],
    };
  }
  return undefined;
}

/**
 * File evidence belongs to a single user turn, including that turn's continuations.
 * Never consult the previous answer, headings, cached workspace listings or a tool's
 * success flag alone. Check the written bytes again immediately before completing.
 */
export class TurnOutputEvidence {
  private readonly paths: Set<string>;
  private readonly extensions: Set<string>;
  /** Files the user named as a choice ("a.txt or b.txt"): one of each group is enough. */
  private alternatives: string[][];
  private readonly writes = new Map<string, string>();

  constructor(
    private readonly workspace: Workspace,
    request: string,
    readonly reviews?: ArtifactReviewSession,
  ) {
    const prompt = normalizePromptForContracts(request);
    const outputs = detectReadOnlyConstraint(prompt)
      ? { paths: [], extensions: [], alternatives: [] }
      : (directDocumentRequest(prompt) ?? extractExplicitOutputRequirements("", prompt));
    this.paths = new Set(outputs.paths.map((file) => this.key(file)));
    this.extensions = new Set(outputs.extensions);
    this.alternatives = outputs.alternatives.map((group) => group.map((file) => this.key(file)));
  }

  get required(): boolean {
    return this.extensions.size > 0;
  }

  private key(filename: string): string {
    return path.resolve(this.workspace.path, filename);
  }

  private digest(filename: string, since?: number): string | undefined {
    const relative = path.relative(this.workspace.path, filename).split(path.sep).join("/");
    const parsed = projectFilePathSchema.safeParse(relative);
    if (!parsed.success) return undefined;
    try {
      if (/\.mp4$/i.test(parsed.data)) {
        const media = videoInspector.inspectWithHeader(this.workspace, parsed.data);
        if (media.status !== "present" || !media.header || !hasMp4Header(media.header, media.size))
          return undefined;
        if (since !== undefined && !modifiedSince(media.modifiedAtMs, since)) return undefined;
        return media.sha256;
      }
      const spec = { version: 1, kind: "file", path: parsed.data } as const;
      const snapshot = readProjectFile(this.workspace, spec);
      if (since !== undefined && !modifiedSince(snapshot.modifiedAtMs, since)) return undefined;
      assertProjectFileContents(snapshot.bytes, spec);
      return snapshot.sha256;
    } catch {
      return undefined;
    }
  }

  observeWrite(filename: string, registeredSha256?: string, since?: number): void {
    if (!this.extensions.has(path.extname(filename).toLowerCase())) return;
    const target = path.resolve(this.workspace.path, filename);
    const digest = this.digest(target, since);
    if (!digest || (registeredSha256 !== undefined && registeredSha256 !== digest)) {
      this.writes.delete(target);
      return;
    }
    this.writes.set(target, digest);
  }

  /**
   * Counts files that were written since `since` without a receipt: those the user named, and
   * `alsoWritten`. The bytes on disk are checked like those of any other write.
   */
  observeOnDisk(alsoWritten: string[], since: number): void {
    for (const file of [...this.paths, ...this.alternatives.flat(), ...alsoWritten]) {
      const target = this.key(file);
      if (this.digest(target, since)) this.observeWrite(target, undefined, since);
    }
  }

  /** The turn started a session: saving the files that session was told about is up to it. */
  handOver(outputs: readonly string[]): void {
    const owed = outputsStillOwed(
      {
        paths: [...this.paths],
        extensions: [...this.extensions],
        alternatives: this.alternatives,
      },
      outputs,
    );
    for (const file of this.paths) if (!owed.paths.includes(file)) this.paths.delete(file);
    for (const extension of this.extensions) {
      if (!owed.extensions.includes(extension)) this.extensions.delete(extension);
    }
    this.alternatives = owed.alternatives;
  }

  missing(): string[] {
    const missingPaths = new Set(this.paths);
    const missingExtensions = new Set(this.extensions);
    for (const [filename, digest] of this.writes) {
      if (this.digest(filename) !== digest) continue;
      missingPaths.delete(this.key(filename));
      missingExtensions.delete(path.extname(filename).toLowerCase());
    }
    for (const group of this.alternatives) {
      if (group.every((file) => missingPaths.has(file))) continue;
      for (const file of group) {
        if (!missingPaths.delete(file)) continue;
        const extension = path.extname(file).toLowerCase();
        const stillWanted = [...missingPaths].some(
          (other) => path.extname(other).toLowerCase() === extension,
        );
        if (!stillWanted) missingExtensions.delete(extension);
      }
    }
    // When the user named a file, report its path instead of repeating its format.
    const labels = [...missingPaths].map((filename) => {
      missingExtensions.delete(path.extname(filename).toLowerCase());
      return path.relative(this.workspace.path, filename);
    });
    return [...labels, ...missingExtensions];
  }
}
