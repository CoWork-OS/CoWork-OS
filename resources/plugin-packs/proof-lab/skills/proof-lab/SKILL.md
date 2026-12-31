---
name: Proof Lab
description: Run Lean 4 research campaigns, check proofs and counterexamples, and export reproducible evidence.
---

# Proof Lab

An approved desktop case starts with `/proof --approved CASE_DIRECTORY core|mathlib STATEMENT_SHA256`. For this path, use the app's typed `proof_lab_verify` to submit a Lean proof term and select proof or disproof. The app binds the statement and case before the candidate is drafted and generates the theorem wrapper. Report the resulting receipt. Use the campaign commands below for interactive formalization, multi-lemma campaigns, and standalone Linux workflows.

Use the workspace's normal file, command, and delegation tools. Give each investigation its own workspace-relative directory such as `proof-lab/<claim-name>/`. Copy the three files from this skill's `scripts/` directory, `proof.mjs`, `lean-tools.mjs`, and `campaign.mjs`, together into a tool directory. Keep that directory outside the workers' assigned output paths. Refresh it from the pack before verification. Read `../../README.md` for the command reference.

For a request to check a supplied candidate, go directly to statement locking and verification.

## Agree on the statement

1. Save the original question, sources, and assumptions in `question.md`. Draft `Statement.lean` with a top-level `def Claim : Prop := …`. Keep definitions and imports in the statement. Use Mathlib declaration search and sandboxed Lean diagnostics to check draft definitions, quantifiers, and types. Use a separate witness example when hypotheses might be vacuous.
2. When you drafted or changed the claim, show the full Lean statement and get the user's agreement before locking it. A supplied exact statement can be locked directly. Use `mathlib` if the statement or candidate uses Mathlib, or the default `core` for Lean and Std.

   ```sh
   node proof.mjs check CASE Statement.lean mathlib
   node proof.mjs lock CASE mathlib
   ```

3. Save the returned SHA-256 with the approval and carry it into each check. A changed statement starts a new case. On resume, recover the approved digest and existing campaign history.

## Research and review

Use `orchestrate_agents` for independent proof approaches and a counterexample approach, with two rounds by default unless the user gives a different budget. Give each worker a distinct candidate or research path. Ask for explicit assumptions, a mathematical argument or counterexample, and the strongest partial result. Run symbolic or numerical experiments through the sandboxed `experiment` command, and use `search`, `check`, and `inspect` to look up statements and inspect Lean goals.

For an offline or blind run use a fresh workspace and CoWork OS's local, network-denied researcher role. Omit external links, existing solution hints, source material unrelated to the locked statement, and previous answers from the task. Give the worker the exact statement and its local dependencies. Keep Python, Lean, and verification in their isolated commands. Report whether a blind run was established if that mode was requested.

Record proposed mathematical arguments with `campaign CASE draft ID research FILE`. Have a separate verifier worker challenge the assumptions, quantifiers, counterexamples, and unsupported steps. Request a different configured model when available and record which model reviewed the draft. Record the verdict with `campaign CASE review ID approved|revise|refuted SHA NOTE`. If proof discovery fails, record a failed or partial attempt and the useful lesson. A counterexample candidate must prove `¬ Claim` in Lean before the case can be closed as disproved.

## Formalize and verify

When the research reviewer approves an argument, formalize it. For a multi-lemma proof, save a `plan.json` with the root and its dependencies. Use `campaign CASE plan plan.json`, `scaffold`, and `start`. The plan can contain exact child Lean statements for generating stubs. Read the status before each round and assign ready lemmas to parallel workers. Keep each lemma's exact claim and candidate in its own case directory. Workers only write candidate files and their notes. Pause or resume from the saved plan and attempt records. Narrow a stalled obligation by adding prerequisite lemmas and updating the plan. Preserve verified work.

The coordinator runs the verifier. Candidates import `Statement` and define `theorem proofLabResult : Claim` for a proof or `theorem proofLabResult : ¬ Claim` for a disproof. For a multi-file proof include the exact support files in a JSON source list and make the root candidate import them. Comparison rechecks the combined root and records hashes for every included file.

Run the commands on a non-root Linux worker with Lean 4.35.0, Node.js, and bubblewrap. For Mathlib, use the cache path from the workspace operator and set `COWORK_PROOF_MATHLIB_DIR` inline if the command environment drops it. Set the tool timeout to include cache staging and verification. Use the campaign command to record a passing run against a lemma. Use standalone verification for a supplied candidate without an active campaign.

```sh
node proof.mjs verify CASE prove candidate.lean APPROVED_SHA256 300
node proof.mjs campaign CASE verify root prove candidate.lean APPROVED_SHA256 300 modules.json
```

Use a fresh accepted receipt for the approved digest as evidence of proof or disproof. Model opinions, a successful Lean elaboration, and numerical examples are evidence for research only. If incompatible verified verdicts appear, pause the claim and inspect the underlying snapshots.

## Report and export

Write a short report with the theorem or counterexample, exact assumptions, verdict, and paths to the sources and verifier receipt. For an unresolved result include the strongest surviving lemma and the precise missing step.

After a checked result, use `export` to create the replay bundle. For a paper, write a draft mapping each claim to a checked Lean result or explaining the supporting evidence. Record the LaTeX source with `campaign CASE draft ID paper FILE`. Have an independent reviewer audit it against the locked challenge, sources, and receipt. After recording approval of that exact revision, use `render-paper` to compile the PDF. Inspect the PDF and report where a reviewer can reproduce the result.
