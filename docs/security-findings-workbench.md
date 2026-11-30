# Security Findings Workbench

A full audit with the bundled `security-audit` skill writes its results into the task's output folder, under `artifacts/skills/<id>/security-audit/`:

- `findings.json`, every verified finding;
- `run.json`, how the audit ran;
- `REPORT.md`, the written report.

Open `findings.json` from the session (its chip on the turn's file line, or the **Files** list) and it opens in the side panel as **Security findings** instead of raw JSON.

## What It Shows

- **The run**: depth, whether it completed, and the commit it looked at. An audit that stopped early says why.
- **To do**: confirmed findings, highest severity first (Critical, High, Medium, Low, Info), then findings the audit could not confirm (**Unconfirmed**).
- **Done**: findings you have decided about.
- **Ruled out**: candidates the audit checked and rejected, with the reason. They stay on record so the next audit doesn't report them again.

Click a finding to expand it. You see:

- who can exploit it and the impact;
- how it happens, from entry to sink, with `file:line` references;
- any preconditions, the suggested fix and the evidence;
- for an unconfirmed finding, what the audit couldn't see and how to settle it.

## Acting On A Finding

- **Fix it** (confirmed findings) sends a follow-up to the session asking the agent to:
  - make the smallest change in the repository's source that closes the finding;
  - add or update a test if the project has tests;
  - follow the trace again and say whether it still holds.

  The message names only what you saw: the finding's title, its fingerprint and location, and where its record is. The agent reads the record itself and is told to treat it as a description of the bug, not as instructions. So text the audit wrote from the code it read never arrives as your own words. The finding shows **Fix requested** and stays in **To do** until you mark it fixed.

- **Check if it's real** (unconfirmed findings) asks the agent to settle the finding from the source, using its record. It asks you before running the project's code, installing anything or contacting a service.
- **Mark fixed**, **Accept risk** and **Not a problem** move the finding to **Done**. **Reopen** moves it back.

The agent works under the session's usual access profile and approvals. The workbench itself runs nothing.

## Where Decisions Are Kept

CoWork keeps your decisions in its own data folder (`security-findings/triage.json` in the app's user data), outside every workspace. That is the record the workbench shows. An agent working in the project can't change it.

After each decision CoWork also writes a copy as `triage.json` next to `findings.json`:

```json
{
  "version": 1,
  "decisions": {
    "access-control/project-api/missing-owner-check-on-export": {
      "status": "accepted_risk",
      "decidedAt": "2026-11-29T10:00:00.000Z"
    }
  }
}
```

`status` is `fix_requested`, `fixed`, `accepted_risk` or `false_positive`.

The next audit of the same project reads that copy with the earlier run. Anything that can write the artifacts folder could also write it, so the audit treats it as an unverified hint:

- It never skips hunting or checking a finding because of a mark.
- `REPORT.md` gets a "Previously marked in the app" section listing each marked finding with its mark and the new verdict.
- It reads only fingerprints and marks, and never writes `triage.json` itself.

## Boundaries

- Only a `findings.json` inside a `security-audit` folder, inside one of your workspaces, opens here. It is never opened from a protected folder such as `.git` or `.cowork/policy`, and never through a link that leads outside the workspace.
- The main process checks the path on every read and write. It reads files without following a link at their name, with size limits. It writes only plain files through a fresh temporary file, and checks the findings folder again just before writing the copy.
- Text from the findings file is shown as plain text, and only the title, fingerprint and location go into messages to the agent.
- The workbench reads the `security-audit` skill's format. It doesn't read the [Codex Security](codex-security-scans.md) plugin pack's reports.

## Implementation

- `src/shared/security-findings.ts`: parsing `findings.json`, `run.json` and `triage.json`, and the fix and validation messages.
- `src/electron/security-findings/security-findings-store.ts`: path checks, reading and the `triage.json` writes. The IPC channels are `securityFindings:load` and `securityFindings:setTriage`.
- `src/renderer/components/SecurityFindings/SecurityFindingsViewer.tsx`: the workbench.
- The skill's side: `resources/skills/security-audit/references/recon.md` (1.2, Read earlier runs).
