import type { GoogleWorkspaceSettingsData } from "../../shared/types";
import { toHeaderValue } from "./email-header";
import { gmailRequest, type GmailRequestOptions } from "./gmail-api";

function stringOrCsv(value: unknown): string {
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string").join(", ");
  return typeof value === "string" ? value : "";
}

export function buildRawEmail(input: Record<string, unknown>): string {
  const headers: string[] = [];
  const to = stringOrCsv(input.to);
  const cc = stringOrCsv(input.cc);
  const bcc = stringOrCsv(input.bcc);
  if (to) headers.push(`To: ${toHeaderValue(to)}`);
  if (cc) headers.push(`Cc: ${toHeaderValue(cc)}`);
  if (bcc) headers.push(`Bcc: ${toHeaderValue(bcc)}`);
  if (typeof input.subject === "string" && input.subject) {
    headers.push(`Subject: ${toHeaderValue(input.subject)}`);
  }
  headers.push(
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  );
  const encodedBody = Buffer.from(String(input.body || ""), "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${encodedBody}`)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Creates an unsent text draft. A reviewed account can name its mailbox explicitly. */
export function createGmailDraft(
  settings: GoogleWorkspaceSettingsData,
  input: Record<string, unknown>,
  options: Pick<GmailRequestOptions, "beforeSend" | "beforeRefresh" | "signal" | "redirect"> = {},
  email?: string,
) {
  return gmailRequest(settings, {
    ...options,
    method: "POST",
    path: "/users/" + (email ? encodeURIComponent(email) : "me") + "/drafts",
    body: { message: { raw: buildRawEmail(input) } },
  });
}
