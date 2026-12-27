// Type-aware promise rules for every program in src/. oxlint is the main linter; this pass adds
// the checks that need types. A promise nobody awaits loses its error: the work fails and the app
// carries on as if it had succeeded.
//
// Older findings are recorded in eslint-suppressions.json. ESLint fails on anything new, and when
// a recorded finding is fixed it asks for the record to be pruned, so the list only shrinks:
//   npm run lint:promises:prune
import tseslint from "@typescript-eslint/eslint-plugin";
import parser from "@typescript-eslint/parser";

const TESTS = ["**/__tests__/**", "**/*.test.ts", "**/*.test.tsx"];

function promiseRules({ files, project }) {
  return {
    files,
    linterOptions: { reportUnusedDisableDirectives: "off" },
    languageOptions: {
      parser,
      parserOptions: { project, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      // `onClick={async () => ...}` is normal React, so JSX attributes are not reported.
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
      // A promise returned inside `try` without `await` skips its `catch`: this happens
      // when a synchronous repository call becomes async. Style cases are not reported.
      "@typescript-eslint/return-await": ["error", "error-handling-correctness-only"],
    },
  };
}

export default [
  { ignores: TESTS },
  // Inline comments in src/ are written for oxlint and name rules ESLint does not load.
  { linterOptions: { noInlineConfig: true } },
  promiseRules({ files: ["src/electron/**/*.ts"], project: "./tsconfig.electron.json" }),
  promiseRules({
    files: ["src/daemon/**/*.ts", "src/host/**/*.ts"],
    project: "./tsconfig.daemon.json",
  }),
  promiseRules({ files: ["src/cli/**/*.ts"], project: "./tsconfig.cli.json" }),
  promiseRules({
    files: ["src/renderer/**/*.{ts,tsx}", "src/shared/**/*.ts"],
    project: "./tsconfig.json",
  }),
];
