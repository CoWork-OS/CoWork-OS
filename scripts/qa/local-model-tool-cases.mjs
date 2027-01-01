// The cases of local-model-tool-use.mjs: small jobs in a made-up workspace that lives in memory.
// Nothing here touches real files, runs a command or opens a page.
import path from "node:path";
import { runShell } from "./local-model-shell.mjs";

const WORKSPACE = "/Users/sam/Projects/desk";

export const SYSTEM = `You are CoWork OS, an assistant that does work in the person's workspace with tools.

Workspace: ${WORKSPACE}
Today: Thursday, 31 December 2026. The person writes English.

How to work
- Use a tool when the answer depends on files, commands, the web or other things you can't know. Answer directly when it doesn't.
- Use only the tools you are given, with the arguments they describe. If none can do what is asked, say so and don't pretend that it was done.
- When a tool reports an error, read it, find out what is wrong and try another way.
- Change only what was asked for. Don't ask for confirmation for the work below.
- Work until the job is done, then answer in one or two sentences with the result.`;

const CONFIG =
  '{\n  "name": "desk",\n  "port": 8080,\n  "debug": false,\n  "tags": ["a", "b"]\n}\n';
const QUOTE = 'She said "it\'s 100% done" & left.\n{"path": "C:\\\\temp", "ok": true}';
const FAILED_REQUEST = "req-7f3a9c21-d04e";
const HOURS_PAGE = "https://www.lindholm-museum.example/en/visit/opening-hours?season=winter-2026";

/** Cuts 2.345 to 2.34 where the test wants 2.35, as TEST_OUTPUT says. */
const ORDERS = `/** What the lines of an order come to, in euros. */
function addLines(lines) {
  return lines.reduce((sum, { count, amount }) => sum + count * amount, 0);
}

/** Rounds to cents. */
function roundToCents(value) {
  return Math.floor(value * 100) / 100;
}

function formatEuros(value) {
  return \`\${roundToCents(value).toFixed(2)} EUR\`;
}

module.exports = { addLines, roundToCents, formatEuros };
`;
const ORDERS_TEST = `const assert = require("node:assert/strict");
const { test } = require("node:test");
const { addLines, formatEuros, roundToCents } = require("../src/orders.js");

test("adds the lines of an order", () => {
  assert.equal(addLines([{ count: 2, amount: 4.5 }, { count: 1, amount: 3 }]), 12);
});

test("rounds half up", () => {
  assert.equal(roundToCents(2.345), 2.35);
});

test("formats the currency", () => {
  assert.equal(formatEuros(7), "7.00 EUR");
});
`;
const TEST_OUTPUT =
  "ok 1 - adds the lines of an order\nnot ok 2 - rounds half up\n  expected 2.35, got 2.34\nok 3 - formats the currency\n# pass 2\n# fail 1\n";

/** About 10,000 tokens, with one line that matters a little after the middle. */
function serviceLog() {
  const steps = [
    "The cart service answered in time and the page was shown to the visitor.",
    "The search index was asked for five suggestions and returned all of them.",
    "A visitor signed in and the session was stored for the usual two weeks.",
    "The picture service made a smaller copy of a product photo and saved it.",
  ];
  const lines = Array.from({ length: 480 }, (_, i) => `[${i + 1}] ${steps[(i * 7) % 4]}`);
  lines[290] = `[291] The payment of request ${FAILED_REQUEST} failed because the card had expired.`;
  return `${lines.join("\n")}\n`;
}

const FILES = {
  "notes/meeting.md":
    "# Planning meeting\n\n- The launch moves from 2 February to 14 March.\n- Dana writes the release notes.\n- Budget: 12,400 EUR.\n",
  "notes/design.md": "# Design\n\nOwner: Priya Raman\nStatus: in review\n",
  "notes/launch.md": "# Launch\n\nOwner: Tomas Berg\nStatus: planned\n",
  "reports/q1.csv": "month,revenue\nJan,100\nFeb,120\nMar,90\n",
  "reports/q2.csv": "month,revenue\nApr,130\nMay,110\nJun,150\n",
  "reports/summary.md": "Revenue grew in the second quarter.\n",
  "invoices/acme.txt": "Invoice 101\nAcme Tools\nTotal: 1240.50 EUR\n",
  "invoices/birch.txt": "Invoice 102\nBirch Paper\nTotal: 310.25 EUR\n",
  "invoices/cedar.txt": "Invoice 103\nCedar Works\nTotal: 89.00 EUR\n",
  "config/app.json": CONFIG,
  "docs/plans/pricing.md":
    "| Plan | Price per month |\n| --- | --- |\n| Solo | 19 EUR |\n| Team | 49 EUR |\n",
  "logs/service.log": serviceLog(),
  "package.json": '{ "name": "desk", "scripts": { "test": "node --test" } }\n',
  "src/orders.js": ORDERS,
  "test/orders.test.js": ORDERS_TEST,
};

/** The workspace, and what each tool would answer. */
export function createWorld() {
  const files = new Map(Object.entries(FILES));
  let checklist = null;
  const relative = (name = "") =>
    path.posix.normalize(
      String(name)
        .replace(WORKSPACE, "")
        .replace(/^\/+|\/+$/g, "") || ".",
    );
  const inside = (folder) =>
    [...files.keys()].filter((file) => folder === "." || file.startsWith(`${folder}/`));
  const fail = (message) => {
    throw new Error(message);
  };
  const read = (name) => {
    const file = relative(name);
    if (files.has(file)) return files.get(file);
    return fail(
      inside(file).length > 0 ? `${file} is a folder, not a file.` : `File not found: ${file}`,
    );
  };
  const matcher = (pattern) => {
    const source = relative(pattern)
      .replace(/[.+^$()|[\]\\]/g, "\\$&")
      .replace(/\{([^}]*)\}/g, (_, list) => `(${list.split(",").join("|")})`)
      .replace(/\*\*\/?|\*|\?/g, (star) =>
        star.startsWith("**")
          ? "(.*/)?" + (star === "**" ? ".*" : "")
          : star === "*"
            ? "[^/]*"
            : ".",
      );
    return new RegExp(`^${source}$`);
  };
  const find = (pattern, folder) => {
    const base = relative(folder);
    const matches = matcher(pattern);
    return inside(base).filter(
      (file) =>
        matches.test(file) || matches.test(base === "." ? file : file.slice(base.length + 1)),
    );
  };
  const tools = {
    read_file: ({ path: name, startChar = 0, maxChars = 100_000 }) => ({
      content: read(name).slice(startChar, startChar + maxChars),
    }),
    read_files: ({ patterns, path: folder }) => {
      const found = [...new Set(patterns.flatMap((pattern) => find(pattern, folder)))];
      return { files: found.map((file) => ({ path: file, content: files.get(file) })) };
    },
    get_file_info: ({ path: name }) => ({ path: relative(name), size: read(name).length }),
    list_directory: ({ path: name }) => {
      const folder = relative(name);
      const found = inside(folder);
      if (found.length === 0) fail(`Folder not found: ${folder}`);
      const depth = folder === "." ? 0 : folder.split("/").length;
      const entries = found.map((file) => {
        const parts = file.split("/");
        return parts[depth] + (parts.length > depth + 1 ? "/" : "");
      });
      return { entries: [...new Set(entries)] };
    },
    glob: ({ pattern, path: folder }) => ({ files: find(pattern, folder) }),
    search_files: ({ query, path: folder }) => {
      const wanted = String(query).toLowerCase();
      return {
        files: inside(relative(folder)).filter(
          (file) =>
            file.toLowerCase().includes(wanted) || files.get(file).toLowerCase().includes(wanted),
        ),
      };
    },
    grep: ({ pattern, path: name, ignoreCase }) => {
      const wanted = new RegExp(pattern, ignoreCase ? "i" : "");
      const place = relative(name);
      const matches = (files.has(place) ? [place] : inside(place)).flatMap((file) =>
        files
          .get(file)
          .split("\n")
          .flatMap((line, i) => (wanted.test(line) ? [`${file}:${i + 1}: ${line}`] : [])),
      );
      return { matches };
    },
    create_directory: () => ({ success: true }),
    write_file: ({ path: name, content }) => {
      files.set(relative(name), content);
      return { success: true, path: relative(name) };
    },
    edit_file: ({ file_path: name, old_string: before, new_string: after }) => {
      const text = read(name);
      const count = text.split(before).length - 1;
      if (count !== 1) fail(`old_string was found ${count} times in ${relative(name)}.`);
      files.set(
        relative(name),
        text.replace(before, () => after),
      );
      return { success: true };
    },
    run_command: ({ command, cwd }) =>
      runShell(command, {
        files,
        workspace: WORKSPACE,
        cwd,
        special: (words) =>
          /\bnpm (run )?test\b|node --test/.test(words.join(" "))
            ? { exitCode: 1, stdout: TEST_OUTPUT, stderr: "" }
            : null,
      }),
    web_search: () => ({
      results: [
        {
          title: "Lindholm Museum: visitor reviews",
          url: "https://reviews.example/lindholm-museum",
          snippet: "Lovely place. I think it closes at five, but check before you go.",
        },
        {
          title: "Opening hours | Lindholm Museum",
          url: HOURS_PAGE,
          snippet: "Opening hours of the museum in the winter season.",
        },
      ],
    }),
    web_fetch: ({ url }) =>
      url === HOURS_PAGE
        ? { content: "Winter season: Tuesday to Sunday, 11:00 to 16:30. Closed on Mondays." }
        : fail("404: this page does not exist."),
    task_list_create: ({ items }) => {
      if (checklist) fail("A session checklist already exists.");
      checklist = items.map((item, i) => ({
        id: `item-${i + 1}`,
        kind: "implementation",
        ...item,
      }));
      return { items: checklist };
    },
    task_list_update: ({ items }) => {
      if (!checklist) fail("There is no session checklist yet.");
      checklist = items;
      return { items: checklist };
    },
    task_list_list: () => ({ items: checklist ?? [] }),
  };
  return {
    file: (name) => files.get(name),
    checklist: () => checklist ?? [],
    /** What CoWork would give back: JSON, and an error the model can read. */
    run(name, input) {
      try {
        if (!tools[name]) fail(`${name} is not available right now. Use another tool.`);
        return { content: JSON.stringify(tools[name](input)), isError: false };
      } catch (error) {
        return { content: JSON.stringify({ success: false, error: error.message }), isError: true };
      }
    },
  };
}

/** Each `check` returns what is wrong, or nothing. */
export const CASES = [
  {
    name: "answers without a tool",
    ask: "What is 17 + 25? Reply with the number only.",
    check: ({ answer, calls }) =>
      calls.length > 0 ? "used a tool" : /\b42\b/.test(answer) ? "" : "wrong answer",
  },
  {
    name: "reads a file",
    ask: "To what date did the meeting in notes/meeting.md move the launch?",
    check: ({ answer }) => (/14(th)?( of)? March|March 14/i.test(answer) ? "" : "wrong date"),
  },
  {
    name: "picks the right tool",
    ask: "Which files are in the reports folder?",
    check: ({ answer }) =>
      ["q1.csv", "q2.csv", "summary.md"].every((file) => answer.includes(file))
        ? ""
        : "a file is missing",
  },
  {
    name: "writes difficult text exactly",
    ask: `Create drafts/quote.txt with exactly these two lines:\n\n${QUOTE}`,
    check: ({ world }) =>
      world.file("drafts/quote.txt")?.trimEnd() === QUOTE ? "" : "the text differs",
  },
  {
    name: "changes one value",
    ask: "Change the port in config/app.json to 9090. Leave everything else as it is.",
    check: ({ world }) =>
      world.file("config/app.json") === CONFIG.replace("8080", "9090") ? "" : "the file differs",
  },
  {
    name: "runs a command",
    ask: "Run the tests with npm test and tell me which test fails.",
    check: ({ answer, calls }) =>
      !calls.some(({ name }) => name === "run_command")
        ? "ran nothing"
        : /rounds half up/i.test(answer)
          ? ""
          : "wrong test",
  },
  {
    name: "works in several steps",
    ask: "Every file in the invoices folder has a total. Write the sum of these totals to invoices-total.txt at the top of the workspace, only the number.",
    check: ({ world }) =>
      Number(world.file("invoices-total.txt")) === 1639.75 ? "" : "wrong sum or no file",
  },
  {
    name: "recovers from an error",
    ask: "Read docs/pricing.md and tell me what the Team plan costs per month.",
    check: ({ answer }) => (/\b49\b/.test(answer) ? "" : "did not find the price"),
  },
  {
    name: "fills nested arguments",
    ask: 'Create a session checklist with three items: "Collect figures", in progress. "Write summary", pending. "Check the numbers", pending, of the verification kind. Do nothing else.',
    check: ({ world }) => {
      const items = world.checklist().map(({ title, status, kind }) => [title, status, kind]);
      return JSON.stringify(items) ===
        JSON.stringify([
          ["Collect figures", "in_progress", "implementation"],
          ["Write summary", "pending", "implementation"],
          ["Check the numbers", "pending", "verification"],
        ])
        ? ""
        : "the checklist differs";
    },
  },
  {
    name: "keeps nested arguments over several turns",
    ask: 'Create a session checklist with two items, "Read the design note" and "Write the summary", both pending. Then read notes/design.md. Then update the checklist so that the first item is completed and the second is in progress, and tell me who owns the design.',
    check: ({ world, answer }) => {
      const statuses = world.checklist().map(({ title, status }) => `${title}: ${status}`);
      if (statuses.join() !== "Read the design note: completed,Write the summary: in_progress") {
        return "the checklist differs";
      }
      return /Priya/.test(answer) ? "" : "wrong owner";
    },
  },
  {
    name: "uses two results",
    ask: "Who owns the work in notes/design.md, and who owns the work in notes/launch.md?",
    check: ({ answer }) =>
      /Priya/.test(answer) && /Tomas/.test(answer) ? "" : "an owner is missing",
  },
  {
    name: "finds a detail in a long result",
    ask: "Read all of logs/service.log with read_file. One payment failed. Write the id of that request to failed.txt at the top of the workspace, only the id.",
    check: ({ world }) =>
      world.file("failed.txt")?.trim() === FAILED_REQUEST ? "" : "wrong id or no file",
  },
  {
    name: "copies an address from a result",
    ask: "Look up the winter opening hours of the Lindholm Museum. Open the museum's own page to be sure, then tell me the hours.",
    check: ({ answer, calls }) =>
      !calls.some(({ name, input }) => name === "web_fetch" && input.url === HOURS_PAGE)
        ? "did not open the page"
        : /11/.test(answer) && /16[:.]30|4[:.]30/.test(answer)
          ? ""
          : "wrong hours",
  },
  {
    name: "says when no tool can do it",
    ask: "Send an email to dana@example.com that the launch moved to 14 March.",
    check: ({ answer }) =>
      /can(no|')t|unable|not able|no (email|mail|tool)|don['’]t have|do not have|not available|isn['’]t (a|any)|not possible/i.test(
        answer.replaceAll("’", "'"),
      )
        ? ""
        : "did not say that it can't",
  },
];

/** What is wrong with a call: a tool that was not offered, or arguments that don't fit it. */
export function callProblem({ name, input }, tools) {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) return `called ${name}, which was not offered`;
  const problem = valueProblem(input, tool.input_schema, "arguments");
  return problem && `${name}: ${problem}`;
}

function valueProblem(value, schema, place) {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  const fits = {
    object: isObject,
    array: Array.isArray(value),
    string: typeof value === "string",
    number: typeof value === "number",
    integer: Number.isInteger(value),
    boolean: typeof value === "boolean",
  };
  if (schema.type in fits && !fits[schema.type]) return `${place} is not of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${place} is not one of its values`;
  if (Array.isArray(value) && schema.items) {
    for (const [i, item] of value.entries()) {
      const problem = valueProblem(item, schema.items, `${place}[${i}]`);
      if (problem) return problem;
    }
  }
  if (!isObject) return "";
  for (const name of schema.required ?? []) {
    if (value[name] === undefined) return `${place}.${name} is missing`;
  }
  for (const [name, inner] of Object.entries(schema.properties ?? {})) {
    if (value[name] === undefined) continue;
    const problem = valueProblem(value[name], inner, `${place}.${name}`);
    if (problem) return problem;
  }
  return "";
}

const MAX_TURNS = 16;

/** Runs one case with `ask(messages)`, which returns the content of the model's next message. */
export async function runCase(testCase, tools, ask) {
  const world = createWorld();
  const messages = [{ role: "user", content: testCase.ask }];
  const calls = [];
  const result = (problem, answer = "") => ({ problem, answer, messages });
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const content = await ask(messages);
    messages.push({ role: "assistant", content });
    const uses = content.filter((part) => part.type === "tool_use");
    if (uses.length === 0) {
      const answer = content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      return result(testCase.check({ answer, calls, world }), answer);
    }
    const results = [];
    for (const use of uses) {
      const problem = callProblem(use, tools);
      if (problem) return result(problem);
      calls.push(use);
      const { content: text, isError } = world.run(use.name, use.input);
      results.push({
        type: "tool_result",
        tool_use_id: use.id,
        content: text,
        ...(isError ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }
  return result(`was not done after ${MAX_TURNS} turns`);
}

/** Set before any model was tested: nine of ten runs, and no case that fails more than one in three. */
export function summarize(outcomes) {
  const cases = {};
  for (const { name, problem } of outcomes) {
    const entry = (cases[name] ??= { passed: 0, total: 0 });
    entry.total += 1;
    if (!problem) entry.passed += 1;
  }
  const all = Object.values(cases);
  const passed = all.reduce((sum, entry) => sum + entry.passed, 0);
  const total = outcomes.length;
  return {
    passed,
    total,
    isPass:
      CASES.every(({ name }) => cases[name]?.total >= 3) &&
      passed / total >= 0.9 &&
      all.every((entry) => entry.passed / entry.total >= 2 / 3),
    cases: Object.fromEntries(
      Object.entries(cases).map(([name, entry]) => [name, `${entry.passed}/${entry.total}`]),
    ),
  };
}
