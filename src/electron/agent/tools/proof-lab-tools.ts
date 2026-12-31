import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { Workspace } from "../../../shared/types";
import type { LLMTool } from "../llm/types";

type Profile = "core" | "mathlib";
type Mode = "prove" | "disprove";

interface Receipt {
  verdict: "proved" | "disproved" | "unresolved";
  status: "accepted" | "failed" | "unavailable";
  statementSha256: string;
  candidateSha256: string;
  kernels?: string[];
  receiptPath: string;
}

interface ProofRunner {
  readCaseFile(directory: string, file: string): Promise<Buffer>;
  lockStatement(directory: string, profile: Profile): Promise<unknown>;
  verifyCandidate(
    directory: string,
    mode: Mode,
    candidate: string,
    digest: string,
    timeoutSeconds: number,
    comparator?: undefined,
    bundleFile?: undefined,
    signal?: AbortSignal,
  ): Promise<Receipt>;
}

export const PROOF_LAB_TOOL_NAME = "proof_lab_verify";
const VERIFIER_TIMEOUT_SECONDS = 420;
export const PROOF_LAB_TOOL_TIMEOUT_MS = (VERIFIER_TIMEOUT_SECONDS + 150) * 1000;
const MAX_SOURCE_BYTES = 256 * 1024;
const submissionSchema = z.strictObject({
  mode: z.enum(["prove", "disprove"]).describe("Whether the source proves Claim or its negation."),
  proof: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SOURCE_BYTES)
    .describe(
      'Lean proof term only, for example "by\n  intro x\n  rfl". CoWork OS supplies the theorem declaration and import Statement.',
    ),
  imports: z
    .array(z.string().regex(/^(?:Mathlib|Std|Init|Lean)(?:\.[A-Za-z][A-Za-z0-9_]*)*$/))
    .max(16)
    .optional()
    .describe("Additional Lean modules, if needed. Mathlib requires the mathlib profile."),
});

export const PROOF_LAB_TOOL: LLMTool = {
  name: PROOF_LAB_TOOL_NAME,
  description:
    "Check a Lean candidate with all six kernels against the exact approved statement. Saves a fresh receipt, candidate snapshot and verifier log in the case. Returns Lean diagnostics for a failed candidate.",
  input_schema: z.toJSONSchema(submissionSchema) as LLMTool["input_schema"],
  runtime: {
    concurrencyClass: "exclusive",
    readOnly: false,
    approvalKind: "workspace_policy",
    sideEffectLevel: "low",
    interruptBehavior: "cancel",
    deferLoad: false,
    alwaysExpose: false,
    resultKind: "generic",
    supportsContextMutation: false,
    capabilityTags: ["core"],
    exposure: "conditional",
  },
};

interface ApprovedRequest {
  directory: string;
  profile: Profile;
  digest: string;
  question: string;
}

/** Only the leading user command can authorize an exact statement. */
export function parseApprovedProofRequest(prompt: string): ApprovedRequest | undefined {
  if (!/^\s*\/proof\s+--approved(?:\s|$)/.test(prompt)) return;
  const parsed = prompt
    .trim()
    .match(
      /^\/proof[ \t]+--approved[ \t]+(\S+)[ \t]+(core|mathlib)[ \t]+([a-f0-9]{64})(?:[ \t\r\n]+([\s\S]*))?$/,
    );
  if (!parsed) {
    throw new Error(
      "Use /proof --approved CASE_DIRECTORY core|mathlib STATEMENT_SHA256 [question].",
    );
  }
  const [, directory, profile, digest, question = ""] = parsed;
  if (
    directory !== "." &&
    directory.split("/").some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === "..")
  ) {
    throw new Error("Use a workspace-relative case directory or . for the workspace root.");
  }
  return { directory, profile: profile as Profile, digest, question };
}

function isWithin(root: string, destination: string): boolean {
  const path = relative(root, destination);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function loadBundledRunner(): ProofRunner {
  const requireRuntime = createRequire(__filename);
  const packaged = Boolean(process.versions.electron && requireRuntime("electron").app?.isPackaged);
  const resourcesDir = packaged
    ? process.resourcesPath
    : resolve(__dirname, "../../../../../resources");
  return requireRuntime(
    join(resourcesDir, "plugin-packs/proof-lab/skills/proof-lab/scripts/proof.mjs"),
  ) as ProofRunner;
}

export class ApprovedProofLabCase {
  private constructor(
    readonly request: ApprovedRequest,
    readonly workspaceId: string,
    readonly directory: string,
    private readonly workspaceRoot: string,
    private readonly approvedSource: Buffer,
    private readonly runner: ProofRunner,
  ) {}

  static async fromApproval(
    request: ApprovedRequest,
    workspace: Workspace,
    runner = loadBundledRunner(),
  ): Promise<ApprovedProofLabCase> {
    if (!workspace.permissions.read || !workspace.permissions.write) {
      throw new Error("Proof Lab needs read and write access to the selected workspace.");
    }
    const root = await realpath(workspace.path);
    const directory = await realpath(resolve(root, request.directory));
    if (!isWithin(root, directory) || !(await stat(directory)).isDirectory()) {
      throw new Error("The Proof Lab case must be a directory inside the selected workspace.");
    }
    const statement = await runner.readCaseFile(directory, "Statement.lean");
    if (!statement.length || hash(statement) !== request.digest) {
      throw new Error("Statement.lean does not match the SHA-256 approved in the request.");
    }
    return new ApprovedProofLabCase(request, workspace.id, directory, root, statement, runner);
  }

  get statement(): string {
    return this.approvedSource.toString("utf8");
  }

  private async checkApproval(workspace: Workspace): Promise<void> {
    if (
      workspace.id !== this.workspaceId ||
      !workspace.permissions.read ||
      !workspace.permissions.write ||
      (await realpath(workspace.path)) !== this.workspaceRoot ||
      (await realpath(resolve(this.workspaceRoot, this.request.directory))) !== this.directory ||
      hash(await this.runner.readCaseFile(this.directory, "Statement.lean")) !== this.request.digest
    ) {
      throw new Error("The workspace or statement changed. Approve the exact statement again.");
    }
  }

  private async preserveLock(staging: string): Promise<void> {
    const lockFile = "statement.lock.json";
    const trustedLock = join(staging, lockFile);
    try {
      await copyFile(trustedLock, join(this.directory, lockFile), constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const current = JSON.parse(
        (await this.runner.readCaseFile(this.directory, lockFile)).toString(),
      );
      const expected = JSON.parse(await readFile(trustedLock, "utf8"));
      if (
        current.statementSha256 !== expected.statementSha256 ||
        current.leanVersion !== expected.leanVersion ||
        (current.profile ?? "core") !== expected.profile
      ) {
        throw new Error(
          "This folder already locks a different statement or profile. Use a new case folder.",
        );
      }
    }
  }

  async verify(workspace: Workspace, input: unknown, signal?: AbortSignal) {
    const { mode, proof, imports = [] } = submissionSchema.parse(input);
    if (
      this.request.profile === "core" &&
      imports.some((module) => /^Mathlib(?:\.|$)/.test(module))
    ) {
      throw new Error("The approved core profile cannot import Mathlib.");
    }
    const theoremType = mode === "prove" ? "Claim" : "¬ Claim";
    const source = [
      "import Statement",
      ...[...new Set(imports)].map((module) => `import ${module}`),
      "",
      `theorem proofLabResult : ${theoremType} := ${proof}`,
      "",
    ].join("\n");
    if (Buffer.byteLength(source) > MAX_SOURCE_BYTES)
      throw new Error("Lean candidate exceeds 256 KiB.");
    await this.checkApproval(workspace);
    signal?.throwIfAborted();
    const staging = await mkdtemp(join(tmpdir(), "cowork-proof-"));
    try {
      const candidate = "candidate.lean";
      await writeFile(join(staging, "Statement.lean"), this.approvedSource, { flag: "wx" });
      await writeFile(join(staging, candidate), source, { flag: "wx" });
      await this.runner.lockStatement(staging, this.request.profile);
      signal?.throwIfAborted();
      await this.checkApproval(workspace);
      await this.preserveLock(staging);
      const receipt = await this.runner.verifyCandidate(
        staging,
        mode,
        candidate,
        this.request.digest,
        VERIFIER_TIMEOUT_SECONDS,
        undefined,
        undefined,
        signal,
      );
      signal?.throwIfAborted();
      await this.checkApproval(workspace);

      const checkedDir = dirname(resolve(receipt.receiptPath));
      if (dirname(checkedDir) !== staging || !/^check-[A-Za-z0-9]+$/.test(basename(checkedDir))) {
        throw new Error("Proof Lab returned an unexpected evidence directory.");
      }
      const diagnostics = (await readFile(join(checkedDir, "comparator.log"), "utf8"))
        .split("\n")
        .filter((line) =>
          /(?:^|\s)(?:error:|warning:|unsolved goals|could not|unavailable)/i.test(line),
        )
        .slice(0, 12)
        .join("\n")
        .slice(0, 3000);
      // Move only the runner's preserved snapshots and logs into a freshly allocated case directory.
      const evidence = await mkdtemp(join(this.directory, "check-"));
      try {
        for (const file of await readdir(checkedDir)) {
          await copyFile(join(checkedDir, file), join(evidence, file), constants.COPYFILE_EXCL);
        }
      } catch (error) {
        await rm(evidence, { recursive: true, force: true });
        throw error;
      }
      const receiptPath = relative(this.workspaceRoot, join(evidence, "receipt.json"));
      return {
        ...receipt,
        receiptPath,
        diagnostics,
        success: receipt.status === "accepted" && receipt.kernels?.length === 6,
      };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
