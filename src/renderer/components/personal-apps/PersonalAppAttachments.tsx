import { useEffect, useState } from "react";
import { Download, Paperclip } from "lucide-react";
import {
  PERSONAL_APP_ATTACHMENT_MAX_BYTES,
  PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD,
  type PersonalAppAttachment,
  type PersonalAppRecordScope,
  type PersonalAppsAPI,
} from "../../../shared/personal-apps";
import { ConfirmDialog } from "../ConfirmDialog";
import { AppError, useAppOperation } from "./PersonalAppForms";

export type AttachmentAPI = Pick<
  PersonalAppsAPI,
  "listAttachments" | "addAttachment" | "getAttachment" | "removeAttachment"
>;

function encodeFile(file: File): Promise<string> {
  if (file.size > PERSONAL_APP_ATTACHMENT_MAX_BYTES)
    return Promise.reject(new Error("Choose a file of 2 MiB or less."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = reader.onabort = () => reject(new Error("Could not read the selected file."));
    reader.readAsDataURL(file);
  });
}

function downloadAttachment(item: PersonalAppAttachment & { content: string }) {
  const bytes = Uint8Array.from(atob(item.content), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = item.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PersonalAppAttachments({
  api,
  workspaceId,
  appId,
  rowId,
}: PersonalAppRecordScope & {
  api: AttachmentAPI;
}) {
  const [items, setItems] = useState<PersonalAppAttachment[]>([]);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [removing, setRemoving] = useState<PersonalAppAttachment>();
  const [notice, setNotice] = useState("");
  const { busy, error, run } = useAppOperation();
  const refresh = () => setVersion((previous) => previous + 1);
  useEffect(() => {
    let active = true;
    setLoadError("");
    void api.listAttachments({ workspaceId, appId, rowId }).then(
      (list) => {
        if (active) setItems(list);
      },
      (cause: unknown) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api, workspaceId, appId, rowId, version]);
  const scope = { workspaceId, appId, rowId };
  return (
    <section className="pa-box pa-stack" aria-label="Record attachments">
      <div className="pa-heading">
        <h3>Attachments</h3>
        <label className="pa-attachment-picker">
          <span>
            <Paperclip size={14} /> Attach a file
          </span>
          <input
            type="file"
            aria-label="Attach a file"
            disabled={busy || items.length >= PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file)
                void run(async () => {
                  setNotice("");
                  await api.addAttachment({
                    ...scope,
                    name: file.name,
                    content: await encodeFile(file),
                  });
                  refresh();
                  setNotice("Attachment saved.");
                });
            }}
          />
        </label>
      </div>
      <p>
        {items.length} of {PERSONAL_APP_ATTACHMENT_MAX_PER_RECORD} files · up to 2 MiB each
      </p>
      {notice && <p role="status">{notice}</p>}
      <AppError>{loadError || error}</AppError>
      {loadError && (
        <div>
          <button onClick={refresh}>Retry attachments</button>
        </div>
      )}
      {items.length > 0 && (
        <ul className="pa-attachment-list">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                {item.name} <small>· {Math.ceil(item.size / 1024).toLocaleString()} KiB</small>
              </div>
              <div className="pa-actions">
                <button
                  disabled={busy}
                  aria-label={`Download ${item.name}`}
                  onClick={() =>
                    void run(async () => {
                      downloadAttachment(
                        await api.getAttachment({ ...scope, attachmentId: item.id }),
                      );
                    })
                  }
                >
                  <Download size={14} /> Download
                </button>
                <button
                  disabled={busy}
                  aria-label={`Remove ${item.name}`}
                  onClick={() => setRemoving(item)}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <ConfirmDialog
          title="Remove this attachment?"
          message={`Remove the saved copy of ${removing.name} from this record?`}
          confirmLabel="Remove attachment"
          danger
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const attachmentId = removing.id;
            setRemoving(undefined);
            void run(async () => {
              await api.removeAttachment({ ...scope, attachmentId });
              refresh();
              setNotice("Attachment removed.");
            });
          }}
        />
      )}
    </section>
  );
}
