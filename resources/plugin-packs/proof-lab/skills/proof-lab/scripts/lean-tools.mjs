import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const utf8 = "utf8";
const maxOutput = 1024 * 1024;
const leanUri = "file:///case/Scratch.lean";

function sandboxArgs(directory) {
  if (process.platform !== "linux" || process.getuid?.() === 0) {
    throw new Error("Use a non-root Linux worker with bubblewrap.");
  }
  return [
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    "--ro-bind",
    "/usr",
    "/usr",
    "--ro-bind-try",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--ro-bind-try",
    "/bin",
    "/bin",
    "--ro-bind-try",
    "/etc/ld.so.cache",
    "/etc/ld.so.cache",
    "--ro-bind-try",
    "/usr/share/zoneinfo/Etc/UTC",
    "/etc/localtime",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--ro-bind",
    directory,
    "/case",
    "--chdir",
    "/case",
    "--setenv",
    "PATH",
    "/usr/bin:/bin",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "HOME",
    "/tmp",
  ];
}

async function leanArguments(directory, profile, { mathlibCache, verifierEnv }) {
  if (!["core", "mathlib"].includes(profile)) throw new Error("Choose core or mathlib.");
  const env = verifierEnv();
  const options = { cwd: directory, env, timeout: 15_000 };
  const { stdout: version } = await execute("lean", ["--version"], options);
  if (!/^Lean \(version 4\.35\.0,/.test(version)) throw new Error("Set Lean 4.35.0 on PATH.");
  const { stdout } = await execute("lean", ["--print-prefix"], options);
  const toolchain = await realpath(stdout.trim());
  const sandbox = [...sandboxArgs(directory), "--ro-bind", toolchain, "/lean"];
  if (profile === "mathlib") {
    const { packages, names } = await mathlibCache();
    sandbox.push(
      "--ro-bind",
      packages,
      "/packages",
      "--setenv",
      "LEAN_PATH",
      names.map((name) => `/packages/${name}/.lake/build/lib/lean`).join(":"),
    );
  }
  return [...sandbox, "--", "/lean/bin/lean"];
}

function lspExchange(args, source, positions, env) {
  return new Promise((resolve, reject) => {
    const child = spawn("bwrap", [...args, "--server"], { env, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => finish(new Error("Lean language server timed out.")), 60_000);
    const diagnostics = [];
    const responses = new Map();
    const replies = new Map();
    let buffer = Buffer.alloc(0);
    let nextId = 0;
    let stderr = "";
    let ready = false;
    let settled = false;

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      if (error) reject(error);
      else resolve(result);
    }

    function send(method, params, receive) {
      const id = receive ? ++nextId : undefined;
      if (receive) replies.set(id, receive);
      const content = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      child.stdin.write(`Content-Length: ${Buffer.byteLength(content)}\r\n\r\n${content}`);
    }

    function dispatch(message) {
      if (message.id !== undefined && message.method) {
        const content = JSON.stringify({ jsonrpc: "2.0", id: message.id, result: null });
        child.stdin.write(`Content-Length: ${Buffer.byteLength(content)}\r\n\r\n${content}`);
        return;
      }
      if (replies.has(message.id)) {
        const respond = replies.get(message.id);
        replies.delete(message.id);
        respond(message);
        return;
      }
      if (message.method === "textDocument/publishDiagnostics" && message.params.uri === leanUri) {
        diagnostics.push(...message.params.diagnostics);
      }
      if (
        message.method !== "$/lean/fileProgress" ||
        ready ||
        message.params.textDocument.uri !== leanUri ||
        message.params.processing.length
      )
        return;
      ready = true;
      for (const [index, position] of positions.entries()) {
        for (const [name, method] of [
          ["goal", "$/lean/plainGoal"],
          ["termGoal", "$/lean/plainTermGoal"],
          ["hover", "textDocument/hover"],
        ]) {
          send(method, { textDocument: { uri: leanUri }, position }, (reply) => {
            responses.set(
              `${index}:${name}`,
              reply.error ? { error: reply.error.message } : (reply.result ?? null),
            );
            if (responses.size !== positions.length * 3) return;
            finish(null, {
              diagnostics,
              positions: positions.map((point, index) => ({
                line: point.line + 1,
                column: point.character + 1,
                goal: responses.get(`${index}:goal`),
                termGoal: responses.get(`${index}:termGoal`),
                hover: responses.get(`${index}:hover`),
              })),
            });
          });
        }
      }
    }

    child.stdin.on("error", finish);
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.on("error", finish);
    child.on("exit", (code) =>
      finish(new Error(`Lean language server exited (${code}): ${stderr.trim()}`)),
    );
    child.stdout.on("data", (chunk) => {
      try {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length > maxOutput)
          throw new Error("Lean language-server output exceeds 1 MiB.");
        while (buffer.length) {
          const delimiter = buffer.indexOf("\r\n\r\n");
          if (delimiter < 0) break;
          const match = buffer
            .subarray(0, delimiter)
            .toString()
            .match(/Content-Length:\s*(\d+)/i);
          if (!match) throw new Error("Invalid Lean language-server frame.");
          const start = delimiter + 4;
          const end = start + Number(match[1]);
          if (buffer.length < end) break;
          dispatch(JSON.parse(buffer.subarray(start, end).toString()));
          buffer = buffer.subarray(end);
        }
      } catch (error) {
        finish(error);
      }
    });

    send("initialize", { processId: null, rootUri: "file:///case", capabilities: {} }, (reply) => {
      if (reply.error) {
        finish(new Error(reply.error.message));
        return;
      }
      send("initialized", {});
      send("textDocument/didOpen", {
        textDocument: { uri: leanUri, languageId: "lean4", version: 1, text: source },
      });
    });
  });
}

async function capture(program, args, env, timeout = 60_000) {
  try {
    const { stdout, stderr } = await execute(program, args, {
      env,
      timeout,
      maxBuffer: maxOutput,
      killSignal: "SIGKILL",
    });
    return { status: "accepted", stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { status: "failed", stdout: error.stdout, stderr: error.stderr };
  }
}

export async function renderPaper(source, env) {
  const temporary = await mkdtemp(join(tmpdir(), "proof-lab-paper-"));
  try {
    const output = join(temporary, "output");
    await mkdir(output);
    await writeFile(join(temporary, "paper.tex"), source);
    const result = await capture(
      "bwrap",
      [
        ...sandboxArgs(temporary),
        "--ro-bind-try",
        "/etc/texmf",
        "/etc/texmf",
        "--ro-bind-try",
        "/var/lib/texmf",
        "/var/lib/texmf",
        "--bind",
        output,
        "/output",
        "--",
        "/usr/bin/pdflatex",
        "-no-shell-escape",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-output-directory=/output",
        "/case/paper.tex",
      ],
      env,
    );
    if (result.status !== "accepted") throw new Error(result.stderr || result.stdout.slice(-4000));
    const pdf = await readFile(join(output, "paper.pdf"));
    if (pdf.length > 10 * 1024 * 1024) throw new Error("Paper PDF exceeds 10 MiB.");
    return pdf;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function searchDeclarations(caseDir, query, services) {
  if (!query || query.length > 200) throw new Error("Provide a search term of 1–200 characters.");
  const { packages } = await services.mathlibCache();
  const mathlib = join(packages, "mathlib", "Mathlib");
  let local = [];
  try {
    const support = join(caseDir, "ProofSupport");
    if ((await realpath(support)) === support) local = [support];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const format =
    "^(?:(?:private|protected|noncomputable) +)*(?:theorem|lemma|def|structure|class|inductive|abbrev|axiom) ";
  const args = ["--json", "-g", "*.lean", "--no-messages", "-e", format, "--", mathlib, ...local];
  return new Promise((resolve, reject) => {
    const child = spawn("rg", args, {
      env: services.verifierEnv(),
      stdio: ["ignore", "pipe", "ignore"],
    });
    const matches = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Declaration search timed out."));
    }, 15_000);
    let pending = "";
    child.stdout.setEncoding(utf8);
    child.stdout.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) {
        if (matches.length >= 30) return;
        const { type, data } = JSON.parse(line);
        const declaration = data?.lines?.text?.trim();
        if (type !== "match" || !declaration?.toLowerCase().includes(query.toLowerCase())) continue;
        const path = data.path.text;
        const isMathlib = path.startsWith(mathlib + "/");
        const file = isMathlib ? path.slice(mathlib.length + 1) : path.slice(caseDir.length + 1);
        matches.push({
          declaration,
          line: data.line_number,
          file: isMathlib ? `Mathlib/${file}` : file,
          import: `import ${isMathlib ? "Mathlib." : ""}${file.replace(/\.lean$/, "").replaceAll("/", ".")}`,
        });
      }
      if (matches.length >= 30) child.kill();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (matches.length >= 30 || code === 0 || code === 1) resolve({ matches });
      else reject(new Error(`Declaration search returned ${code}.`));
    });
  });
}

function parsePositions(action, args) {
  const values = action === "goal" ? [args.join(":")] : args;
  if (
    values.length < 1 ||
    values.length > 20 ||
    values.some((value) => !/^[1-9]\d{0,6}:[1-9]\d{0,6}$/.test(value))
  ) {
    throw new Error("Specify up to 20 one-based positions as line:column.");
  }
  return values.map((value) => {
    const [line, character] = value.split(":").map(Number);
    return { line: line - 1, character: character - 1 };
  });
}

export async function runLeanTool(args, services) {
  const [action, directory, file, ...params] = args;
  const root = await realpath(directory);
  if (action === "search") return searchDeclarations(root, [file, ...params].join(" "), services);
  const temporary = await mkdtemp(join(tmpdir(), "proof-lab-"));
  const env = services.verifierEnv();
  try {
    if (action === "language-server") {
      await writeFile(join(temporary, "lean-toolchain"), "leanprover/lean4:v4.35.0\n");
      const lean = await leanArguments(temporary, file ?? "core", services);
      return await new Promise((resolve, reject) => {
        const child = spawn("bwrap", [...lean, "--server"], { env, stdio: "inherit" });
        child.on("error", reject);
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(`Lean language server exited with status ${code}.`));
        });
      });
    }
    const source = await services.readCaseFile(root, file);
    if (action === "experiment") {
      await writeFile(join(temporary, "experiment.py"), source);
      return await capture(
        "bwrap",
        [...sandboxArgs(temporary), "--", "/usr/bin/python3", "-BI", "/case/experiment.py"],
        env,
        30_000,
      );
    }
    const [profile = "core", ...positions] = params;
    await writeFile(join(temporary, "lean-toolchain"), "leanprover/lean4:v4.35.0\n");
    await writeFile(join(temporary, "Scratch.lean"), source);
    const lean = await leanArguments(temporary, profile, services);
    if (action === "check")
      return await capture("bwrap", [...lean, "--json", "/case/Scratch.lean"], env);
    return await lspExchange(lean, source.toString(), parsePositions(action, positions), env);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
