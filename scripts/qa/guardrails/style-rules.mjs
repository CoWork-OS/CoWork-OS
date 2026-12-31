// CSS mistakes fail silently: a missing variable, animation or class just draws the default.

import { lineAt, snippet } from "./source-tree.mjs";

const STYLE_FILE = /\.css$/;
const MARKUP_FILE = /\.(tsx?|html)$/;
const DIRS = ["src/renderer", "src/renderer-web"];

function sources(tree) {
  // Comments become spaces of the same length, so positions still give the right line.
  const blank = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const load = (pattern) =>
    DIRS.flatMap((dir) => tree.files(dir, pattern)).map((file) => ({
      file,
      text: STYLE_FILE.test(file) ? blank(tree.read(file)) : tree.read(file),
    }));
  return { styles: load(STYLE_FILE), markup: load(MARKUP_FILE) };
}

function collect(texts, pattern) {
  const names = new Set();
  for (const text of texts) for (const match of text.matchAll(pattern)) names.add(match[1]);
  return names;
}

export const cssVariable = {
  id: "css-undefined-variable",
  why: "var(--x) with no definition silently draws the default colour or size (a90218c54, 20 files).",
  fix: "Use a token defined in src/renderer/styles/index.css.",
  run(tree) {
    const { styles, markup } = sources(tree);
    const all = [...styles, ...markup];
    const texts = all.map((source) => source.text);
    // Defined in CSS or an inline style, set from code, or named in a string some code sets.
    const defined = collect(texts, /(--[\w-]+)["'`]?\s*\]?\s*:/g);
    for (const name of collect(texts, /["'`](--[\w-]+)["'`]/g)) defined.add(name);
    const findings = [];
    for (const { file, text } of all) {
      for (const match of text.matchAll(/var\(\s*(--[\w-]+)\s*[,)]/g)) {
        if (defined.has(match[1])) continue;
        findings.push({ file, line: lineAt(text, match.index), text: match[1] });
      }
    }
    return { scanned: all.length, findings };
  },
};

const ANIMATION_KEYWORDS = new Set(
  (
    "none infinite linear ease ease-in ease-out ease-in-out forwards backwards both alternate " +
    "reverse alternate-reverse normal running paused initial inherit unset revert auto step-start " +
    "step-end important"
  ).split(" "),
);

export const cssAnimation = {
  id: "css-undefined-animation",
  why: "An animation that names missing @keyframes never runs; a modal stayed invisible (9817fae8f).",
  fix: "Define the @keyframes, or name one that exists.",
  run(tree) {
    const { styles, markup } = sources(tree);
    const keyframes = collect(
      [...styles, ...markup].map((source) => source.text),
      /@keyframes\s+([\w-]+)/g,
    );
    const findings = [];
    for (const { file, text } of styles) {
      for (const match of text.matchAll(/[;{\s]animation(?:-name)?\s*:\s*([^;}{]+)/g)) {
        const value = match[1].replace(/[\w-]*\((?:[^()]|\([^()]*\))*\)/g, " ");
        for (const [name] of value.matchAll(/(?<![\w.-])[A-Za-z_][\w-]*/g)) {
          if (ANIMATION_KEYWORDS.has(name) || keyframes.has(name)) continue;
          findings.push({ file, line: lineAt(text, match.index), text: name });
        }
      }
    }
    return { scanned: styles.length, findings };
  },
};

export const cssUnstyled = {
  id: "css-unstyled-element",
  why: "A renamed or unwritten class leaves a bare native control, white in dark mode (3c921a3ea).",
  fix: "Add the class to a stylesheet, use one that exists, or drop className.",
  run(tree) {
    const { styles, markup } = sources(tree);
    const inline = markup.flatMap(({ text }) =>
      [...text.matchAll(/<style[^>]*>\{`([\s\S]*?)`\}/g)].map((match) => match[1]),
    );
    const classes = collect(
      [...styles.map((source) => source.text), ...inline],
      /\.(-?[A-Za-z_][\w-]*)/g,
    );
    const components = markup.filter(({ file }) => file.endsWith(".tsx"));
    const findings = [];
    for (const { file, text } of components) {
      for (const match of text.matchAll(/className=(?:"([^"]+)"|\{`([^`$]+)`\})/g)) {
        const names = (match[1] ?? match[2]).split(/\s+/).filter(Boolean);
        if (names.length === 0 || names.some((name) => classes.has(name))) continue;
        findings.push({ file, line: lineAt(text, match.index), text: snippet(names.join(" ")) });
      }
    }
    return { scanned: components.length, findings };
  },
};
