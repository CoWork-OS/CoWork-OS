import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { returnsTrackerDefinition } from "../../../shared/personal-app-examples";
import type { PersonalAppDefinition, PersonalAppsAPI } from "../../../shared/personal-apps";
import type { GoogleWorkspaceSettingsData, Workspace } from "../../../shared/types";
import { PERSONAL_APP_SCHEMA } from "../personal-app-schema";
import { setupPersonalAppHandlers } from "../ipc";

const { register, load, save, clear } = vi.hoisted(() => ({
  register: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
}));
vi.mock("electron", () => ({ ipcMain: { handle: register }, app: { getPath: vi.fn() } }));
vi.mock("../../settings/google-workspace-manager", () => ({
  GoogleWorkspaceSettingsManager: { loadSettings: load, saveSettings: save, clearCache: clear },
}));
vi.mock("../../notifications/integration-auth", () => ({
  isLikelyIntegrationAuthError: () => false,
  notifyIntegrationAuthIssue: vi.fn(),
}));

const chosen = "two@example.org",
  active = "one@example.org";
const draftScope = "https://www.googleapis.com/auth/gmail.compose";
const definition: PersonalAppDefinition = {
  ...returnsTrackerDefinition,
  actions: [
    {
      id: "mail",
      label: "Gmail draft",
      type: "gmail_draft",
      template: "Hi {{item}}",
      subjectTemplate: "Return {{item}}",
    },
  ],
};
let db: Database.Database, settings: GoogleWorkspaceSettingsData;
let permission: Workspace["permissions"];
let dispatch: (event: unknown, key: string, input: unknown) => Promise<unknown>;
let scope: { workspaceId: string; appId: string }, rowId: string;
const fetchMock = vi.fn();
const args = () => ({
  ...scope,
  rowId,
  rowRevision: 1,
  expectedRevision: 1,
  actionId: "mail",
  accountEmail: chosen,
  to: "customer@example.org",
  subject: "Edited subject",
  body: "My edited body.",
});
function invoke<K extends keyof PersonalAppsAPI>(method: K, p: Parameters<PersonalAppsAPI[K]>[0]) {
  return dispatch(null, method, p) as ReturnType<PersonalAppsAPI[K]>;
}
function response(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  settings = {
    enabled: true,
    clientId: crypto.randomUUID(),
    activeAccountEmail: active,
    accounts: [
      {
        email: active,
        accessToken: "one-token",
        refreshToken: "one-refresh",
        scopes: [draftScope],
      },
      {
        email: chosen,
        accessToken: "two-token",
        refreshToken: "two-refresh",
        scopes: [draftScope],
      },
    ],
  };
  load.mockImplementation(() => settings);
  save.mockImplementation((s) => {
    settings = s;
  });
  permission = { read: true, write: true, delete: true, network: true, shell: false };
  db = new Database(":memory:");
  db.exec(
    "CREATE TABLE workspaces(id TEXT PRIMARY KEY); INSERT INTO workspaces VALUES('w');" +
      PERSONAL_APP_SCHEMA,
  );
  setupPersonalAppHandlers(
    db,
    () => {},
    async (id) => ({ id, name: "Work", path: "", createdAt: 0, permissions: permission }),
  );
  dispatch = register.mock.calls.at(-1)![1];
  const app = await invoke("save", { workspaceId: "w", definition });
  scope = { workspaceId: "w", appId: app.id };
  rowId = (await invoke("saveRow", { ...scope, values: { item: "Lamp" } })).id;
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});
describe("reviewed Personal Apps Gmail drafts", () => {
  it("removes abandoned edited payloads and revokes cancelled, superseded and expired confirmation IDs", async () => {
    const old = await invoke("prepareGmailDraft", args());
    const revised = await invoke("prepareGmailDraft", { ...args(), body: "replacement" });
    await expect(invoke("createGmailDraft", { ...scope, reviewId: old.reviewId })).rejects.toThrow(
      "not found",
    );
    const ref = { ...scope, rowId, actionId: "mail", reviewId: revised.reviewId };
    await invoke("discardGmailReview", ref);
    await invoke("discardGmailReview", ref);
    expect(await invoke("latestGmailReceipt", ref)).toBeNull();
    expect(db.prepare("SELECT count(*) AS n FROM personal_app_gmail_reviews").get()).toEqual({
      n: 0,
    });
    const expires = await invoke("prepareGmailDraft", args());
    db.prepare("UPDATE personal_app_gmail_reviews SET expires_at=0 WHERE id=?").run(
      expires.reviewId,
    );
    await expect(
      invoke("createGmailDraft", { ...scope, reviewId: expires.reviewId }),
    ).rejects.toThrow("expired");
    const fresh = await invoke("prepareGmailDraft", args());
    expect(fresh.reviewId).not.toBe(expires.reviewId);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses only the explicitly chosen mailbox, exact reviewed headers/body, one POST and durable local receipt", async () => {
    const review = await invoke("prepareGmailDraft", args());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(review.status).toBe("ready");
    fetchMock.mockImplementation(async (url, init) => {
      expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/two%40example.org/drafts");
      expect(init.headers.Authorization).toBe("Bearer two-token");
      const source = Buffer.from(JSON.parse(init.body).message.raw, "base64url").toString();
      expect(source).toContain("Subject: Edited subject\r\n");
      expect(source).toContain("To: customer@example.org\r\n");
      expect(Buffer.from(source.split("\r\n\r\n")[1], "base64").toString()).toBe(args().body);
      return response(200, { id: "draft44" });
    });
    const commit = { ...scope, reviewId: review.reviewId };
    const results = await Promise.all([
      invoke("createGmailDraft", commit),
      invoke("createGmailDraft", commit),
    ]);
    expect(results).toContainEqual({ status: "created", draftId: "draft44" });
    expect(await invoke("createGmailDraft", commit)).toEqual({
      status: "created",
      draftId: "draft44",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    settings = { enabled: false };
    permission.network = false;
    const saved = await invoke("latestGmailReceipt", { ...scope, rowId, actionId: "mail" });
    expect(saved).toMatchObject({
      status: "created",
      draftId: "draft44",
      accountEmail: chosen,
      subject: args().subject,
      body: args().body,
    });
  });

  it("refuses removed bindings, mismatched revisions, invalid headers, local-only actions, and denied destinations", async () => {
    await expect(
      invoke("prepareGmailDraft", { ...args(), subject: "Quarterly\r\nBcc: other@example.org" }),
    ).rejects.toThrow();
    await expect(invoke("prepareGmailDraft", { ...args(), to: "a@b.co,b@b.co" })).rejects.toThrow();
    await expect(invoke("prepareGmailDraft", { ...args(), actionId: "missing" })).rejects.toThrow(
      "does not declare",
    );
    await expect(invoke("prepareGmailDraft", { ...args(), rowRevision: 2 })).rejects.toThrow(
      "changed",
    );
    const review = await invoke("prepareGmailDraft", args());
    permission.allowedDomains = ["example.net"];
    await expect(
      invoke("createGmailDraft", { ...scope, reviewId: review.reviewId }),
    ).rejects.toThrow("does not allow");
    permission.allowedDomains = [];
    settings.accounts = settings.accounts!.slice(0, 1);
    await expect(
      invoke("createGmailDraft", { ...scope, reviewId: review.reviewId }),
    ).rejects.toThrow("Reconnect");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes a secondary account after a 401 while retaining unrelated concurrent settings edits and the active account", async () => {
    const review = await invoke("prepareGmailDraft", args());
    let calls = 0;
    fetchMock.mockImplementation(async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        expect(String(init.body)).toContain("refresh_token=two-refresh");
        settings = {
          ...settings,
          timeoutMs: 17000,
          accounts: [
            ...settings.accounts!,
            { email: "third@example.org", accessToken: "third", scopes: [draftScope] },
          ],
        };
        return response(200, { access_token: "two-new", expires_in: 3600, scope: draftScope });
      }
      expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/two%40example.org/drafts");
      calls++;
      expect(init.headers.Authorization).toBe(calls === 1 ? "Bearer two-token" : "Bearer two-new");
      return calls === 1
        ? response(401, { error: { message: "expired" } })
        : response(200, { id: "retried" });
    });
    expect(await invoke("createGmailDraft", { ...scope, reviewId: review.reviewId })).toEqual({
      status: "created",
      draftId: "retried",
    });
    expect(settings.activeAccountEmail).toBe(active);
    expect(settings.timeoutMs).toBe(17000);
    expect(settings.accounts!.map((a) => a.accessToken)).toEqual(["one-token", "two-new", "third"]);
  });

  it("does not reinstate a disconnected mailbox while its token is refreshing", async () => {
    const review = await invoke("prepareGmailDraft", args());
    fetchMock.mockImplementation(async (url) => {
      if (url.includes("oauth2.googleapis.com")) {
        settings = { ...settings, accounts: settings.accounts!.filter((a) => a.email !== chosen) };
        return response(200, { access_token: "late", expires_in: 3600 });
      }
      return response(401, { error: { message: "expired" } });
    });
    await expect(
      invoke("createGmailDraft", { ...scope, reviewId: review.reviewId }),
    ).rejects.toThrow("changed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(settings.accounts!.map((a) => a.email)).toEqual([active]);
  });

  it("blocks an unresolved or live dispatch; explicit local resolution opens a new review without replaying an old confirmation", async () => {
    const review = await invoke("prepareGmailDraft", args());
    let release!: () => void;
    let entered!: () => void;
    const reached = new Promise<void>((r) => {
      entered = r;
    });
    fetchMock.mockImplementation(
      () =>
        new Promise((_res, rej) => {
          entered();
          release = () => rej(new Error("lost response"));
        }),
    );
    const commit = { ...scope, reviewId: review.reviewId },
      ref = { ...commit, rowId, actionId: "mail" };
    const run = invoke("createGmailDraft", commit);
    await reached;
    expect(await invoke("latestGmailReceipt", ref)).toMatchObject({ status: "pending" });
    await expect(invoke("resolveGmailReceipt", { ...ref, outcome: "not_found" })).rejects.toThrow(
      "active",
    );
    release();
    expect(await run).toEqual({ status: "unknown" });
    expect(await invoke("prepareGmailDraft", { ...args(), subject: "Edited again" })).toMatchObject(
      { reviewId: review.reviewId, status: "unknown" },
    );
    const oldSettings = settings;
    settings = { enabled: false };
    permission.network = false;
    expect(await invoke("resolveGmailReceipt", { ...ref, outcome: "not_found" })).toMatchObject({
      status: "resolved",
      resolution: "not_found",
    });
    expect(await invoke("createGmailDraft", commit)).toEqual({
      status: "resolved",
      resolution: "not_found",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    settings = oldSettings;
    permission.network = true;
    const next = await invoke("prepareGmailDraft", args());
    expect(next.reviewId).not.toBe(review.reviewId);
    expect(next.status).toBe("ready");
    db.prepare(
      "UPDATE personal_app_gmail_reviews SET status='pending', owner_pid=?, owner_id=?, issued_at=? WHERE id=?",
    ).run(process.pid, "previous-desktop-instance", Date.now(), next.reviewId);
    expect(await invoke("latestGmailReceipt", { ...scope, rowId, actionId: "mail" })).toMatchObject(
      { status: "unknown" },
    );
    const found = await invoke("resolveGmailReceipt", {
      ...ref,
      reviewId: next.reviewId,
      outcome: "found",
    });
    expect(found).toMatchObject({ status: "resolved", resolution: "found" });
    expect(await invoke("prepareGmailDraft", args())).toMatchObject({
      reviewId: next.reviewId,
      status: "resolved",
      resolution: "found",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
