import type { ReleaseBoard, ReviewPacket } from "../../../shared/release-review";

/** An offline copy for a named reviewer. The text is inert, and the reply can only be
 * downloaded locally. Neither this page nor the reply carries a host URL or authorization. */
const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export function limitedReviewPage(packet: ReviewPacket) {
  const { invitation } = packet;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(packet.subject)}</title><style>
body{max-width:760px;margin:6vh auto;padding:0 6vw;background:#f8f8f5;color:#202520;font:16px/1.6 system-ui}h1{font-size:26px;letter-spacing:-.03em}
pre{border-block:1px solid #d5dad5;white-space:pre-wrap;overflow-wrap:anywhere;padding-block:20px;font:14px/1.6 monospace}
textarea{display:block;width:100%;margin:12px 0;padding:14px;border:1px solid #969c96;border-radius:8px;box-sizing:border-box;font:inherit}
button{color:white;background:#23543b;padding:12px 18px;font:inherit;border:0;border-radius:9px;cursor:pointer}button:disabled{opacity:.5}
</style></head>
<body><p>CoWork OS · Personal review for <b>${escapeHtml(invitation.by)}</b></p><h1>${escapeHtml(packet.subject)}</h1>
<p>Offline copy. No session access. Review only the material below. Your request will go to the owner for a decision.</p>
<pre>${escapeHtml(packet.text)}</pre>
<label>What should change?<textarea maxlength="2000" rows="5" placeholder="Explain the change and how to verify it."></textarea></label>
<button type="button" disabled data-id="${escapeHtml(invitation.id)}" data-version="${escapeHtml(invitation.binding)}">Download change request</button>
<p>Return the JSON file to the owner through your agreed channel. This page sends nothing.</p>
<script>
const input=document.querySelector("textarea");
const button=document.querySelector("button");
input.addEventListener("input",()=>{button.disabled=!input.value.trim()});
button.addEventListener("click",()=>{
  if(!input.value.trim())return;
  const data={invitationId:button.dataset.id,binding:button.dataset.version,text:input.value.trim()};
  const link=document.createElement("a");
  link.download="change-request.json";
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
});
</script></body></html>`;
}

export function parseReviewReply(text: string) {
  if (text.length > 16384) throw new Error("Choose a small change-request JSON file.");
  const row: unknown = JSON.parse(text);
  if (
    !row ||
    typeof row !== "object" ||
    !("invitationId" in row && "binding" in row && "text" in row) ||
    Object.keys(row).length !== 3 ||
    typeof row.invitationId !== "string" ||
    typeof row.binding !== "string" ||
    typeof row.text !== "string" ||
    !row.text.trim() ||
    row.text.length > 2000
  )
    throw new Error("Choose a change request downloaded from the review page.");
  return { invitationId: row.invitationId, binding: row.binding, text: row.text.trim() };
}

/** A snapshot for the owner, with no executable grant, raw transcript, file contents,
 * raw diff, invitation identifier, machine path or reusable session capability. */
export function releaseRecord(board: ReleaseBoard) {
  const { patch, accepted, comparison, remote, draft, inputs } = board;
  const check = patch?.check;
  return {
    format: "cowork-review-v1",
    capturedAt: new Date().toISOString(),
    version: board.version,
    localApproval: board.localReady,
    outstanding: board.outstanding,
    branch: patch && {
      name: patch.branch,
      head: patch.head,
      target: patch.target,
      base: patch.baseBranch,
      mergedLocally: patch.mergedLocally,
      revision: patch.revision,
      ready: patch.ready,
      reason: patch.reason,
      partial: patch.partial,
      pending: patch.pending,
      sections: patch.hunks.map(({ id, path, range }) => ({
        id,
        path,
        range,
        accepted: !!accepted && !accepted.withdrawn && accepted.hunks.includes(id),
      })),
    },
    check: check && {
      head: check.head,
      target: check.target,
      startingCommit: check.startingCommit,
      tree: check.tree,
      attempt: check.attempt,
      checkedAt: check.checkedAt,
      kind: check.kind,
      command: check.command,
      exitCode: check.exitCode,
      passed: check.passed,
      environment: check.environment,
      message: check.message,
    },
    acceptance: accepted && {
      at: accepted.at,
      by: accepted.by,
      revision: accepted.revision,
      response: accepted.response,
      head: accepted.head,
      target: accepted.target,
      withdrawn: accepted.withdrawn,
    },
    independentReviews: board.reviews,
    changeRequests: board.invitations.map(({ by, scope, issuedAt, reply, revoked }) => ({
      by,
      scope,
      issuedAt,
      reply,
      revoked,
    })),
    integrations: board.integration.map(
      ({ project, branch, revision, status, lastResult, checkedAt }) => ({
        project,
        branch,
        revision,
        status,
        lastResult,
        checkedAt,
      }),
    ),
    visual: board.visual,
    criteria: draft.criteria,
    remote,
    files: inputs,
    comparison,
    comparisonCurrent: board.comparisonCurrent,
    draft: { summary: board.currentText, destination: draft.destination, decision: board.note },
    verifiedScope:
      "ID, first occurrence, amount and optional order only. Source accuracy and generation are separate checks.",
    deployment: board.deployment,
    delivery: board.delivery,
    deliveryRecords: board.deliveryRecords,
    previousDelivery: board.previousDelivery,
    history: board.history,
  };
}

export function downloadReview(
  name: string,
  contents: string | Uint8Array<ArrayBuffer>,
  mime: string,
) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(new Blob([contents], { type: mime }));
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(anchor.href), 3000);
}
