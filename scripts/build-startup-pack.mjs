#!/usr/bin/env node
// Puts the modules that the desktop app loads at startup into one file.
// Read by src/electron/utils/startup-pack.ts, which describes the layout.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ENTRIES = ["electron/main.js", "electron/database/async/database-worker.js"];
// tsc writes top-level imports at the start of a line; an indented require is a lazy one.
const TOP_LEVEL_REQUIRE = /^\S.*?\brequire\("(\.{1,2}\/[^"]+)"\)/gm;

function resolveModule(from, request) {
  const base = path.resolve(path.dirname(from), request);
  return [base, `${base}.js`, path.join(base, "index.js")].find(
    (file) => file.endsWith(".js") && fs.statSync(file, { throwIfNoEntry: false })?.isFile(),
  );
}

export function buildStartupPack(root, entries = ENTRIES) {
  const queue = entries.map((entry) => path.join(root, entry));
  const seen = new Set(queue);
  const index = {};
  const sources = [];
  let offset = 0;
  for (const file of queue) {
    const source = fs.readFileSync(file);
    index[path.relative(root, file).split(path.sep).join("/")] = [offset, source.length];
    sources.push(source);
    offset += source.length;
    for (const [, request] of source.toString("utf8").matchAll(TOP_LEVEL_REQUIRE)) {
      const next = resolveModule(file, request);
      if (!next || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  const header = Buffer.from(JSON.stringify(index));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const output = path.join(root, "startup-pack.bin");
  fs.writeFileSync(output, Buffer.concat([length, header, ...sources]));
  return { output, files: queue.length, bytes: offset };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, bytes } = buildStartupPack(path.join(import.meta.dirname, "../dist/electron"));
  console.log(`Startup pack: ${files} modules, ${(bytes / 1e6).toFixed(1)} MB`);
}
