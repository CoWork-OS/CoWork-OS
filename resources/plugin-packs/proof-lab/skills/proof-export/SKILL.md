---
name: Proof Lab export
description: Create a replayable package for a verified Proof Lab result or compile an approved paper.
---

# Proof Lab export

Use the supplied case directory or the active case if it is unambiguous. Use `copy_file` to stage `proof.mjs`, `campaign.mjs`, and `lean-tools.mjs` together from `../proof-lab/scripts/` if needed. Find the accepted root receipt in the case. If the user supplies a specific accepted receipt, use that receipt. Run `node proof.mjs export CASE check-ID/receipt.json NEW_DIRECTORY`. Verify that the package contains the locked source, solution, dependency manifest, check log, receipt and `SHA256SUMS`. Link the package readme and identify the verdict.

For an approved paper, run `node proof.mjs campaign CASE render-paper DRAFT_ID OUTPUT_PDF` on the Linux worker and inspect the resulting PDF. The paper must be an approved exact revision of the LaTeX source. Include the proof package so a reader can replay the formal result. When evidence is missing, name the specific unresolved claim or review required.
