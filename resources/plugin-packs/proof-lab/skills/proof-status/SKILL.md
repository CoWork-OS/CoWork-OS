---
name: Proof Lab status
description: Read a saved Proof Lab campaign, its ready obligations, and checked results.
---

# Proof Lab status

Treat the command argument as the case directory. If no directory was supplied, use the active Proof Lab case when it is unambiguous. Use `copy_file` to stage `proof.mjs`, `campaign.mjs`, and `lean-tools.mjs` together from `../proof-lab/scripts/` if needed. Run `node proof.mjs campaign CASE status`. Include the campaign state, ready or stalled lemmas, and the most recent verifier receipt for a verified root. Include the current blocker for unresolved work.

If the user requests a visual view, run `campaign CASE dashboard FILE` and link to that local HTML file. If they request live progress, start `campaign CASE serve` in the workspace with the background command tool and provide the reported loopback URL. A status request should read the case without delegating or starting another proof attempt.
