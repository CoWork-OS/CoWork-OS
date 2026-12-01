import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  PersonalAppGmailDraftInput,
  PersonalAppGmailReceipt,
  PersonalAppGmailReview,
  PersonalAppScope,
} from "../../shared/personal-apps";
import type { GoogleWorkspaceSettingsData, Workspace } from "../../shared/types";
import {
  GOOGLE_SCOPE_GMAIL_MODIFY,
  getGoogleWorkspaceSettingsForAccount,
  normalizeGoogleAccountEmail,
} from "../../shared/google-workspace";
import type { ServiceStatementPort } from "../database/service-statements";
import { domainMatches, assertNetworkPolicyAllowed } from "../security/network-policy";
import { GoogleWorkspaceSettingsManager } from "../settings/google-workspace-manager";
import { GMAIL_API_BASE } from "../utils/gmail-api";
import { createGmailDraft } from "../utils/gmail-compose";
import { GOOGLE_OAUTH_TOKEN_URL } from "../utils/google-workspace-auth";
import type { StoredGmailReview } from "./gmail-store";

const composeScopes = new Set([
  GOOGLE_SCOPE_GMAIL_MODIFY,
  "https://www.googleapis.com/auth/gmail.compose",
  "https://mail.google.com/",
]);
function accounts(settings: GoogleWorkspaceSettingsData) {
  if (!settings.enabled) return [];
  // Legacy profiles with one known mailbox may have only top-level OAuth settings.
  const legacyEmail = normalizeGoogleAccountEmail(
    settings.activeAccountEmail ?? settings.loginHint,
  );
  const candidates = settings.accounts?.length
    ? settings.accounts
    : legacyEmail
      ? [{ ...settings, email: legacyEmail }]
      : [];
  return candidates.filter(
    (account) =>
      (account.refreshToken ||
        (account.accessToken &&
          (!account.tokenExpiresAt || account.tokenExpiresAt > Date.now()))) &&
      account.scopes?.some((scope) => composeScopes.has(scope)) &&
      z.string().email().safeParse(account.email).success,
  );
}
function exactAccount(settings: GoogleWorkspaceSettingsData, email: string) {
  const match = accounts(settings).find((a) => normalizeGoogleAccountEmail(a.email) === email);
  if (!match)
    throw new Error("Reconnect this Google Workspace account with Gmail draft access in Settings.");
  return getGoogleWorkspaceSettingsForAccount({ ...settings, activeAccountEmail: email }, email);
}
function binding(settings: GoogleWorkspaceSettingsData) {
  const selected = settings.accounts?.find(
    (a) => normalizeGoogleAccountEmail(a.email) === settings.activeAccountEmail,
  );
  return createHash("sha256")
    .update(
      JSON.stringify([
        settings.activeAccountEmail,
        settings.clientId ?? "",
        selected?.connectedAt ?? "",
        settings.refreshToken || settings.accessToken,
      ]),
    )
    .digest("hex");
}
function readSettings() {
  GoogleWorkspaceSettingsManager.clearCache();
  return GoogleWorkspaceSettingsManager.loadSettings();
}
const live = new Set<string>();
const ownerId = randomUUID();
function outstanding(row: StoredGmailReview): boolean {
  if (row.ownerPid === process.pid) return row.ownerId === ownerId && live.has(row.reviewId);
  if (!row.ownerPid) return false;
  try {
    process.kill(row.ownerPid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
function status(row: StoredGmailReview): PersonalAppGmailReview {
  return {
    reviewId: row.reviewId,
    accountEmail: row.accountEmail,
    to: row.to,
    subject: row.subject,
    body: row.body,
    status: row.status === "pending" && !outstanding(row) ? "unknown" : row.status,
    ...(row.draftId ? { draftId: row.draftId } : {}),
    ...(row.resolution ? { resolution: row.resolution } : {}),
  };
}
function receipt(row: StoredGmailReview): PersonalAppGmailReceipt {
  const read = status(row);
  if (read.status === "ready") throw new Error("Review and confirm the Gmail draft again.");
  return {
    status: read.status,
    ...(read.draftId ? { draftId: read.draftId } : {}),
    ...(read.resolution ? { resolution: read.resolution } : {}),
  };
}

type GetWorkspace = (id: string) => Promise<Workspace | null | undefined>;
interface Dependencies {
  loadSettings?: typeof readSettings;
  sendDraft?: typeof createGmailDraft;
}
export class PersonalAppGmailService {
  private readonly settings: typeof readSettings;
  private readonly send: typeof createGmailDraft;
  constructor(
    private readonly sql: ServiceStatementPort,
    private readonly workspace: GetWorkspace,
    deps: Dependencies = {},
  ) {
    this.settings = deps.loadSettings ?? readSettings;
    this.send = deps.sendDraft ?? createGmailDraft;
  }
  async accounts(scope: PersonalAppScope) {
    await this.sql.unit("personalApp_get", [scope]);
    return accounts(this.settings()).map((a) => ({ email: normalizeGoogleAccountEmail(a.email)! }));
  }
  private async checkNetwork(scope: PersonalAppScope, url: string) {
    const ws = await this.workspace(scope.workspaceId);
    if (
      !ws ||
      !ws.permissions.read ||
      !ws.permissions.write ||
      ws.permissions.accessProfileUnavailable
    )
      throw new Error("The workspace no longer permits creating this draft.");
    const allowed = ws.permissions.allowedDomains;
    if (
      allowed?.length &&
      !allowed.some((pattern) => domainMatches(new URL(url).hostname, pattern))
    )
      throw new Error("The workspace does not allow access to this Google service.");
    // Both destinations are fixed Google endpoints; templates and records cannot supply a URL.
    assertNetworkPolicyAllowed({
      url,
      toolName: "gmail_create_draft",
      networkEnabled: ws.permissions.network,
      accessNetworkMode: ws.permissions.accessNetworkMode,
      profileDomainRules: ws.permissions.accessDomainRules,
    });
  }
  async latest(scope: PersonalAppScope, rowId: string, actionId: string, id: string | null) {
    await this.sql.unit("personalApp_get", [scope]);
    const row = await this.sql.unit("personalApp_gmailLatest", [scope, rowId, actionId, id]);
    return row ? status(row) : null;
  }
  async resolve(
    scope: PersonalAppScope,
    rowId: string,
    actionId: string,
    id: string,
    outcome: "found" | "not_found",
  ) {
    await this.sql.unit("personalApp_get", [scope]);
    const row = await this.sql.unit("personalApp_gmailLatest", [scope, rowId, actionId, id]);
    if (!row || (row.status !== "unknown" && (row.status !== "pending" || outstanding(row))))
      throw new Error("Only an uncertain draft without an active request can be resolved.");
    return status(
      await this.sql.unit("personalApp_gmailResolve", [
        scope,
        rowId,
        actionId,
        id,
        row.status,
        row.ownerId,
        outcome,
      ]),
    );
  }
  async prepareDraft(input: PersonalAppGmailDraftInput) {
    await this.checkNetwork(input, GMAIL_API_BASE);
    const selected = exactAccount(this.settings(), input.accountEmail);
    return status(await this.sql.unit("personalApp_gmailPrepare", [input, binding(selected)]));
  }

  async confirm(scope: PersonalAppScope, id: string): Promise<PersonalAppGmailReceipt> {
    const current = await this.sql.unit("personalApp_gmailReview", [scope, id]);
    if (current.status !== "ready") return receipt(current);
    const original = exactAccount(this.settings(), current.accountEmail);
    if (binding(original) !== current.bindingHash)
      throw new Error("The Google account connection changed. Review the draft again.");
    await this.checkNetwork(scope, GMAIL_API_BASE);
    if (live.has(id)) return { status: "pending" };
    live.add(id);
    try {
      if (!(await this.sql.unit("personalApp_gmailClaim", [scope, id, process.pid, ownerId]))) {
        live.delete(id);
        return receipt(await this.sql.unit("personalApp_gmailReview", [scope, id]));
      }
    } catch (error) {
      live.delete(id);
      throw error;
    }
    let attempted = false;
    const check = async (url: string) => {
      await this.checkNetwork(scope, url);
      await this.sql.unit("personalApp_gmailCheck", [
        scope,
        current.rowId,
        current.rowRevision,
        current.actionId,
        current.expectedRevision,
      ]);
      return exactAccount(this.settings(), current.accountEmail);
    };
    try {
      const result = await this.send(
        original,
        { to: current.to, subject: current.subject, body: current.body },
        {
          redirect: "error",
          beforeRefresh: async () => {
            // A refresh follows an expired token or a definitive 401. No mutation was accepted.
            attempted = false;
            const selected = await check(GOOGLE_OAUTH_TOKEN_URL);
            if (binding(selected) !== current.bindingHash)
              throw new Error("The Google connection changed. Review again.");
          },
          beforeSend: async (token: string) => {
            const selected = await check(GMAIL_API_BASE);
            // getGoogleWorkspaceAccessToken saves the fresh token before dispatch. A previously captured
            // token must never act after the owner changed accounts, signed out, or lost its grant.
            if (selected.accessToken !== token)
              throw new Error(
                "The Google account changed before creating the draft. Review again.",
              );
            attempted = true;
          },
        },
        current.accountEmail,
      );
      const draftId = result.data?.id;
      if (typeof draftId !== "string" || !draftId || draftId.length > 1024)
        throw new Error("Gmail did not confirm the draft.");
      await this.sql.unit("personalApp_gmailFinish", [scope, id, "created", draftId]);
      return { status: "created", draftId };
    } catch (error) {
      const http = (error as { status?: number })?.status;
      const definitive =
        !attempted || (typeof http === "number" && http >= 400 && http < 500 && http !== 408);
      if (definitive) {
        await this.sql.unit("personalApp_gmailFinish", [scope, id, "ready", null]);
        throw new Error(
          !attempted && error instanceof Error
            ? error.message
            : "Gmail declined the draft. Check the selected account, its access and the reviewed message.",
        );
      }
      // A transport failure can mean Gmail created the draft. Persist the uncertainty and
      // block retransmission even after restart. A lost commit reply is reconciled by reading.
      const saved = await this.sql.unit("personalApp_gmailReview", [scope, id]);
      if (saved.status === "created") return receipt(saved);
      await this.sql.unit("personalApp_gmailFinish", [scope, id, "unknown", null]);
      return { status: "unknown" };
    } finally {
      live.delete(id);
    }
  }
}
