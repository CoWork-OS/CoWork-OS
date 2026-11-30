import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { ToolRegistry } from "../registry";
import {
  ProtectedCredentialService,
  type ProtectedCredentialStoreLike,
} from "../../../security/protected-credential-service";
import { evaluateToolAvailability } from "../../tool-policy-engine";
import { hasCredentialIntent } from "../../credential-tool-intent";
import { evaluateMontyToolPolicy } from "../../../security/monty-tool-policy";

function createService() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE protected_credential_requests (
      id TEXT PRIMARY KEY, task_id TEXT, name TEXT NOT NULL,
      destination_allowlist_json TEXT NOT NULL, status TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      resolved_at INTEGER, credential_id TEXT
    );
    CREATE TABLE protected_credential_audit (
      id TEXT PRIMARY KEY, request_id TEXT, credential_id TEXT, action TEXT NOT NULL,
      destination TEXT, created_at INTEGER NOT NULL
    );
  `);
  let value: Any;
  const store: ProtectedCredentialStoreLike = {
    load: () => value,
    save: (_category, settings) => {
      value = settings;
    },
  };
  return new ProtectedCredentialService(db, store);
}

function setup(card: (target: Any, service: ProtectedCredentialService) => Promise<string>) {
  const service = createService();
  const requestProtectedCredentialCard = vi.fn((_taskId: string, target: Any) =>
    card(target, service),
  );
  const registry = Object.create(ToolRegistry.prototype) as Any;
  Object.assign(registry, {
    taskId: "task-1",
    protectedCredentialService: service,
    daemon: { requestProtectedCredentialCard },
  });
  const call = (input: Any) => registry.requestProtectedCredential(input, {});
  return { registry, service, call, requestProtectedCredentialCard };
}

describe("request_protected_credential", () => {
  it("returns a secret already saved for the hosts at once, as an id and never a value", async () => {
    const { service, call, requestProtectedCredentialCard } = setup(async () => "declined");
    const saved = service.addCredential({
      name: "GitHub token",
      value: "ghp_secret",
      destinationAllowlist: ["api.github.com"],
    });
    const result = await call({ name: "GitHub token", destinationAllowlist: ["api.github.com"] });
    expect(result).toMatchObject({
      status: "available",
      credentials: [
        { credentialId: saved.id, name: "GitHub token", destinations: ["api.github.com"] },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("ghp_secret");
    expect(requestProtectedCredentialCard).not.toHaveBeenCalled();
  });

  it("asks with the card and returns the saved secret's id", async () => {
    const { call, requestProtectedCredentialCard } = setup(async (target, service) => {
      // The person saves it from the card: the vault request is fulfilled.
      service.fulfillRequest(target.requestId, "sk_live_secret");
      return "saved";
    });
    const result = await call({ name: "Stripe key", destinationAllowlist: ["api.stripe.com"] });
    expect(requestProtectedCredentialCard).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ name: "Stripe key", destinations: ["api.stripe.com"] }),
      undefined,
    );
    expect(result).toMatchObject({
      status: "saved",
      credentials: [{ name: "Stripe key", destinations: ["api.stripe.com"] }],
    });
    expect(JSON.stringify(result)).not.toContain("sk_live_secret");
  });

  it("doesn't count a card answered without a fulfilled request as saved", async () => {
    const { service, call } = setup(async () => "saved");
    const result = await call({ name: "Key", destinationAllowlist: ["api.example.com"] });
    expect(result.status).toBe("declined");
    expect(service.listRequests({ includeResolved: true })[0].status).toBe("denied");
  });

  it("goes on without it when declined, and doesn't ask again for the same hosts", async () => {
    const { call, requestProtectedCredentialCard } = setup(async () => "declined");
    expect((await call({ name: "Key", destinationAllowlist: ["api.example.com"] })).status).toBe(
      "declined",
    );
    expect(
      (await call({ name: "Key 2", destinationAllowlist: ["https://API.example.com/x"] })).status,
    ).toBe("declined");
    expect(requestProtectedCredentialCard).toHaveBeenCalledTimes(1);
  });

  it("points to Settings where no one can be asked, and doesn't keep opening requests", async () => {
    const { call, service, requestProtectedCredentialCard } = setup(async () => "unavailable");
    const result = await call({ name: "Key", destinationAllowlist: ["api.example.com"] });
    expect(result.status).toBe("unavailable");
    expect(result.note).toContain("Settings > Secrets");
    await call({ name: "Key", destinationAllowlist: ["https://api.example.com/"] });
    expect(requestProtectedCredentialCard).toHaveBeenCalledTimes(1);
    expect(service.listRequests()).toEqual([]);
  });

  it("doesn't take a call that ended as the person's answer", async () => {
    const controller = new AbortController();
    const { registry, requestProtectedCredentialCard } = setup(async () => {
      controller.abort();
      return "declined";
    });
    const input = { name: "Key", destinationAllowlist: ["api.example.com"] };
    await registry.requestProtectedCredential(input, { signal: controller.signal });
    await registry.requestProtectedCredential(input, {});
    expect(requestProtectedCredentialCard).toHaveBeenCalledTimes(2);
  });

  it("shows at most three cards in a task", async () => {
    const { call, requestProtectedCredentialCard } = setup(async () => "declined");
    for (const host of ["a.example", "b.example", "c.example", "d.example"]) {
      await call({ name: "Key", destinationAllowlist: [host] });
    }
    expect(requestProtectedCredentialCard).toHaveBeenCalledTimes(3);
  });

  it("refuses wildcards and empty host lists", async () => {
    const { call } = setup(async () => "saved");
    await expect(call({ name: "Key", destinationAllowlist: ["*"] })).rejects.toThrow();
    await expect(call({ name: "Key", destinationAllowlist: [] })).rejects.toThrow();
  });
});

describe("request_protected_credential policy", () => {
  it("is offered to tasks that call an API or need a key or token", () => {
    for (const text of [
      "Call the GitHub API and list my open issues",
      "Use my Stripe API key to fetch the last invoices",
      "Post it with a bearer token",
    ]) {
      expect(hasCredentialIntent(text)).toBe(true);
    }
    expect(hasCredentialIntent("Summarise this document")).toBe(false);
    const ctx = {
      taskText: "Summarise this document",
      taskDomain: "general" as const,
      taskIntent: "execution" as const,
      executionMode: "execute" as const,
      requiredTools: undefined,
      recentlyUsedTools: undefined,
    };
    expect(evaluateToolAvailability("request_protected_credential", ctx).decision).toBe("defer");
    expect(
      evaluateToolAvailability("request_protected_credential", {
        ...ctx,
        taskText: "Call the Linear API",
      }).decision,
    ).toBe("allow");
  });

  it("passes the tool policy: the card is the person's consent", async () => {
    const decision = await evaluateMontyToolPolicy({
      workspace: {} as Any,
      toolName: "request_protected_credential",
      toolInput: {},
    });
    expect(decision.decision).toBe("pass");
  });
});
