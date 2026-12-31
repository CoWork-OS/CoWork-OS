import { useState } from "react";
import type {
  ExternalReviewScope,
  ReviewPacket,
  ReviewPacketInput,
} from "../../../shared/release-review";
import { limitedReviewPage, parseReviewReply, downloadReview } from "./review-packet";
import { when, type ReleaseController } from "./use-release-board";

export function LimitedReview({ control }: { control: ReleaseController }) {
  const { board, dirty, perform, apply, refresh, busy, setNote } = control;
  const { patch, version, taskId } = board;
  const [by, setBy] = useState("");
  const [scope, setScope] = useState<ExternalReviewScope>("patch");
  const [selection, setSelection] = useState<string[]>([]);
  const [packet, setPacket] = useState<{ key: string; data: ReviewPacket }>();
  const [reply, setReply] = useState<ReturnType<typeof parseReviewReply>>();
  const hunks = patch?.hunks.filter((h) => selection.includes(h.id)).map((h) => h.id) ?? [];
  const key = JSON.stringify([version, by, scope, hunks]);
  const preview = packet?.key === key ? packet.data : undefined;
  const params: ReviewPacketInput = { taskId, version, scope, by, hunks, issue: false };
  const get = () =>
    perform("preview", async () =>
      setPacket({ key, data: await window.electronAPI.prepareReleaseReviewPacket(params) }),
    );
  const save = () =>
    perform("share", async () => {
      if (!preview) return;
      const bundle = await window.electronAPI.prepareReleaseReviewPacket({
        ...params,
        issue: true,
      });
      if (bundle.text !== preview.text || bundle.invitation.binding !== preview.invitation.binding)
        throw new Error("The contents changed. Check the preview again.");
      downloadReview(
        "review-" + bundle.invitation.scope + ".html",
        limitedReviewPage(bundle),
        "text/html",
      );
      setPacket(undefined);
      setBy("");
      setSelection([]);
      await refresh(true);
      setNote("Review prepared locally. Share the file through a channel you trust.");
    });
  const read = (file: File) =>
    perform("read", async () => {
      setReply(undefined);
      if (file.size > 16384) throw new Error("Choose a small change-request JSON file.");
      const data = parseReviewReply(await file.text());
      if (
        !board.invitations.some(
          (i) => i.id === data.invitationId && i.binding === data.binding && !i.revoked && !i.reply,
        )
      )
        throw new Error("The invitation is unknown, closed or already answered.");
      setReply(data);
    });
  return (
    <>
      <p>
        Share one selection as an offline HTML file. The recipient gets no transcript, tools or
        session access. Anyone with a copy can read it. Closing it only stops future replies.
      </p>
      <div className="rr-fields">
        <label>
          Reviewer
          <input value={by} onChange={(event) => setBy(event.target.value)} maxLength={120} />
        </label>
        <label>
          Include only
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value as ExternalReviewScope)}
          >
            <option value="patch">Selected patch sections</option>
            <option value="evidence">Check result and totals</option>
            <option value="note">Approved text without recipient</option>
          </select>
        </label>
      </div>
      {scope === "patch" &&
        patch?.hunks.map((h) => (
          <label key={h.id} className="rr-tick">
            <input
              type="checkbox"
              checked={hunks.includes(h.id)}
              onChange={() =>
                setSelection((old) =>
                  old.includes(h.id) ? old.filter((x) => x !== h.id) : [...old, h.id],
                )
              }
            />
            {h.path} {h.range}
          </label>
        ))}
      {!preview ? (
        <button
          type="button"
          onClick={() => void get()}
          disabled={
            !!busy || dirty || !by.trim() || !patch?.ready || (scope === "patch" && !hunks.length)
          }
        >
          Preview limited review
        </button>
      ) : (
        <div className="rr-inset">
          <b>
            {preview.subject} · {preview.invitation.by}
          </b>
          <pre>{preview.text}</pre>
          <p>Inspect the selection for sensitive information before sharing it.</p>
          <button
            type="button"
            className="br-primary"
            disabled={!!busy || dirty}
            onClick={() => void save()}
          >
            Save offline review
          </button>
        </div>
      )}
      {board.invitations.some((i) => !i.revoked) && (
        <label>
          Read a returned change request
          <input
            type="file"
            accept=".json,application/json"
            disabled={!!busy || dirty}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void read(file);
            }}
          />
        </label>
      )}
      {board.invitations
        .filter((i) => !i.revoked)
        .map((i) => (
          <div key={i.id} className="rr-inset">
            <b>
              {i.by} · {i.scope} · {when(i.issuedAt)}
            </b>
            {i.reply ? (
              <p className="rr-prose">{i.reply.text}</p>
            ) : (
              <p>Awaiting owner-confirmed reply</p>
            )}
            {reply?.invitationId === i.id && (
              <>
                <p className="rr-prose">{reply.text}</p>
                <p>
                  Confirm the sender using the agreed channel. A filename or reviewer name does not
                  verify identity. Accepting this request will reopen the affected decisions.
                </p>
                <button
                  type="button"
                  className="br-primary"
                  disabled={!!busy || dirty}
                  onClick={() =>
                    void apply({ kind: "reply", ...reply }).then((ok) => {
                      if (ok) setReply(undefined);
                    })
                  }
                >
                  Confirm sender and request
                </button>
              </>
            )}
            <button
              type="button"
              disabled={!!busy || dirty}
              onClick={() => void apply({ kind: "revoke", invitationId: i.id })}
            >
              {i.reply ? "Mark request resolved" : "Close invitation"}
            </button>
          </div>
        ))}
    </>
  );
}
