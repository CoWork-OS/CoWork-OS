import { link, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";

const idPattern = /^[a-z][a-z0-9-]{0,47}$/;
const shaPattern = /^[0-9a-f]{64}$/;
const checkFilePattern = /^check-[A-Za-z0-9]+\/receipt\.json$/;
const projectFilePattern =
  /^(?:Statement\.lean|Challenge\.lean|Solution\.lean|lean-toolchain|lakefile\.toml|lake-manifest\.json|comparator\.json|ProofSupport\/(?:[A-Za-z][A-Za-z0-9_]*\/)*[A-Za-z][A-Za-z0-9_]*\.lean)$/;
const kernelNames = [
  "Lean paranoid",
  "lean4lean",
  "nanoda",
  "con-leche",
  "con-ron",
  "Lean default",
];
const legacyFiles = {
  "Statement.lean": "statementSha256",
  "Solution.lean": "candidateSha256",
  "comparator.json": "configSha256",
  "lake-manifest.json": "dependencyManifestSha256",
};

function initialState() {
  return {
    phase: "draft",
    lemmas: [],
    attempts: [],
    reviews: {},
    receipts: {},
    hints: [],
    checks: {},
  };
}

function applyEvent(state, { type, data, at }) {
  switch (type) {
    case "plan":
      return { ...state, lemmas: data };
    case "phase":
      return { ...state, phase: data };
    case "hint":
      return { ...state, hints: [...state.hints, { at, ...data }] };
    case "attempt":
      return { ...state, attempts: [...state.attempts, { at, ...data }] };
    case "draft":
    case "review":
      return { ...state, reviews: { ...state.reviews, [data.id]: { at, ...data } } };
    case "accept":
      return { ...state, receipts: { ...state.receipts, [data.id]: { at, ...data } } };
    case "check":
      return { ...state, checks: { ...state.checks, [data.id]: { at, ...data } } };
    default:
      throw new Error(`Unknown campaign event: ${type}`);
  }
}

async function ledger(root) {
  const dir = join(root, ".proof-lab");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await realpath(dir)) !== dir)
    throw new Error("Campaign state must be stored inside the case.");
  return dir;
}

function eventPath(dir, index) {
  return join(dir, `event-${String(index).padStart(6, "0")}.json`);
}

async function readLedger(dir) {
  let state = initialState();
  const events = (await readdir(dir)).filter((file) => /^event-[0-9]{6}\.json$/.test(file)).sort();
  for (const [index, file] of events.entries()) {
    if (join(dir, file) !== eventPath(dir, index + 1))
      throw new Error("Campaign history has a gap.");
    state = applyEvent(state, JSON.parse(await readFile(join(dir, file), "utf8")));
  }
  return { state, version: events.length };
}

async function record(dir, create, json) {
  const temporary = await mkdtemp(join(dir, ".write-"));
  const file = join(temporary, "event.json");
  try {
    for (let retry = 0; retry < 8; retry++) {
      const { state, version } = await readLedger(dir);
      const event = { at: new Date().toISOString(), ...(await create(state)) };
      await writeFile(file, json(event));
      try {
        await link(file, eventPath(dir, version + 1));
      } catch (error) {
        if (error.code === "EEXIST") continue;
        throw error;
      }
      return { ...applyEvent(state, event), version: version + 1 };
    }
    throw new Error("The campaign changed repeatedly. Retry the operation.");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function validatePlan(plan) {
  if (!Array.isArray(plan?.lemmas) || plan.lemmas.length < 1 || plan.lemmas.length > 120) {
    throw new Error("Provide a plan with 1 to 120 lemmas, including root.");
  }
  const lemmas = new Map();
  for (const { id, title, claim, dependsOn = [] } of plan.lemmas) {
    if (
      typeof id !== "string" ||
      !idPattern.test(id) ||
      lemmas.has(id) ||
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 240 ||
      !Array.isArray(dependsOn) ||
      new Set(dependsOn).size !== dependsOn.length ||
      dependsOn.some((dependency) => typeof dependency !== "string") ||
      (claim !== undefined && (typeof claim !== "string" || !claim.trim() || claim.length > 20000))
    ) {
      throw new Error("Use unique lemma IDs, titles, and distinct dependency IDs.");
    }
    lemmas.set(id, { id, title, dependsOn, ...(claim === undefined ? {} : { claim }) });
  }
  const visited = new Set();
  const active = new Set();
  function visit(id) {
    if (active.has(id)) throw new Error(`Cyclic lemma dependency: ${id}`);
    if (visited.has(id)) return;
    if (!lemmas.has(id)) throw new Error(`Unknown lemma dependency: ${id}`);
    active.add(id);
    for (const dependency of lemmas.get(id).dependsOn) visit(dependency);
    active.delete(id);
    visited.add(id);
  }
  visit("root");
  if (visited.size !== lemmas.size) throw new Error("Every lemma must be reachable from root.");
  return [...lemmas.values()];
}

async function inspectReceipt(caseDir, file, { digest, readCaseFile, projectFiles, leanVersion }) {
  if (typeof file !== "string" || !checkFilePattern.test(file)) {
    throw new Error("Use a check-*/receipt.json path relative to the lemma case.");
  }
  const folder = dirname(file);
  const receipt = JSON.parse((await readCaseFile(caseDir, file)).toString());
  const lock = JSON.parse((await readCaseFile(caseDir, "statement.lock.json")).toString());
  const wantedVerdict = { prove: "proved", disprove: "disproved" }[receipt.mode];
  if (
    ![1, 2].includes(receipt.schemaVersion) ||
    !["prove", "disprove"].includes(receipt.mode) ||
    !["core", "mathlib"].includes(receipt.profile) ||
    lock.leanVersion !== leanVersion ||
    receipt.verdict !== wantedVerdict ||
    receipt.status !== "accepted" ||
    receipt.statementSha256 !== lock.statementSha256 ||
    receipt.leanVersion !== lock.leanVersion ||
    receipt.profile !== (lock.profile ?? "core") ||
    digest(await readCaseFile(caseDir, "Statement.lean")) !== lock.statementSha256
  ) {
    throw new Error("The case has no accepted receipt for this locked statement.");
  }
  const files =
    receipt.schemaVersion === 1
      ? Object.fromEntries(
          Object.entries(legacyFiles).map(([name, field]) => [name, receipt[field]]),
        )
      : receipt.files;
  if (
    !files ||
    Object.keys(files).length > 127 ||
    Object.keys(legacyFiles).some(
      (name) => files[name] !== receipt[legacyFiles[name]] || !shaPattern.test(files[name]),
    )
  ) {
    throw new Error("The receipt is missing required source digests.");
  }
  const snapshot = {};
  for (const [name, sha] of Object.entries(files)) {
    if (!projectFilePattern.test(name) || !shaPattern.test(sha))
      throw new Error("Invalid receipt file list.");
    const content = await readCaseFile(caseDir, join(folder, name));
    if (digest(content) !== sha) throw new Error(`Snapshot changed: ${name}`);
    snapshot[name] = content;
  }
  // Legacy receipts omitted these files from their digest map.
  if (receipt.schemaVersion === 1) {
    for (const name of ["Challenge.lean", "lean-toolchain", "lakefile.toml"]) {
      snapshot[name] = await readCaseFile(caseDir, join(folder, name));
    }
  }
  // The verifier generates the challenge and project configuration. A receipt
  // cannot choose a different theorem by changing its mode and verdict together.
  const modules = Object.fromEntries(
    Object.entries(snapshot).filter(([name]) => name.startsWith("ProofSupport/")),
  );
  const expected = projectFiles(
    snapshot["Statement.lean"],
    snapshot["Solution.lean"],
    receipt.mode,
    receipt.profile,
    modules,
  );
  for (const [name, content] of Object.entries(expected)) {
    if (!snapshot[name]?.equals(Buffer.from(content))) {
      throw new Error(`Verification project does not match the receipt: ${name}`);
    }
  }
  const log = await readCaseFile(caseDir, join(folder, "comparator.log"), 1024 * 1024);
  if (
    (receipt.schemaVersion === 2 && digest(log) !== receipt.logSha256) ||
    !kernelNames.every((kernel) => log.toString().includes(`${kernel} kernel accepts the solution`))
  ) {
    throw new Error("The verifier log does not match an accepted six-kernel run.");
  }
  return { receipt, snapshot, log };
}

function activeCheck(check) {
  return check?.status === "checking" && check.expiresAt > Date.now();
}

function summary(state) {
  return {
    ...state,
    phase: state.receipts.root ? "finished" : state.phase,
    reviews: Object.fromEntries(
      Object.entries(state.reviews).map(([id, { source, ...review }]) => [id, review]),
    ),
    lemmas: state.lemmas.map((lemma) => ({
      ...lemma,
      status:
        state.receipts[lemma.id]?.verdict ??
        (activeCheck(state.checks[lemma.id])
          ? "checking"
          : lemma.dependsOn.every((id) => state.receipts[id]?.verdict === "proved")
            ? "ready"
            : "waiting"),
    })),
  };
}

function claimSource(claim) {
  return claim.trimEnd() + "\n";
}

function checkPlannedClaim(lemma, statementSha256, digest) {
  if (lemma.claim && digest(claimSource(lemma.claim)) !== statementSha256) {
    throw new Error(
      `Statement for ${lemma.id} differs from the planned claim. Use a new case or lemma ID.`,
    );
  }
}

async function scaffold(root, state, { readCaseFile, digest }) {
  const parent = join(root, "lemmas");
  await mkdir(parent, { recursive: true });
  if ((await realpath(parent)) !== parent)
    throw new Error("Lemma cases must live inside the campaign.");
  const files = [];
  for (const lemma of state.lemmas) {
    const { id, claim } = lemma;
    if (id === "root" || !claim) continue;
    const directory = join(parent, id);
    await mkdir(directory, { recursive: true });
    if ((await realpath(directory)) !== directory)
      throw new Error("Lemma case cannot be a symbolic link.");
    for (const [name, content] of [
      ["Statement.lean", claimSource(claim)],
      ["candidate.lean", "import Statement\n\ntheorem proofLabResult : Claim := by\n  sorry\n"],
    ]) {
      const target = join(directory, name);
      try {
        await writeFile(target, content, { flag: "wx" });
        files.push(relative(root, target));
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (name === "Statement.lean") {
          checkPlannedClaim(lemma, digest(await readCaseFile(directory, name)), digest);
        }
      }
    }
  }
  return { created: files };
}

function eligibleLemma(state, id, mode) {
  const lemma = state.lemmas.find((item) => item.id === id);
  if (!lemma || state.phase !== "running" || (state.receipts.root && !state.receipts[id])) {
    throw new Error("Start or resume the campaign and select a known lemma.");
  }
  if (
    !["prove", "disprove"].includes(mode) ||
    (id !== "root" && mode === "disprove") ||
    (mode === "prove" &&
      !lemma.dependsOn.every((child) => state.receipts[child]?.verdict === "proved"))
  ) {
    throw new Error(
      "A proof requires verified dependencies. A root disproof can close the investigation directly.",
    );
  }
  return lemma;
}

function escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );
}

function dashboard(state, live = false) {
  const escape = escapeHtml;
  const rows = state.lemmas
    .map(
      ({ title, id, dependsOn, status }) =>
        `<tr><th scope="row">${escape(title)}</th><td>${escape(status)}</td><td>${escape(dependsOn.join(", ") || "—")}</td><td>${escape(state.attempts.filter((a) => a.id === id).length)}</td></tr>`,
    )
    .join("");
  const attempts = state.attempts
    .slice(-30)
    .reverse()
    .map(
      ({ id, outcome, note }) =>
        `<li><strong>${escape(id)} · ${escape(outcome)}</strong> ${escape(note)}</li>`,
    )
    .join("");
  const reviews = Object.values(state.reviews)
    .map(
      ({ id, kind, verdict, note }) =>
        `<li><strong>${escape(id)} · ${escape(kind)} · ${escape(verdict)}</strong> ${escape(note ?? "")}</li>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${live ? '<meta http-equiv="refresh" content="5">' : ""}
<title>Proof Lab campaign</title><style>
:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:950px;margin:2.5rem auto;padding:0 1.25rem}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.6rem;border-bottom:1px solid GrayText}
li{margin-block:.35rem}h2{font-size:1.15rem}</style>
<h1>Proof Lab</h1><p>Campaign ${escape(state.phase)}</p>
<h2>Lemma dependencies</h2><table><thead><tr><th>Lemma</th><th>Status</th><th>Depends on</th><th>Attempts</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Review history</h2><ul>${reviews}</ul><h2>Recent attempts</h2><ul>${attempts}</ul></html>\n`;
}

function serveDashboard(dir, port) {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("Provide a valid local port.");
  const server = createServer(async (request, response) => {
    if (
      !/^127\.0\.0\.1(?::\d+)?$/.test(request.headers.host ?? "") ||
      request.method !== "GET" ||
      request.url !== "/"
    ) {
      response.writeHead(404).end();
      return;
    }
    try {
      const { state } = await readLedger(dir);
      response
        .writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        })
        .end(dashboard(summary(state), true));
    } catch {
      response.writeHead(500).end("Campaign status is unavailable.");
    }
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.on("close", () => resolve({ status: "stopped" }));
    server.listen(port, "127.0.0.1", () => {
      process.stdout.write(`Proof Lab dashboard at http://127.0.0.1:${server.address().port}/\n`);
    });
  });
}

async function exportCase(root, file, destination, services) {
  const { receipt, snapshot, log } = await inspectReceipt(root, file, services);
  const { digest, json } = services;
  const copies = { ...snapshot, "comparator.log": log, "receipt.json": json(receipt) };
  const manifest = Object.fromEntries(
    Object.entries(copies).map(([name, value]) => [name, digest(value)]),
  );
  await mkdir(destination, { mode: 0o700 });
  for (const [name, value] of Object.entries(copies)) {
    const target = join(destination, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, { flag: "wx" });
  }
  await writeFile(
    join(destination, "SHA256SUMS"),
    Object.entries(manifest)
      .map(([name, sha]) => `${sha}  ${name}\n`)
      .join(""),
    { flag: "wx" },
  );
  const replay =
    receipt.profile === "mathlib"
      ? "Prepare or restore the pinned Mathlib dependency cache. Copy its .lake/packages directory to this case before running Comparator. Use a fresh copy for each replay."
      : "Use the Lean version recorded in lean-toolchain.";
  await writeFile(
    join(destination, "README.md"),
    `# Proof Lab verification package\n\nVerdict: ${receipt.verdict}\n\n${replay}\n\n\`\`\`sh\nsha256sum -c SHA256SUMS\nlake comparator --paranoid --config=comparator.json\n\`\`\`\n`,
    { flag: "wx" },
  );
  return { directory: destination, verdict: receipt.verdict, files: Object.keys(copies).length };
}

export async function runCampaign(args, services) {
  const [action, directory, operation, ...params] = args;
  const root = await realpath(directory);
  const { digest, json, readCaseFile } = services;
  if (action === "export" && params.length === 1) {
    return exportCase(root, operation, resolve(params[0]), services);
  }
  const dir = await ledger(root);
  if (operation === "serve" && params.length <= 1)
    return serveDashboard(dir, Number(params[0] ?? 0));
  if (operation === "status" && params.length === 0) return summary((await readLedger(dir)).state);
  if (operation === "scaffold" && params.length === 0)
    return scaffold(root, (await readLedger(dir)).state, services);
  if (operation === "dashboard" && params.length === 1) {
    const output = resolve(params[0]);
    await writeFile(output, dashboard(summary((await readLedger(dir)).state)), { flag: "wx" });
    return { dashboard: output };
  }
  if (operation === "render-paper" && params.length === 2) {
    const [id, file] = params;
    const { state } = await readLedger(dir);
    const draft = state.reviews[id];
    if (draft?.kind !== "paper" || draft.verdict !== "approved" || !draft.file.endsWith(".tex")) {
      throw new Error("Select an approved LaTeX paper revision.");
    }
    await inspectReceipt(root, state.receipts.root.receipt, services);
    const { renderPaper } = await import("./lean-tools.mjs");
    const pdf = await renderPaper(draft.source, services.verifierEnv());
    const path = resolve(file);
    await writeFile(path, pdf, { flag: "wx" });
    return { pdf: path, sha256: digest(pdf), draftSha256: draft.sha256 };
  }
  if (operation === "verify" && params.length >= 4 && params.length <= 6) {
    const [id, mode, candidateFile, sha, timeout, bundle] = params;
    eligibleLemma((await readLedger(dir)).state, id, mode);
    const seconds = timeout === undefined ? 120 : Number(timeout);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600) {
      throw new Error("Verification timeout must be between 1 and 600 seconds.");
    }
    const caseDir = id === "root" ? root : join(root, "lemmas", id);
    if ((await realpath(caseDir)) !== caseDir)
      throw new Error("Lemma case must live inside its campaign.");
    const jobId = randomUUID();
    await record(
      dir,
      (state) => {
        checkPlannedClaim(eligibleLemma(state, id, mode), sha, digest);
        if (activeCheck(state.checks[id]))
          throw new Error(`Verification is already running for ${id}.`);
        return {
          type: "check",
          data: {
            id,
            jobId,
            mode,
            status: "checking",
            expiresAt: Date.now() + (seconds + 180) * 1000,
          },
        };
      },
      json,
    );
    let checked;
    try {
      checked = await services.verifyCandidate(
        caseDir,
        mode,
        candidateFile,
        sha,
        seconds,
        services.runComparator,
        bundle,
      );
      if (checked.status !== "accepted") return checked;
      const receipt = relative(caseDir, resolve(checked.receiptPath));
      const { state } = await readLedger(dir);
      if (state.phase === "paused")
        return { ...checked, campaignPhase: "paused", needsPromotion: true };
      const recorded = await runCampaign(["campaign", directory, "accept", id, receipt], services);
      return { ...checked, campaignPhase: recorded.phase };
    } finally {
      await record(
        dir,
        (state) => {
          const job = state.checks[id];
          if (job?.jobId !== jobId) throw new Error(`Verification was superseded for ${id}.`);
          return {
            type: "check",
            data: {
              id,
              jobId,
              mode,
              status: checked?.status ?? "unavailable",
              receiptPath: checked?.receiptPath,
            },
          };
        },
        json,
      );
    }
  }
  return record(
    dir,
    async (state) => {
      const [first, second, ...rest] = params;
      switch (operation) {
        case "plan": {
          const plan = validatePlan(JSON.parse((await readCaseFile(root, first)).toString()));
          for (const id of Object.keys(state.receipts)) {
            if (
              json(plan.find((lemma) => lemma.id === id)) !==
              json(state.lemmas.find((lemma) => lemma.id === id))
            ) {
              throw new Error(`Plan changes a verified lemma: ${id}`);
            }
          }
          return { type: "plan", data: plan };
        }
        case "start":
        case "pause":
        case "resume": {
          const transitions = {
            start: ["draft", "running"],
            pause: ["running", "paused"],
            resume: ["paused", "running"],
          };
          const [from, to] = transitions[operation];
          if (state.phase !== from || state.lemmas.length === 0 || state.receipts.root) {
            throw new Error(`Cannot ${operation} a ${state.phase} campaign without active work.`);
          }
          return { type: "phase", data: to };
        }
        case "hint": {
          const note = params.join(" ").trim();
          if (!note || note.length > 4000) throw new Error("Provide a hint of 1–4000 characters.");
          return { type: "hint", data: { note } };
        }
        case "attempt": {
          const note = rest.join(" ").trim();
          if (
            !state.lemmas.some(({ id }) => id === first) ||
            !["failed", "stalled", "partial", "strategy-refuted", "candidate"].includes(second) ||
            !note ||
            note.length > 4000
          )
            throw new Error("Provide a lemma, search outcome and note of 1–4000 characters.");
          return { type: "attempt", data: { id: first, outcome: second, note } };
        }
        case "draft": {
          const [file] = rest;
          if (
            !idPattern.test(first ?? "") ||
            !["research", "paper"].includes(second) ||
            (second === "paper" && !state.receipts.root)
          )
            throw new Error(
              "Provide a draft ID, research or paper, and a source file. Paper drafts require a verified root.",
            );
          if (state.reviews[first]?.verdict === "drafting")
            throw new Error("Review the current revision before replacing it.");
          const active = Object.values(state.reviews).filter(
            ({ kind, verdict }) => kind === second && verdict === "drafting",
          );
          if (active.length >= 2)
            throw new Error("Review a current draft before starting another.");
          const source = (await readCaseFile(root, file)).toString();
          if (!source.trim()) throw new Error("Draft is empty.");
          return {
            type: "draft",
            data: {
              id: first,
              kind: second,
              file,
              source,
              sha256: digest(source),
              verdict: "drafting",
            },
          };
        }
        case "review": {
          const draft = state.reviews[first];
          const [sha, ...notes] = rest;
          const note = notes.join(" ").trim();
          if (
            !draft ||
            draft.verdict !== "drafting" ||
            draft.sha256 !== sha ||
            !["approved", "revise", "refuted"].includes(second) ||
            !note ||
            note.length > 4000
          ) {
            throw new Error("Provide the current draft ID, review outcome, SHA-256 and rationale.");
          }
          return { type: "review", data: { ...draft, verdict: second, note } };
        }
        case "accept": {
          if (!idPattern.test(first ?? "") || !state.lemmas.some(({ id }) => id === first))
            throw new Error("Select a known lemma.");
          const parent = first === "root" ? root : join(root, "lemmas", first);
          if ((await realpath(parent)) !== parent)
            throw new Error("Lemma case must live inside its campaign.");
          const { receipt } = await inspectReceipt(parent, second, services);
          const lemma = eligibleLemma(state, first, receipt.mode);
          checkPlannedClaim(lemma, receipt.statementSha256, digest);
          const previous = state.receipts[first];
          if (
            previous &&
            (previous.verdict !== receipt.verdict ||
              previous.statementSha256 !== receipt.statementSha256)
          )
            throw new Error("A conflicting verdict or statement needs a separate investigation.");
          return {
            type: "accept",
            data: {
              id: first,
              verdict: receipt.verdict,
              statementSha256: receipt.statementSha256,
              receipt: relative(root, join(parent, second)),
            },
          };
        }
        default:
          throw new Error(
            "Campaign commands: plan, scaffold, start, pause, resume, hint, attempt, draft, review, verify, accept, status, dashboard, serve, render-paper.",
          );
      }
    },
    json,
  ).then(summary);
}
