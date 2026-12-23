/** Stored snapshots with independent expected results for every presentation and delivery layer. */
export const stoppedRunCases = [
  {
    snapshot: { status: "completed", terminalStatus: "ok" },
    kind: "verified",
    label: "Completed",
    exitCode: 0,
  },
  {
    snapshot: { status: "completed", terminalStatus: "ok", providerStop: "max_tokens" },
    kind: "partial",
    label: "Partly done",
    exitCode: 1,
  },
  {
    snapshot: { status: "completed", terminalStatus: "ok", providerStop: "refusal" },
    kind: "failed",
    label: "Failed",
    exitCode: 1,
  },
  {
    snapshot: { status: "completed", terminalStatus: "partial_success" },
    kind: "partial",
    label: "Partly done",
    exitCode: 1,
  },
  {
    snapshot: {
      status: "completed",
      terminalStatus: "needs_user_action",
      outcomeReason: "tool_outcome_unknown",
    },
    kind: "needs_action",
    label: "Needs attention",
    exitCode: 3,
  },
  {
    snapshot: {
      status: "completed",
      terminalStatus: "ok",
      verificationVerdict: "PASS",
      outcomeReason: "tool_outcome_unknown",
    },
    kind: "needs_action",
    label: "Needs attention",
    exitCode: 3,
  },
  {
    snapshot: {
      status: "completed",
      terminalStatus: "ok",
      verificationVerdict: "PASS",
      outcomeReason: "ledger_unavailable",
    },
    kind: "needs_action",
    label: "Needs attention",
    exitCode: 3,
  },
  {
    snapshot: {
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      verificationVerdict: "FAIL",
    },
    kind: "verification_failed",
    label: "Verification failed",
    exitCode: 1,
  },
  {
    snapshot: {
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      outcomeReason: "verification_unavailable",
    },
    kind: "verification_failed",
    label: "Verification unavailable",
    exitCode: 1,
  },
  {
    snapshot: { status: "failed", terminalStatus: "failed" },
    kind: "failed",
    label: "Failed",
    exitCode: 1,
  },
  {
    snapshot: { status: "cancelled", terminalStatus: "failed" },
    kind: "cancelled",
    label: "Cancelled",
    exitCode: 1,
  },
  {
    snapshot: { status: "interrupted", terminalStatus: "resume_available" },
    kind: "interrupted",
    label: "Interrupted",
    exitCode: 1,
  },
  { snapshot: { status: "completed" }, kind: "legacy", label: "Unverified", exitCode: 0 },
] as const;
