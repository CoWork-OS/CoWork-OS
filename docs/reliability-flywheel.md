# Reliability Flywheel (Eval + Risk Gates)

This document describes the reliability system added to CoWork OS to turn production failures into repeatable regressions, gate risky task completions, and harden releases.

## Goals

- Increase task reliability by replaying known failures continuously.
- Apply stronger review only when risk justifies it.
- Keep reliability data local-first; no mandatory product-analytics upload path is required.
- Convert reliability policy from docs-only guidance into merge and release gates.

Reliability risk scoring and review policies are downstream of the task's
[access profile](access-profiles.md). An eval, retry, or verification policy may
require more review, but it cannot grant a denied tool, widen a filesystem or
domain scope, or turn an unavailable profile into an executable task.

## Scope Implemented

- Phase 1 foundation: eval schema, local corpus, replay runner, baseline metrics.
- Phase 2 foundation: risk scoring and policy-driven tiered review gate.
- Phase 3 foundation: prompt architecture modularization, deduped shared policy blocks, skill routing budgets.
- Phase 4 foundation: nightly hardening workflow, PR-targeted eval gate, release hardening gate.
- Reliability V2 hardening: balanced fail-closed completion for required contracts, split KPI tracking, and regression tags for contract/verification/dependency failures.

## Architecture

### Eval Data Model (SQLite)

Schema and migrations are in `src/electron/database/schema.ts`.

Added task-level reliability metadata:

- `tasks.risk_level`
- `tasks.eval_case_id`
- `tasks.eval_run_id`

Added eval tables:

- `eval_cases`
- `eval_suites`
- `eval_runs`
- `eval_case_runs`

Added indexes:

- `idx_tasks_risk_level`
- `idx_tasks_eval_case_id`
- `idx_tasks_eval_run_id`

### Shared Types

Added in `src/shared/types.ts`:

- `AgentConfig.reviewPolicy?: "off" | "balanced" | "strict"`
- `AgentConfig.entropySweepPolicy?: "off" | "balanced" | "strict"`
- `AgentConfig.stepIntentAlignmentPolicy?: "off" | "balanced" | "strict"`
- `AgentConfig.stepDecompositionPolicy?: "off" | "balanced" | "strict"`
- `Task.riskLevel?: "low" | "medium" | "high"`
- `Task.evalCaseId?: string`
- `Task.evalRunId?: string`

### Eval Runtime Services

Eval cases, suites and runs live in the eval tables and are driven by the QA scripts
(`scripts/qa/build_eval_corpus.cjs`, `scripts/qa/run_eval_suite.cjs`). The app has no
in-process eval service and no eval IPC endpoints; the earlier `eval:*` channels and the
service behind them were removed because no screen, host method or CLI command called them.

Risk scoring + gate decision matrix:

- `src/electron/eval/risk.ts`

Risk scoring defaults:

- `+2` shell/git mutation evidence
- `+2` more than 5 changed files
- `+2` tests expected but missing test evidence
- `+1` repeated tool failures (`>2`)

Risk levels:

- `0-2`: low
- `3-5`: medium
- `6+`: high

Review policies:

- `off`: no extra gate behavior
- `balanced`: quality pass for mutating tasks, strict contract for medium/high, verification agent for high
- `strict`: quality pass for all, strict contract for all, verification/evidence for medium/high

Post-completion entropy sweep:

- `off`: disabled
- `balanced`: run for high-risk or clearly mutating tasks
- `strict`: run for mutating tasks and non-low-risk tasks
- Default resolution: explicit config, then `COWORK_ENTROPY_SWEEP_DEFAULT`, then an explicit or env-default `reviewPolicy` (the automatic high-risk review below does not start a sweep)

### Daemon Enforcement Path

Completion flow computes risk and applies gate policy in:

- `src/electron/agent/daemon.ts`

Completion flow also passes verified-mode evidence bundles into the quality gate and post-completion verifier, so deterministic checks are visible to the final audit path.

After completion, the daemon may launch a read-only entropy sweep for the task's blast radius to look for stale docs, contradictions, and dead-code hints. The sweep is non-blocking and only reports findings.

Review policy resolution at completion (`resolveEffectiveReviewPolicy`):

1. The task's own `agentConfig.reviewPolicy`, when set.
2. `COWORK_REVIEW_POLICY_DEFAULT` (`off`, `balanced` or `strict`), when set.
3. Automatic review: a `code` or `operations` task that scored **high** risk gets `balanced` review
   (strict completion contract, key-claim evidence check, and the independent verifier for
   top-level tasks). This is on by default. Low- and medium-risk tasks and other domains are not
   affected.
4. Otherwise `off`.

Environment variables for the automatic review (there is no Settings control for it yet):

- `COWORK_REVIEW_POLICY_ENABLE_AUTO=false` turns the automatic review off (default: on)
- `COWORK_REVIEW_POLICY_AUTO_DEFAULT=strict` makes the automatic review `strict` (default: `balanced`)
- `COWORK_REVIEW_POLICY_DEFAULT=off` turns review off for every task without an explicit policy

## Required deterministic harness gate

Run `npm run qa:harness` for the portable runtime regression gate. It checks
native SQLite prerequisites before running runtime, verification, compaction,
checkpoint, timeline, session/replay, risk, and runner tests, followed by explicitly
labeled built-in replay fixtures. Database coverage must not silently disappear
because `better-sqlite3` was built for a different ABI.

CI, nightly, and release jobs run this gate on clean checkouts. It establishes
local deterministic regression coverage; it does not measure production task
success or model capability. For a real stored task corpus, use
`qa:eval:run -- --suite <existing-suite> --mode deterministic` against an explicit
`COWORK_DB_PATH`. Built-in fixture passes cannot make a missing or skipped selected
corpus green. Use `qa:eval:run -- --fixtures-only` when only fixtures are intended.

## Eval Corpus and Replay Workflows

### Corpus Build

Script:

- `scripts/qa/build_eval_corpus.cjs`

Behavior:

- Extracts failed/partial/failure-class tasks into `eval_cases`.
- Sanitizes prompts for secrets/PII before storing `sanitized_prompt`.
- Links source task to case via `tasks.eval_case_id`.
- Adds case to `reliability-regressions` suite.

### Suite Replay

Script:

- `scripts/qa/run_eval_suite.cjs`

Modes:

- `deterministic`: evaluates case assertions against source task/events.
- `hooks`: triggers replay tasks through hooks, then evaluates assertions.

Both scripts use the `sqlite3` CLI (not `better-sqlite3`) and fail fast when the CLI is missing.

Reliability V2 tags promoted into eval assertions/metadata:

- `contract_unmet_write_required`
- `missing_required_workspace_artifact`
- `verification_required_fail`
- `dependency_unavailable`

### Baseline Metrics

The reliability KPIs track these metrics (the shape is `EvalBaselineMetrics` in `src/shared/types.ts`; the in-app calculator was removed with the eval IPC endpoints, so derive them from `tasks` and `task_events`):

- `taskSuccessRate`
- `toolFailureRateByTool`
- `retriesPerTask`
- `approvalDeadEndRate`
- `verificationPassRate`
- `agent_core_success_rate`
- `dependency_availability_rate`
- `verification_block_rate`
- `artifact_contract_failure_rate`

## Prompt and Skill Reliability Hardening

### Modular Prompt Composition

Added shared prompt section module:

- `src/electron/agent/executor-prompt-sections.ts`

Capabilities:

- section-level token budgets
- session-scoped memoization for stable sections
- turn-scoped recomputation for dynamic sections
- provider-aware stable-prefix prompt caching derived from section scopes
- total prompt budget composition
- optional section dropping by priority
- truncation and dropped-section reporting
- shared mode/domain policy builder

### Executor Integration

Wired into `src/electron/agent/executor.ts`:

- shared policy core reused across planning/execution/follow-up prompts
- shared section builder reused by execution and follow-up turns
- explicit section budgets (role/context/memory/playbook/infra/personality/guidelines/tool descriptions)
- plan prompt total budget (`PLAN_SYSTEM_PROMPT_TOTAL_BUDGET`)
- execution/follow-up system prompt total budget (`EXECUTION_SYSTEM_PROMPT_TOTAL_BUDGET`)

### Tool Prompt Rendering

Tool guidance now follows a shared render pipeline instead of duplicating routing hints across prompt templates.

- tool-local internal prompt metadata is attached to `LLMTool`
- one render source produces both compact planning text and final provider-facing descriptions
- rendering happens only after tool visibility and policy filtering
- rendered tool arrays are cached against tool-catalog version plus stable render context

This keeps prompt guidance closer to the tool definition while reducing executor-prompt duplication.

The same prompt architecture now also feeds provider-side prompt caching: stable session sections form the cacheable prefix, dynamic turn sections stay uncached, and cache telemetry (`cachedTokens`, `cacheWriteTokens`) is available to cost accounting when providers expose it.

### Adaptive Output Budget Recovery

Execution and follow-up turns now share one provider-aware output-budget policy instead of relying on provider defaults or one-off token floors.

Added policy module:

- `src/electron/agent/llm/output-token-policy.ts`

Wired through:

- `src/electron/agent/executor-llm-turn-utils.ts`
- `src/electron/agent/runtime/SessionRuntime.ts`
- `src/electron/agent/runtime/turn-kernel.ts`
- `src/electron/agent/executor-loop-utils.ts`

Capabilities:

- provider-family budgeting for Anthropic, Bedrock Claude, OpenAI, Azure OpenAI, Gemini, OpenRouter, and a conservative generic fallback
- centralized transport-field mapping for `max_tokens`, `max_completion_tokens`, and `max_output_tokens`
- explicit output budgets on agentic turns in adaptive mode instead of backend defaults
- one same-request escalation on truncation before continuation prompting
- truncation classification that distinguishes visible partial output from reasoning-budget exhaustion
- targeted exhaustion guidance when a retry still produces no usable answer text
- structured runtime logging for budget choice, escalation, truncation classification, and continuation fallback decisions

This improves truncation recovery while keeping adapter hard caps, task-level overrides, and context-headroom clamps in place.

### Skill Routing Controls

Skill shortlist and budget controls are in:

- `src/electron/agent/custom-skill-loader.ts`
- `src/electron/agent/tools/registry.ts`

Defaults:

- shortlist size `20`
- low-confidence threshold `0.55`
- fallback instruction to use `skill_list`
- hard cap on injected skill text

## Outcome Honesty

Reliability numbers only count what actually happened:

- **ACP turns**: `src/electron/agent/runtime/acp-prompt-outcome.ts` classifies each prompt stop
  reason once. `end_turn` without a response or verifiable output needs user action; token or
  request limits are budget-exhausted partial success; refusals and missing/unknown reasons fail
  with `contract_error`; externally reported cancellation persists as `cancelled`.
- **Scheduled tasks**: run success is `ok / classified attempts` from versioned per-category
  counts (`src/shared/cron-outcomes.ts`). Partial and needs-attention runs are never counted as
  full success, and unclassified legacy runs are reported instead of guessed.
- **Learning**: Playbook promotion counts distinct independent executions from the evidence
  ledger; best-effort and ACP completion are excluded.
- **Pulse**: the `usefulTasks` network field keeps its name for compatibility and remains a
  completion proxy (completed with terminal `ok`, `partial_success` or none), not user-accepted
  value.
- **Coverage**: a search, list or query that did not cover its scope (a result limit, a time
  budget, a domain-policy filter, another page, or a search the budget refused) is listed in a
  fixed "Not checked" block at the end of the task summary, so "nothing found" is not reported as
  "absent". A later complete check of the same scope removes the line.
- **Evidence basis**: evidence entries record `basis` (`observed` when the source was read or a
  verifier checked it, `inferred` for a model-written verification report, `unknown` when no
  verifier was available) and `dataAsOf` (when the source data was last updated) next to
  `capturedAt` (when it was read). Requirements are satisfied only by server-side checks
  (`file_exists` inspection), never by search results or inferred evidence.

Regression suites: `pulse-lifecycle.test.ts`, `pulse-worker-dedup.test.ts`,
`acp-prompt-outcome.test.ts`, `cron/__tests__/outcome-counts.test.ts`,
`memory/__tests__/PlaybookService.test.ts`, `MemoryService.playbook-recall.test.ts`,
`SkillProposalService.evidence.test.ts`, `update-manager-freshness.test.ts`,
`not-checked-ledger.test.ts`, `WorkSessionContractService.test.ts` (evidence basis) and
`work-session-evidence-basis-migration.test.ts`.

## CI, Nightly, and Release Gates

### PR Regression Policy Gate

New CI job in `.github/workflows/ci.yml`:

- `Secret Scan & Regression Policy`

Enforcement script:

- `scripts/qa/enforce_eval_regression_policy.cjs`

Policy:

- if PR indicates a production failure/incident fix, at least one eval case JSON under `scripts/qa/eval-cases/` must be added/updated.

PR template updated in:

- `.github/PULL_REQUEST_TEMPLATE.md`

### Targeted Eval Gate

Existing targeted eval gate now runs with Node 24 and installs `sqlite3` CLI before replay:

- `.github/workflows/ci.yml`

Path trigger:

- `src/electron/agent/**`
- `src/electron/agent/tools/**`

### Nightly Hardening

Workflow:

- `.github/workflows/nightly-hardening.yml`

Runs:

- eval corpus build
- deterministic eval suite
- battery suite (when hooks secrets exist)

Artifacts:

- grouped human-readable summary (`summary.md`)
- machine-readable report (`report.json`)

Stability-window behavior:

- non-blocking before cutoff
- blocking after cutoff (`HARDENING_REQUIRED_AFTER_UTC`)

### Release Hardening Gate

Workflow:

- `.github/workflows/release.yml`

Added job:

- `Hardening Release Gate`

Behavior:

- runs deterministic eval and battery checks
- applies same date-based strictness window
- blocks release after cutoff when hardening fails

## Local Developer Commands

```bash
# Build eval corpus from recent failures
npm run qa:eval:build -- --window-days 30 --limit 300 --suite reliability-regressions

# Run deterministic replay
npm run qa:eval:run -- --suite reliability-regressions --mode deterministic

# Enforce PR production-failure regression policy (CI uses PR event context)
npm run qa:eval:enforce-regressions

# Full reliability loop (eval + battery)
npm run qa:reliability
```

Optional DB override:

```bash
COWORK_DB_PATH=/tmp/cowork-eval.db npm run qa:eval:run -- --suite reliability-regressions --mode deterministic
```

## Local-Only Data Policy

- Reliability data is stored in local SQLite (`userData/cowork-os.db`).
- Eval corpus entries are sanitized before persistence.
- No required telemetry upload path is introduced by this reliability system.

## Remaining Non-Code Work

The following require runtime history, not new code:

- 90-day KPI attainment proof (`+15% eval pass`, `-30% repeated tool failure loops`, `-25% verification-failed-after-complete`).
- Trend monitoring and policy tuning over real task volume.

## Source Map

Core implementation files:

- `src/electron/eval/risk.ts`
- `src/electron/agent/daemon.ts`
- `src/electron/agent/executor.ts`
- `src/electron/agent/executor-prompt-sections.ts`
- `src/electron/database/schema.ts`
- `src/electron/database/repositories.ts`
- `src/electron/ipc/handlers.ts`
- `src/electron/preload.ts`
- `src/shared/types.ts`

Operational scripts and workflows:

- `scripts/qa/build_eval_corpus.cjs`
- `scripts/qa/run_eval_suite.cjs`
- `scripts/qa/enforce_eval_regression_policy.cjs`
- `.github/workflows/ci.yml`
- `.github/workflows/nightly-hardening.yml`
- `.github/workflows/release.yml`
