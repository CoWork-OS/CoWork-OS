import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const leanVersion = "4.35.0";
const mathlibRevision = "56a005855ea17e0b0958f73ec801ae140b0a1679";
const mathlibDependencies = [
  // The transitive Git revisions are from Mathlib's lake-manifest.json at mathlibRevision.
  ["mathlib", "leanprover-community/mathlib4", mathlibRevision, mathlibRevision, "lean"],
  [
    "plausible",
    "leanprover-community/plausible",
    "dfa4f38190d07c37e315953e08b90fe2d95b3c24",
    "main",
  ],
  [
    "LeanSearchClient",
    "leanprover-community/LeanSearchClient",
    "d6b4c7be5be75ec4917c873ac50c756dc1436372",
    "main",
  ],
  [
    "importGraph",
    "leanprover-community/import-graph",
    "a41f0e9a4dea23188ea9cc1c41ac9f8bbafe0b93",
    "main",
  ],
  [
    "proofwidgets",
    "leanprover-community/ProofWidgets4",
    "df72b022e558978a1c50264cfc4d7fec86fa8e04",
    "main",
    "lean",
  ],
  ["aesop", "leanprover-community/aesop", "4a174c490d8707121c4a9290800489f105d85e07", "master"],
  ["Qq", "leanprover-community/quote4", "dce0ad79c486cb1fb504af04f953c3466b0c6db8", "master"],
  [
    "batteries",
    "leanprover-community/batteries",
    "66e469188fe07963e5cf666c7d4433f45b8131c5",
    "main",
  ],
  ["Cli", "leanprover/lean4-cli", "c24fe6078c630e89b489bffe59b3e20ac30d12c8", "v4.35.0"],
].map(([name, repo, rev, inputRev, config = "toml"]) => ({
  url: `https://github.com/${repo}`,
  type: "git",
  subDir: null,
  scope: repo.split("/")[0],
  rev,
  name,
  manifestFile: "lake-manifest.json",
  inputRev,
  inherited: name !== "mathlib",
  configFile: `lakefile.${config}`,
}));
const maxSourceBytes = 256 * 1024;
const checkArgs = ["comparator", "--paranoid", "--config=comparator.json"];
const allowedAxioms = ["propext", "Classical.choice", "Quot.sound"];
const lakeConfig = [
  'name = "proof_lab_check"',
  ...["Statement", "Challenge", "Solution"].flatMap((name) => [
    "",
    "[[lean_lib]]",
    `name = "${name}"`,
  ]),
].join("\n");

export function digest(content) {
  return createHash("sha256").update(content).digest("hex");
}

export function json(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function lakeFiles(profile) {
  const withMathlib = profile === "mathlib";
  const requirement = withMathlib
    ? `\n[[require]]\nname = "mathlib"\nscope = "leanprover-community"\ngit = "${mathlibDependencies[0].url}"\nrev = "${mathlibRevision}"\n`
    : "";
  return {
    "lean-toolchain": `leanprover/lean4:v${leanVersion}\n`,
    "lakefile.toml": lakeConfig + "\n" + requirement,
    "lake-manifest.json": json({
      version: withMathlib ? "1.3.0" : "1.1.0",
      packagesDir: ".lake/packages",
      packages: withMathlib ? mathlibDependencies : [],
      name: "proof_lab_check",
      lakeDir: ".lake",
      ...(withMathlib ? { fixedToolchain: true } : {}),
    }),
  };
}

export function verifierEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    ELAN_HOME: process.env.ELAN_HOME,
    LANG: "C.UTF-8",
  };
}

async function writeProject(directory, files) {
  await Promise.all(
    Object.entries(files).map(async ([file, contents]) => {
      const target = resolve(directory, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents, { flag: "wx" });
    }),
  );
}

async function requireLake(env, directory) {
  const { stdout } = await execute("lake", ["--version"], { cwd: directory, env, timeout: 15_000 });
  const version = stdout.trim();
  if (!version.endsWith(`(Lean version ${leanVersion})`)) {
    throw new Error(`Expected Lean ${leanVersion}. Found: ${version}`);
  }
  return version;
}

async function prepareMathlib(directory, modules) {
  if (modules.some((name) => !/^Mathlib(?:\.[A-Za-z][A-Za-z0-9_]*)*$/.test(name))) {
    throw new Error(
      "Provide Mathlib module names, for example Mathlib.Analysis.SpecialFunctions.Pow.Asymptotics.",
    );
  }
  // A new staging directory keeps the trusted cache setup separate from all submitted Lean code.
  await mkdir(directory, { mode: 0o700 });
  const root = await realpath(directory);
  const env = verifierEnv();
  await writeProject(root, lakeFiles("mathlib"));
  await requireLake(env, root);
  const packages = resolve(root, ".lake/packages");
  await mkdir(packages, { recursive: true });
  const gitOptions = { cwd: packages, env, timeout: 120_000 };
  await Promise.all(
    mathlibDependencies.map(async ({ name, url, rev }) => {
      await execute("git", ["init", "--quiet", name], gitOptions);
      await execute("git", ["-C", name, "remote", "add", "origin", url], gitOptions);
      await execute(
        "git",
        ["-C", name, "fetch", "--quiet", "--depth=1", "origin", rev],
        gitOptions,
      );
      await execute("git", ["-C", name, "checkout", "--quiet", "--detach", rev], gitOptions);
    }),
  );
  const output = await execute("lake", ["exe", "cache", "get", ...modules], {
    cwd: root,
    env,
    timeout: 900_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  await writeFile(resolve(root, "cache.log"), output.stdout + output.stderr, { flag: "wx" });
  await writeFile(
    resolve(root, "mathlib-ready.json"),
    json({ leanVersion, mathlibRevision, modules }),
    {
      flag: "wx",
    },
  );
  return { directory: root, leanVersion, mathlibRevision, modules };
}

export async function mathlibCache() {
  const configured = process.env.COWORK_PROOF_MATHLIB_DIR;
  if (!configured) {
    throw new Error("Set COWORK_PROOF_MATHLIB_DIR to an operator-prepared Mathlib cache.");
  }
  const cache = await realpath(configured);
  const { "lake-manifest.json": manifest } = lakeFiles("mathlib");
  if ((await readFile(resolve(cache, "lake-manifest.json"), "utf8")) !== manifest) {
    throw new Error("The Mathlib cache dependency manifest differs from the pinned manifest.");
  }
  const marker = JSON.parse(await readFile(resolve(cache, "mathlib-ready.json"), "utf8"));
  if (marker.leanVersion !== leanVersion || marker.mathlibRevision !== mathlibRevision) {
    throw new Error("The Mathlib cache was prepared for a different version.");
  }
  return {
    packages: resolve(cache, ".lake/packages"),
    names: mathlibDependencies.map(({ name }) => name),
  };
}

async function stageMathlib(directory, signal) {
  const { packages } = await mathlibCache();
  const lakeDir = resolve(directory, ".lake");
  await mkdir(lakeDir);
  await execute("cp", ["-a", "--reflink=auto", "--", packages, lakeDir], {
    env: verifierEnv(),
    timeout: 120_000,
    killSignal: "SIGKILL",
    signal,
  });
}

export async function readCaseFile(caseDir, file, maxBytes = maxSourceBytes) {
  if (typeof file !== "string" || isAbsolute(file))
    throw new Error("Use a path relative to the case directory.");
  const resolved = await realpath(resolve(caseDir, file));
  const within = relative(caseDir, resolved);
  if (!within || within === ".." || within.startsWith(".." + sep) || isAbsolute(within)) {
    throw new Error("The file must be inside the case directory.");
  }
  const handle = await open(
    resolved,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    if (!(await handle.stat()).isFile()) throw new Error("Expected a regular file.");
    const bytes = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) throw new Error(`Case file exceeds ${maxBytes / 1024} KiB.`);
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

export async function lockStatement(directory, profile = "core") {
  if (!["core", "mathlib"].includes(profile)) throw new Error("Use the core or mathlib profile.");
  const caseDir = await realpath(directory);
  const statement = await readCaseFile(caseDir, "Statement.lean");
  if (statement.length === 0) throw new Error("Statement.lean is empty.");
  const lock = { statementSha256: digest(statement), leanVersion, profile };
  await writeFile(resolve(caseDir, "statement.lock.json"), json(lock), { flag: "wx" });
  return lock;
}

async function readProofModules(caseDir, bundleFile) {
  if (!bundleFile) return {};
  const files = JSON.parse((await readCaseFile(caseDir, bundleFile)).toString());
  if (
    !Array.isArray(files) ||
    files.length > 120 ||
    new Set(files).size !== files.length ||
    files.some(
      (file) =>
        typeof file !== "string" ||
        !/^ProofSupport\/(?:[A-Za-z][A-Za-z0-9_]*\/)*[A-Za-z][A-Za-z0-9_]*\.lean$/.test(file),
    )
  ) {
    throw new Error("Use a JSON array of up to 120 distinct Lean sources under ProofSupport/.");
  }
  const entries = [];
  let total = 0;
  for (const file of files) {
    const source = await readCaseFile(caseDir, file);
    total += source.length;
    if (total > 4 * 1024 * 1024) throw new Error("Proof support source exceeds 4 MiB.");
    entries.push([file, source]);
  }
  return Object.fromEntries(entries);
}

function projectFiles(statement, candidate, mode, profile, modules) {
  const theoremType = mode === "disprove" ? "¬ Claim" : "Claim";
  const lake = lakeFiles(profile);
  if (Object.keys(modules).length)
    lake["lakefile.toml"] += '\n[[lean_lib]]\nname = "ProofSupport"\n';
  return {
    "Statement.lean": statement,
    "Challenge.lean": `import Statement\n\ntheorem proofLabResult : ${theoremType} := by sorry\n`,
    "Solution.lean": candidate,
    ...lake,
    ...modules,
    "comparator.json": json({
      challenge_module: "Challenge",
      solution_module: "Solution",
      theorem_names: ["proofLabResult"],
      permitted_axioms: allowedAxioms,
    }),
  };
}

const kernelAcceptance = {
  "leanchecker-paranoid": "Lean paranoid kernel accepts the solution",
  lean4lean: "lean4lean kernel accepts the solution",
  nanoda: "nanoda kernel accepts the solution",
  "con-leche": "con-leche kernel accepts the solution",
  "con-ron": "con-ron kernel accepts the solution",
  "lean-default": "Lean default kernel accepts the solution",
};

async function runComparator(directory, timeoutSeconds, profile, signal) {
  if (platform() !== "linux" || process.getuid?.() === 0) {
    return { status: "unavailable", diagnostics: "Use a non-root Linux worker with bubblewrap." };
  }

  const env = verifierEnv();
  const options = {
    cwd: directory,
    env,
    maxBuffer: 512 * 1024,
    timeout: timeoutSeconds * 1000,
    killSignal: "SIGKILL",
    signal,
  };
  let version;
  try {
    version = await requireLake(env, directory);
    if (profile === "mathlib") await stageMathlib(directory, signal);
  } catch (error) {
    return { status: "unavailable", diagnostics: error.stderr || error.message };
  }

  try {
    const { stdout, stderr } = await execute("lake", checkArgs, options);
    const diagnostics = stdout + stderr;
    const lines = new Set(diagnostics.split(/\r?\n/).map((line) => line.trim()));
    const kernels = Object.keys(kernelAcceptance).filter((kernel) => lines.has(kernelAcceptance[kernel]));
    if (kernels.length !== Object.keys(kernelAcceptance).length) {
      return { status: "unavailable", version, kernels, diagnostics: diagnostics + "\nIncomplete six-kernel result.\n" };
    }
    return { status: "accepted", version, kernels, diagnostics };
  } catch (error) {
    const diagnostics = [error.stdout, error.stderr, error.message].filter(Boolean).join("\n");
    const status = error.code === 1 ? "failed" : "unavailable";
    return { status, version, diagnostics };
  }
}

export async function verifyCandidate(
  directory,
  mode,
  candidateFile,
  expectedDigest,
  timeoutSeconds = 120,
  comparator = runComparator,
  bundleFile,
  signal,
) {
  if (!["prove", "disprove"].includes(mode)) throw new Error("Use prove or disprove.");
  if (!/^[0-9a-f]{64}$/.test(expectedDigest))
    throw new Error("Provide the approved statement SHA-256.");
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) {
    throw new Error("Verification timeout must be between 1 and 600 seconds.");
  }

  const caseDir = await realpath(directory);
  const lock = JSON.parse((await readCaseFile(caseDir, "statement.lock.json")).toString());
  const profile = lock.profile ?? "core";
  const statement = await readCaseFile(caseDir, "Statement.lean");
  if (
    !["core", "mathlib"].includes(profile) ||
    lock.leanVersion !== leanVersion ||
    lock.statementSha256 !== expectedDigest ||
    digest(statement) !== expectedDigest
  ) {
    throw new Error("The statement or toolchain differs from the approved lock.");
  }
  const candidate = await readCaseFile(caseDir, candidateFile);
  if (candidate.length === 0) throw new Error("The candidate file is empty.");
  const modules = await readProofModules(caseDir, bundleFile);

  const checkDir = await mkdtemp(resolve(caseDir, "check-"));
  const project = projectFiles(statement, candidate, mode, profile, modules);
  await writeProject(checkDir, project);

  const result = await comparator(checkDir, timeoutSeconds, profile, signal);
  const verdict =
    result.status === "accepted" ? (mode === "prove" ? "proved" : "disproved") : "unresolved";
  const receipt = {
    schemaVersion: 2,
    verdict,
    mode,
    status: result.status,
    statementSha256: expectedDigest,
    candidateSha256: digest(candidate),
    configSha256: digest(project["comparator.json"]),
    dependencyManifestSha256: digest(project["lake-manifest.json"]),
    files: Object.fromEntries(
      Object.entries(project).map(([name, content]) => [name, digest(content)]),
    ),
    logSha256: digest(result.diagnostics),
    leanVersion,
    profile,
    mathlibRevision: profile === "mathlib" ? mathlibRevision : null,
    comparatorVersion: result.version ?? null,
    ...(result.kernels ? { kernels: result.kernels } : {}),
    command: ["lake", ...checkArgs],
    timeoutSeconds,
    checkedAt: new Date().toISOString(),
  };
  await writeFile(resolve(checkDir, "comparator.log"), result.diagnostics, { flag: "wx" });
  await writeFile(resolve(checkDir, "receipt.json"), json(receipt), { flag: "wx" });
  // The verifier's intermediate objects are disposable. The project and log can be replayed.
  await rm(resolve(checkDir, ".lake"), { force: true, recursive: true });
  return { ...receipt, receiptPath: relative(process.cwd(), resolve(checkDir, "receipt.json")) };
}

async function main(args) {
  const [action, directory, mode, candidateFile, expectedDigest, timeout] = args;
  if (action === "prepare-mathlib" && args.length >= 2)
    return prepareMathlib(directory, args.slice(2));
  if (action === "lock" && (args.length === 2 || args.length === 3)) {
    return lockStatement(directory, mode);
  }
  if (action === "verify" && args.length >= 5 && args.length <= 7) {
    return verifyCandidate(
      directory,
      mode,
      candidateFile,
      expectedDigest,
      timeout === undefined ? 120 : Number(timeout),
      runComparator,
      args[6],
    );
  }
  if (["campaign", "export"].includes(action)) {
    const { runCampaign } = await import("./campaign.mjs");
    return runCampaign(args, {
      digest,
      projectFiles,
      leanVersion,
      json,
      readCaseFile,
      verifyCandidate,
      runComparator,
      verifierEnv,
    });
  }
  if (["check", "goal", "inspect", "search", "experiment", "language-server"].includes(action)) {
    const { runLeanTool } = await import("./lean-tools.mjs");
    return runLeanTool(args, { mathlibCache, readCaseFile, verifierEnv });
  }
  throw new Error(
    "Usage: proof.mjs lock|prepare-mathlib|verify|campaign|export|check|goal|inspect|search|experiment|language-server. See the Proof Lab guide for arguments.",
  );
}

async function runCli() {
  try {
    const result = await main(process.argv.slice(2));
    if (result !== undefined) process.stdout.write(json(result));
    if (result?.status === "failed") process.exitCode = 1;
    if (result?.status === "unavailable") process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`Proof Lab: ${error.message}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void runCli();
