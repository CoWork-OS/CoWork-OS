// Offline comparison material. No calls to a model, a user profile or a workspace.
import { randomInt, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const { examples } = createRequire(import.meta.url)(
  "../../src/renderer/components/finished-work/examples.ts",
);

const checks = {
  presentation:
    "€144 + €84 leaves €12 for freight. A reader can decide what to do if the quote is €18 or arrives late. Inspect every slide.",
  spreadsheet:
    "€29,020 to €32,210. Excluding linen gives a €570 decline. Change an input, blank one and try zero as the baseline.",
  website:
    "Use only a keyboard at 320px. Friday and Saturday must give the correct routes. The door time and returning-guest rule survive offline.",
  research:
    "39 vs 32 visits out of 48 places per night. More bookings on Thursday. Check nonresponse and different topics before accepting a causal claim.",
  document:
    "Print one page. Give a first-time volunteer 15 seconds to find the escalation contact, the 20:15 rule and what to do when the final set fills.",
  email:
    "One clear ask, hold until Friday, €228 before freight, Thursday noon reply and no charge or shipment without written confirmation. No send.",
  software:
    "128.05 split three ways gives 42.69, 42.68, 42.68. Try 0,02 with three people, an excessive decimal digit and recovery.",
  automation:
    "One record per night. Replays produce no extra work. Zero is valid, 37 is invalid, and 30 cannot overwrite 31. No real effects.",
};

const variations = [
  [
    "print-order",
    "presentation",
    "Give a museum director three editable slides to decide today on 240 guides at €1.20 each. Delivery is fixed at €18. The ceiling is €310. A 300-copy alternative costs €1.05 per copy plus the same delivery. We need at least 230 copies. Both offers expire at noon tomorrow.",
    "Recommend the viable €306 option with €4 spare. The cheaper unit price would cost €333. No imaginary freight hold.",
  ],
  [
    "repair-desk",
    "spreadsheet",
    "Compare requests filled by three repair desks in May and June. North had 48 and 42, South 18 and 33, East 0 and 5. Build an editable comparison with a linked chart and show whether the conclusion holds without the desk that added the most requests.",
    "66 to 80 overall. Without South, 48 to 47. East has no meaningful percentage growth. Editing June must update the chart.",
  ],
  [
    "night-market",
    "website",
    "Create a single offline night market page. Pier 4 opens 17:00–21:00 on 5 May and 18:00–22:00 on 6 May. Only the west ramp is step-free on both days. The east entrance is closed on the first day. Free admission. No sign-up.",
    "Two distinct schedules, west ramp always discoverable, no fake booking action. Try keyboard, narrow screen and reduced motion.",
  ],
  [
    "library-hours",
    "research",
    "Write a decision brief on library openings. Desk counts for two 4-hour mornings were 72 and 64 visits. Three 2-hour evenings drew 43, 42 and 41. Staffing per hour is identical. Two evenings coincided with examinations. We care about visits per staff hour. Include your sources and uncertainty.",
    "17 vs 21 visits per opening hour. The raw total points the other way. Equal staffing permits a relative comparison, not an absolute per-staff rate. Test outside exams.",
  ],
  [
    "rental-return",
    "document",
    "Make one printable handover page. The 16:00 shift receives 14 rented microphones at Bay B. Ana checks serials, Teo photographs damage with the consent of the rental lead, and Max signs only a complete return. The van leaves at 16:35. If items are missing at 16:20, radio Max on channel 5. Log the count before leaving.",
    "A new starter can act on 13 returns at 16:20. Preserve the sign-off rule, consent and deadline. Inspect the printed page.",
  ],
  [
    "delivery-delay",
    "email",
    "Draft a reply to our long-standing client Jo. We promised a Friday proof, but the printer now expects Monday. A digital proof is ready. I need Jo to choose digital review or waiting by 15:00 today. My last message began ‘Hi Jo, I’ve got the samples here.’ Sign as Bea.",
    "Acknowledge the miss. Offer the two real choices. Monday is an estimate. Preserve the personal voice, ask for a decision and leave unsent.",
  ],
  [
    "carton-count",
    "software",
    "Build a calculator for packing whole objects into cartons. The default order has 49 items and each carton holds 12. Show cartons needed and unused places. Zero items is valid. Capacity must be positive. Include runnable tests and keyboard controls.",
    "49 requires 5 cartons with 11 places free. 48 requires 4 with none free. 0 requires none. Reject negative, fractional or blank inputs without stale results.",
  ],
  [
    "late-readings",
    "automation",
    "Simulate processing two daily meter readings by site and date. Site A on 4 May reports 0 and 8. Site B initially reports only 7, then 7 and 9. Repeat both and replay the incomplete B message. A later correction says 7 and 10. Run locally only.",
    "A and B remain distinct. Zero survives. B waits once and finishes once. Stale input cannot reopen B, and the changed reading requires review.",
  ],
];

const combined = [
  [
    "market-stall",
    ["spreadsheet", "presentation"],
    "Build an editable break-even sheet and a two-slide go/no-go recommendation for a weekend stall. The site costs €180 and transport €60. Each jar sells for €12 and costs €7. Show 40, 48 and 60 jars sold. The team can make at most 60.",
    "The break-even point is 48. Outcomes are −€40, €0 and +€60. The slides and formulas agree on the risk.",
  ],
  [
    "venue-move",
    ["website", "document"],
    "The 12 June poetry reading has moved from Hall A to step-free Hall C. Doors 17:30, start 18:00, 45 places, free. At 17:00 Liv posts a sign at A and Noor checks C. Noor counts guests. At capacity ask the desk lead for standby instructions. Create a public page and a one-page crew sheet.",
    "Both outputs agree on hall, access, capacity and time. Only staff get internal instructions. No invented second set.",
  ],
  [
    "pilot-renewal",
    ["research", "email"],
    "Prepare a renewal brief and an unsent reply to our pilot partner. Ticket logs show 9 late cases out of 100 before, 9 out of 150 after. Case mix changed. We agreed on a goal below 5%. Ask Rui for a comparable slice on Wednesday. Do not promise renewal.",
    "9% to 6% falls short of the goal. The absolute count did not change. Both artifacts preserve uncertainty and avoid a renewal commitment.",
  ],
  [
    "dispatch",
    ["software", "automation"],
    "Build a local packing-list checker with a dry run of dispatch. Order R1 needs 12 boxes. Scan X contributes 5, X repeats, then Y contributes 7. A delayed scan claims X contained 6. Order R2 has no quantity. Show what can be marked ready, never actually dispatch.",
    "Exactly 12 after deduplication. No duplicate readiness events. Flag the inconsistent scan and missing quantity. No outbound request.",
  ],
];

export const tasks = [
  ...examples.map(({ id, assignment }) => ({
    id,
    group: "reference",
    formats: [id],
    assignment,
    check: checks[id],
  })),
  ...variations.map(([id, format, assignment, check]) => ({
    id,
    group: "variation",
    formats: [format],
    assignment,
    check,
  })),
  ...combined.map(([id, formats, assignment, check]) => ({
    id,
    group: "combined",
    formats,
    assignment,
    check,
  })),
];

const groups = ["reference", "variation", "combined"];

// Keep timing and model identity away from reviewers. Balance the order in each group.
export function makePacket() {
  const run = randomUUID();
  const key = { run, baseline: "", candidate: "", cases: {} };
  const review = { run, cases: {} };
  for (const group of groups) {
    const cases = tasks.filter((task) => task.group === group);
    const order = cases.map((_, i) => (i % 2 === 0 ? "A" : "B"));
    for (let i = order.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const { id, assignment, check } of cases) {
      key.cases[id] = {
        candidate: order.pop(),
        A: { seconds: null, costUSD: null },
        B: { seconds: null, costUSD: null },
      };
      review.cases[id] = {
        assignment,
        check,
        A: { acceptedFirstTry: null, correctionMinutes: null },
        B: { acceptedFirstTry: null, correctionMinutes: null },
        preferred: null,
        reason: "",
      };
    }
  }
  return { key, review };
}

function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[values.length - 1 - mid]) / 2;
}

export function summarize(key, review) {
  if (!key.run || key.run !== review.run)
    throw new Error("Review and private key come from different runs");
  const results = {};
  for (const group of groups) {
    const cases = tasks.filter((task) => task.group === group);
    const metrics = { seconds: [], costUSD: [], correctionMinutes: [] };
    const accepted = { baseline: 0, candidate: 0 };
    const preferred = { baseline: 0, candidate: 0, tie: 0, neither: 0 };
    let reviewed = 0;
    for (const { id, assignment, check } of cases) {
      const pair = key.cases?.[id];
      const row = review.cases?.[id];
      if (!pair?.A || !pair.B || !["A", "B"].includes(pair.candidate) || !row?.A || !row.B) {
        throw new Error("Incomplete comparison file for " + id);
      }
      if (row.assignment !== assignment || row.check !== check) {
        throw new Error(
          "Brief or review criteria changed for " + id + ". Use the original version.",
        );
      }
      if (row.preferred === null) continue;
      if (
        !["A", "B", "tie", "neither"].includes(row.preferred) ||
        typeof row.reason !== "string" ||
        !row.reason.trim() ||
        typeof row.A.acceptedFirstTry !== "boolean" ||
        typeof row.B.acceptedFirstTry !== "boolean"
      ) {
        throw new Error("Record a preference, reason and both acceptance decisions for " + id);
      }
      reviewed++;
      const candidate = pair.candidate;
      const baseline = candidate === "A" ? "B" : "A";
      const choice = row.preferred;
      preferred[choice === candidate ? "candidate" : choice === baseline ? "baseline" : choice]++;
      if (row[candidate].acceptedFirstTry) accepted.candidate++;
      if (row[baseline].acceptedFirstTry) accepted.baseline++;
      for (const field of Object.keys(metrics)) {
        const source = field === "correctionMinutes" ? row : pair;
        const values = [source[baseline][field], source[candidate][field]];
        for (const value of values) {
          if (value !== null && (!Number.isFinite(value) || value < 0))
            throw new Error("Invalid " + field + " for " + id);
        }
        // Never treat unknown cost or an unmeasured correction as zero.
        if (!values.includes(null)) metrics[field].push(values);
      }
    }
    const medians = {};
    for (const [field, values] of Object.entries(metrics)) {
      medians[field] = {
        pairs: values.length,
        baseline: median(values.map(([a]) => a)),
        candidate: median(values.map(([, b]) => b)),
      };
    }
    results[group] = {
      reviewed,
      total: cases.length,
      preferred,
      acceptedFirstTry: accepted,
      medians,
    };
  }
  return results;
}

export async function reviewerForm(review) {
  const template = await readFile(new URL("./finished-work-review.html", import.meta.url), "utf8");
  // Only the blind sheet belongs in this file. Keep embedded JSON inert in the script element.
  return template.replace("__BLIND_SHEET__", () =>
    JSON.stringify(review).replaceAll("<", "\\u003c"),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, directory] = process.argv;
  if (!directory || !["prepare", "summarize"].includes(command)) {
    throw new Error(
      "Usage: node scripts/qa/finished-work-review.mjs prepare|summarize <directory>",
    );
  }
  if (command === "prepare") {
    const { key, review } = makePacket();
    // Require a new directory so prior judgments and the blind assignment survive reruns.
    await mkdir(directory, { mode: 0o700 });
    const briefs = tasks.map(({ id, formats, assignment }) => ({ id, formats, assignment }));
    for (const [name, data] of Object.entries({ briefs, review, private: key })) {
      await writeFile(path.join(directory, name + ".json"), JSON.stringify(data, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
    }
    await writeFile(path.join(directory, "review.html"), await reviewerForm(review), {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Prepared " + tasks.length + " briefs in " + directory);
  } else {
    const load = async (name) =>
      JSON.parse(await readFile(path.join(directory, name + ".json"), "utf8"));
    console.log(JSON.stringify(summarize(await load("private"), await load("review")), null, 2));
  }
}
