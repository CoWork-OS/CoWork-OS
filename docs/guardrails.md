# Guardrails against past bugs

These checks exist because the same kinds of bug came back. They run in `npm run lint` and in CI.

| Check | What it stops | Where |
| --- | --- | --- |
| Rules | Patterns behind past bugs, listed below | `npm run lint:guardrails` |
| Promises | A promise nobody awaits, or one returned from `try` without `await` | `npm run lint:promises` |
| Import limits | Bundles that grow past their limit | `.oxlintrc.json` |
| Fix has a test | A fix whose test would also pass without it | `npm run qa:fix-has-test` |
| Themes | A style that loses to a stronger rule in one theme | `tests/renderer/theme-styles.browser.test.ts` |

## Rules

`npm run lint:guardrails -- --list RULE` shows every place a rule finds, accepted ones too. Each
message says why the rule exists and what to write instead.

- **Files and commands:** `home-env`, `path-split`, `shell-string`, `windows-npm-spawn`,
  `daemon-in-repository`
- **Code that runs in the background:** `fetch-timeout`, `interval-dropped`, `readable-to-web`,
  `preload-unsubscribe`
- **Text and patterns:** `double-escaped`, `dynamic-regex`
- **Types:** `untyped-require`
- **What people see:** `product-name`, `native-dialog`, `raw-ipc-error`,
  `css-undefined-variable`, `css-undefined-animation`, `css-unstyled-element`
- **Builds and workflows:** `headless-electron-import`, `worker-not-built`, `workflow-context`

## Older findings

Code from before a rule keeps its findings. They are counted per file in
`scripts/qa/guardrails/baseline.json`, and for promises in `eslint-suppressions.json`. A new one
fails. So does a fixed one that isn't recorded, so the counts can only go down:

```sh
npm run lint:guardrails -- --update
npm run lint:promises:prune
```

Moved code needs the first command too. It refuses when the total goes up.

## A fix needs a test

For a pull request whose title starts with `fix`, CI puts the old code back next to the new tests
and expects them to fail. When a test isn't possible, write this in the pull request or in a
commit message:

```text
No regression test: <reason>
```

A fix that adds or tightens a rule needs no test of its own.

## Adding a rule

1. Prefer a type, then a rule that oxlint or ESLint already has, then a rule here.
2. Add it to a `*-rules.mjs` file in `scripts/qa/guardrails/`, with the past bug in `why`.
3. Add a bad and a good example to `rules.test.mjs`. The test fails for a rule without them.
4. Fix what it finds, or record it in the baseline.

A rule fails when it finds no files to read, so a moved folder can't switch it off.
