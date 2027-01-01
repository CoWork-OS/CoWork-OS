/** node scripts/qa/local-model-tool-use.mjs --model=<id> [--runs=3] [--case=<text>] [--download] [--root=out/local-models]
 *
 * Whether a model of src/electron/local-models/reviewed-models.ts uses CoWork's tools well enough
 * to be offered. It downloads the engine and the model like the app does, runs them with the
 * app's own code, and gives the model small jobs in a workspace that lives in memory.
 *
 * A full run writes src/electron/local-models/tool-use-results.json, and only a model with a pass
 * there appears in the app. Run it again after changing the engine, a model's file or its options.
 * Downloads are gigabytes and stay in --root; --download only gets them, and goes on where it
 * stopped. Run one test at a time: it keeps the GPU busy. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CASES, runCase, summarize, SYSTEM } from "./local-model-tool-cases.mjs";
import { qaTempFolder } from "./qa-temp.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const RESULTS = path.join(repo, "src/electron/local-models/tool-use-results.json");

const { values: options } = parseArgs({
  options: {
    model: { type: "string" },
    runs: { type: "string", default: "3" },
    case: { type: "string", default: "" },
    download: { type: "boolean", default: false },
    root: { type: "string", default: path.join(repo, "out/local-models") },
  },
});

/** The app's modules, bundled so that plain Node can run them. Electron itself is not needed. */
async function loadApp() {
  const folder = fs.mkdtempSync(path.join(qaTempFolder(), "local-model-test-"));
  const outfile = path.join(folder, "app.cjs");
  const from = (name, file) => `export { ${name} } from "./src/electron/local-models/${file}";`;
  await build({
    stdin: {
      contents: [
        from("LocalModels", "service"),
        from("LocalModelEngine", "engine"),
        from("startServer", "server-process"),
        from("LocalModelProvider", "provider"),
        from("downloadPinnedFile", "download"),
        from("installEngine", "engine-install"),
        from("detectHardware", "hardware"),
        from("CONTEXT_STEPS, contextThatFits", "fit"),
        from("engineBuildFor", "catalogue"),
        from("ENGINE_VERSION, REVIEWED_MODELS", "reviewed-models"),
      ].join("\n"),
      resolveDir: repo,
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile,
    logLevel: "error",
    packages: "external",
    plugins: [
      {
        name: "no-electron",
        setup(plugin) {
          plugin.onResolve({ filter: /^electron$/ }, () => ({
            path: "electron",
            namespace: "none",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "none" }, () => ({
            contents: "module.exports = {}",
          }));
        },
      },
    ],
  });
  // Packages are found from the repository, not from the temporary folder.
  const inRepo = path.join(repo, "out", "local-model-test-app.cjs");
  fs.mkdirSync(path.dirname(inRepo), { recursive: true });
  fs.renameSync(outfile, inRepo);
  fs.rmdirSync(folder);
  const { default: modules } = await import(pathToFileURL(inRepo).href);
  return { ...modules, source: fs.readFileSync(inRepo, "utf8") };
}

/** What the server says it took from the memory besides the weights, in bytes. */
function memoryBesidesWeights(log) {
  const sizes = log.matchAll(/(\S+) buffer size = +([\d.]+) MiB/g);
  const besides = [...sizes].filter(([, kind]) => kind !== "model");
  if (besides.length === 0) throw new Error("The engine did not say how much memory it uses.");
  return Math.round(besides.reduce((sum, [, , size]) => sum + Number(size), 0) * 1024 ** 2);
}

const app = await loadApp();
const model = app.REVIEWED_MODELS.find(({ id }) => id === options.model);
if (!model) {
  console.error(`Choose a model: ${app.REVIEWED_MODELS.map(({ id }) => id).join(", ")}`);
  process.exit(1);
}
const tools = JSON.parse(fs.readFileSync(new URL("local-model-tools.json", import.meta.url)));
const hardware = await app.detectHardware();
const computer = `${hardware.chip}, ${Math.round(hardware.memoryBytes / 1024 ** 3)} GB`;

if (options.download) {
  const signal = new AbortController().signal;
  const root = path.resolve(options.root);
  const program = await app.installEngine(root, app.engineBuildFor(hardware), { signal });
  console.log(`Engine: ${program}`);
  const file = path.join(root, "models", `${model.id}.gguf`);
  if (!fs.existsSync(file)) {
    let shown = 0;
    await app.downloadPinnedFile(model, file, {
      signal,
      onProgress: (bytes) => {
        if (Date.now() - shown < 10_000) return;
        shown = Date.now();
        console.log(`${((bytes / model.sizeBytes) * 100).toFixed(1)}%`);
      },
      onChecking: () => console.log("Checking"),
    });
  }
  console.log(`Model: ${file}`);
  process.exit(0);
}

let log = "";
let selected = null;
/** The app's own service; `more` changes the computer it believes it runs on. */
const serve = (more = {}, engineArgs = []) =>
  new app.LocalModels({
    root: () => path.resolve(options.root),
    models: [{ ...model, engineArgs: [...(model.engineArgs ?? []), ...engineArgs], test: {} }],
    engineBuild: app.engineBuildFor,
    detectHardware: async () => ({ ...hardware, ...more }),
    selection: { get: () => selected, add: ({ id }) => (selected = id), remove: () => {} },
    engine: (program, onChange) =>
      new app.LocalModelEngine({
        program,
        onChange,
        start: (...start) => {
          const child = app.startServer(...start);
          log = "";
          const keep = (chunk) => (log += chunk);
          child.stdout.on("data", keep);
          child.stderr.on("data", keep);
          return child;
        },
      }),
  });

async function setUp(service) {
  let shown = 0;
  await service.setUp(model.id);
  for (;;) {
    const view = (await service.state()).models[0];
    if (view.error) throw new Error(view.error);
    if (view.step === "ready") return;
    if (view.step === "downloading" && Date.now() - shown > 10_000) {
      shown = Date.now();
      console.log(`Downloading: ${((view.downloadedBytes / view.sizeBytes) * 100).toFixed(0)}%`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

let service = serve();
let isStopped = false;
process.once("SIGINT", () => {
  isStopped = true;
  void service.close().finally(() => process.exit(130));
});
try {
  console.log(`${model.name} on ${computer}, engine ${app.ENGINE_VERSION}`);
  await setUp(service);
  await service.close();

  // How much memory each length of context takes, for the numbers in reviewed-models.ts.
  const memory = {};
  for (const tokens of app.CONTEXT_STEPS.filter((step) => step <= model.maxContextTokens)) {
    if (options.case) break;
    // As much as this context needs and no more, so that no longer one is taken.
    const modelMemoryBytes =
      model.sizeBytes + model.overheadBytes + model.bytesPerContextToken * tokens + 1;
    if (modelMemoryBytes > hardware.modelMemoryBytes) continue;
    // The sizes are in its longer log.
    service = serve({ modelMemoryBytes }, ["--log-verbosity", "4"]);
    (await service.use(model.id)).release();
    memory[tokens] = memoryBesidesWeights(log);
    console.log(
      `${tokens} tokens of context: ${(memory[tokens] / 1e9).toFixed(2)} GB besides the weights`,
    );
    await service.close();
  }
  // The shortest context, which every computer that runs the model has.
  service = serve({
    modelMemoryBytes:
      model.sizeBytes +
      model.overheadBytes +
      model.bytesPerContextToken * app.CONTEXT_STEPS.at(-1) +
      1,
  });

  const provider = new app.LocalModelProvider({
    model: model.id,
    use: (id, signal) => service.use(id, signal),
  });
  const quiet = console.log;
  const ask = async (messages) => {
    // The provider logs every request.
    console.log = () => {};
    try {
      const { content } = await provider.createMessage({
        model: model.id,
        maxTokens: 8_192,
        system: SYSTEM,
        messages,
        tools,
        signal: AbortSignal.timeout(5 * 60_000),
      });
      return content;
    } finally {
      console.log = quiet;
    }
  };

  // Each case is saved when it ends, so a stopped test goes on where it was. Results from other
  // cases, another model file or other code of the app don't count.
  const transcript = path.resolve(options.root, `${model.id}-${app.ENGINE_VERSION}.json`);
  const cases = ["local-model-tool-cases.mjs", "local-model-shell.mjs"].map((file) =>
    fs.readFileSync(new URL(file, import.meta.url), "utf8"),
  );
  const setup = createHash("sha256")
    .update(JSON.stringify([cases, tools, model.sha256, model.engineArgs]))
    .update(app.source)
    .digest("hex");
  const saved = fs.existsSync(transcript) ? JSON.parse(fs.readFileSync(transcript, "utf8")) : {};
  const done = saved.setup === setup ? saved.done : [];
  const chosen = CASES.filter(({ name }) => name.includes(options.case));
  const outcomes = [];
  for (let run = 1; run <= Number(options.runs) && !isStopped; run += 1) {
    for (const testCase of chosen) {
      const { name } = testCase;
      let outcome = done.find((entry) => entry.run === run && entry.name === name);
      if (!outcome) {
        const began = Date.now();
        const result = await runCase(testCase, tools, ask).catch((error) => ({
          problem: error.message,
          messages: [],
        }));
        // Ctrl+C ends the request too, which says nothing about the model.
        if (isStopped) break;
        outcome = { run, name, seconds: (Date.now() - began) / 1_000, ...result };
        done.push(outcome);
        fs.writeFileSync(`${transcript}.new`, JSON.stringify({ setup, done }, null, 2));
        fs.renameSync(`${transcript}.new`, transcript);
      }
      outcomes.push(outcome);
      const mark = outcome.problem ? `FAILED: ${outcome.problem}` : "passed";
      console.log(`${run}/${options.runs} ${name}: ${mark} (${outcome.seconds.toFixed(1)} s)`);
    }
  }
  const minutes = outcomes.reduce((sum, { seconds }) => sum + seconds, 0) / 60;
  const summary = summarize(outcomes);
  console.log(
    `${summary.passed} of ${summary.total} in ${minutes.toFixed(1)} minutes: ${summary.isPass ? "PASS" : "NO PASS"}. Transcripts: ${transcript}`,
  );

  if (!options.case && !isStopped) {
    const results = JSON.parse(fs.readFileSync(RESULTS, "utf8"));
    results[model.id] = {
      engine: app.ENGINE_VERSION,
      sha256: model.sha256,
      date: new Date().toLocaleDateString("sv"),
      computer,
      ...summary,
      memoryBesidesWeights: memory,
    };
    fs.writeFileSync(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
  }
  process.exitCode = summary.isPass ? 0 : 1;
} finally {
  await service.close();
}
