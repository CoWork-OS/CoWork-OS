# Proof Lab

Enable **Proof Lab** in **Settings → Feature Packs** and use `/proof` in a workspace. Start with a mathematical question, provide an exact Lean statement and candidate, or name an existing case directory to resume. Proof Lab uses CoWork OS's agent orchestration to search for proofs and counterexamples. A check compares a candidate against the locked statement with Lean's kernel and the additional checkers selected by `lake comparator --paranoid`.

The verifier requires a non-root Linux environment with Node.js, Lean 4.35.0 on PATH, Git, and working bubblewrap. Use a dedicated verifier environment without sensitive mounts. The case and runner must be reachable by the workspace's command tools. Cases can be drafted on other hosts and transferred to a Linux worker for verification.

## Check an approved statement in Desktop

Put the exact `Statement.lean` in the selected workspace or an existing case subdirectory. Review it and get its SHA-256 with `sha256sum Statement.lean`. Submit the digest and Lean profile in CoWork OS Desktop:

```text
/proof --approved . core STATEMENT_SHA256
```

Use the case directory in place of `.` for a subdirectory, and `mathlib` when the statement or candidate requires Mathlib. You can append the mathematical question after the hash. On Linux, this command gives the agent a typed proof submission tool. The case directory, profile, and exact statement are fixed before it asks the model for a candidate. The tool uses the bundled verifier inside its normal Lean sandbox and needs workspace read and write access. Shell and network permissions can stay off.

Proof Lab saves `statement.lock.json` in the case folder for replay and export. Each attempt saves the checked statement, model-generated candidate, comparator log and receipt under a fresh `check-*/` directory. Only a receipt with acceptance from all six checkers yields a proved or disproved result. The request authorizes that statement digest only. Use a new case folder and request for a changed statement or verifier profile.

## Set up Mathlib

The default `core` profile supports Lean's core and `Std` libraries. Select `mathlib` when you lock a claim that imports Mathlib. Proof Lab pins Mathlib v4.35.0 and each transitive dependency.

On the Linux verifier, prepare a cache in a new directory outside the research workspace. This downloads the pinned source and compiled dependencies. Pass the Mathlib imports used by your case to limit downloads. Omitting module names prepares the entire library.

```sh
node skills/proof-lab/scripts/proof.mjs prepare-mathlib "$HOME/proof-mathlib" \
  Mathlib.Analysis.SpecialFunctions.Pow.Asymptotics
export COWORK_PROOF_MATHLIB_DIR="$HOME/proof-mathlib"
node skills/proof-lab/scripts/proof.mjs lock /path/to/case mathlib
```

Each check stages its own copy of the prepared dependencies before starting the sandbox. If a CoWork OS command profile filters inherited variables, set `COWORK_PROOF_MATHLIB_DIR` on the command itself using the operator-provided cache path.

```sh
COWORK_PROOF_MATHLIB_DIR=/path/to/prepared-cache \
  node skills/proof-lab/scripts/proof.mjs verify /path/to/case prove candidate.lean "$APPROVED_STATEMENT_SHA256"
```

## Check a candidate manually

For a proof, save these two files in a new case directory:

```lean
-- Statement.lean
def Claim : Prop := ∀ n : Nat, n + 0 = n
```

```lean
-- candidate.lean
import Statement

theorem proofLabResult : Claim := by
  intro n
  exact Nat.add_zero n
```

From the pack directory, after reviewing the statement, run:

```sh
node skills/proof-lab/scripts/proof.mjs lock /path/to/case
node skills/proof-lab/scripts/proof.mjs verify /path/to/case prove candidate.lean "$APPROVED_STATEMENT_SHA256"
```

Set `APPROVED_STATEMENT_SHA256` to the digest returned by `lock`. To verify a disproof, use `disprove` and give the candidate theorem type `¬ Claim`.

Every attempt keeps a clean copy of its Lean project, the checker's log, and a JSON receipt under `check-*/`. An accepted attempt returns `proved` or `disproved`. Failed and unavailable checks return `unresolved`. The process exits with code 0 for acceptance, 1 for a failed check, and 2 when the check cannot run. Export and campaign acceptance compare the saved challenge and project configuration with the ones the verifier generates for that mode and profile. These checks do not authenticate externally supplied files. Replay a receipt from another source by running `verify` again against its `Solution.lean` snapshot and the original approved statement digest.

## Run a research campaign

Use the verified Linux workspace from `/proof`. On Windows, run the verifier inside a configured WSL Linux distribution. On macOS, send the case to an operator-provided Linux workspace or local Linux VM. Keep the runner scripts together when moving them.

Proof Lab uses CoWork OS's workers to explore proof and counterexample approaches in parallel. Give the research reviewer a different configured model when available. For a blind campaign use a fresh workspace and CoWork OS's network-denied researcher role. Use the isolated Lean and Python commands for experiments. Record approved, revised, and refuted research drafts by hash. Keep the original candidate files and the reasons that earlier attempts failed.

The plan file records which obligations each lemma needs. Give each node an ID, a title, and optional `dependsOn` IDs. The main claim uses the ID `root`. Non-root nodes with an optional `claim` string containing complete `Statement.lean` source can be scaffolded. Already verified nodes keep their original definitions when the plan changes. If you revise a claim after scaffolding, use a new lemma ID. Proof Lab preserves the existing files and rejects receipts whose statement digest differs from the planned claim.

```json
{
  "lemmas": [
    { "id": "root", "title": "Main theorem", "dependsOn": ["bound"] },
    { "id": "bound", "title": "Auxiliary bound" }
  ]
}
```

| Command                                                           | Result                                                                                                   |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `campaign CASE plan plan.json`                                    | Validate the dependency graph and save a new revision.                                                   |
| `campaign CASE scaffold`                                          | Create the child case files and Lean stubs for supplied claims.                                          |
| `campaign CASE start`, `pause`, `resume`                          | Save campaign controls. The coordinator uses the saved state to schedule the next round.                 |
| `campaign CASE hint TEXT`                                         | Save a lead for the next round.                                                                          |
| `campaign CASE attempt ID partial NOTE`                           | Record an attempt and the lesson. Also accepts `failed`, `stalled`, `strategy-refuted`, and `candidate`. |
| `campaign CASE draft ID research FILE`                            | Save the exact content and SHA-256 of a research manuscript.                                             |
| `campaign CASE review ID approved SHA NOTE`                       | Review the recorded revision. Also accepts `revise` and `refuted`.                                       |
| `campaign CASE verify ID prove FILE SHA [SECONDS] [MODULES_JSON]` | Run all six kernels and promote accepted evidence.                                                       |
| `campaign CASE accept ID RECEIPT`                                 | Import an existing accepted receipt from the verifier.                                                   |
| `campaign CASE status`                                            | Show ready and blocked lemmas, attempts, reviews, and verdicts.                                          |
| `campaign CASE dashboard FILE`                                    | Save a local case report as HTML.                                                                        |
| `campaign CASE serve [PORT]`                                      | Serve a refreshing dashboard on loopback. Keep the command running while viewing it.                     |

Run these commands as arguments to `node skills/proof-lab/scripts/proof.mjs`. Child cases live in `CASE/lemmas/ID`. Lock each child's exact statement before verifying it. A root disproof can be checked directly against the main statement. Research attempts and the ledger only count results with an accepted kernel receipt as proved or disproved.

For multi-file proofs, store the supporting modules under `ProofSupport/`, list their case-relative paths in a JSON array, and import them in the root candidate. Pass the JSON filename to `verify` or `campaign verify` after the timeout. A completed root check records hash digests for every included source, the generated project, and the verifier log.

## Inspect Lean and run experiments

Use `check CASE FILE core|mathlib` for Lean JSON diagnostics. Use `goal CASE FILE PROFILE LINE COLUMN` for one goal or `inspect CASE FILE PROFILE LINE:COLUMN ...` to inspect up to 20 positions in the same Lean language-server process. Each position returns the tactic goal, term goal, and hover information where available. Positions are one-based.

An editor or agent client can keep `language-server CASE PROFILE` running over standard input and output for repeated edits. Send Lean LSP document contents under a virtual `file:///case/` URI. Only the Lean toolchain and the selected local dependency cache are mounted.

Use `search CASE QUERY` to search pinned Mathlib and local support declarations for the matching signature and import path. It requires `rg`. For numerical, symbolic, or SMT experiments, use `experiment CASE SCRIPT.py`. Python sees the submitted script in an isolated filesystem and runs without network access. Install optional Python libraries such as SymPy, NumPy, mpmath, and Z3 in the Linux worker if the case uses them.

## Export and review a paper

Run `export CASE check-ID/receipt.json NEW_DIRECTORY` to write the replay project, checked sources, log, receipt, and `SHA256SUMS`. After transfer, run `sha256sum -c SHA256SUMS` before replaying. Use the exported Mathlib manifest and the documented cache if required by the case.

Once the campaign has a verified root, record a LaTeX source with `campaign CASE draft ID paper FILE.tex`. Ask the reviewer to check each claim against the locked statement and the verified source before recording the review. Run `campaign CASE render-paper ID OUTPUT.pdf` to compile the approved revision with Linux `pdflatex` inside the sandbox. Include the replay package with the paper.
