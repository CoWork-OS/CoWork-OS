import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
  ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED,
} from "../../../../shared/anthropic-subscription-token";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      new module.default(":memory:").close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const TOKEN = "sk-ant-oat01-fixture";

// A fake OS keychain that can change its key or go away.
const keychain = { key: "identity-a", available: true };
vi.mock("../../../utils/safe-storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../utils/safe-storage")>()),
  getSafeStorage: () => ({
    isEncryptionAvailable: () => keychain.available,
    encryptString: (plaintext: string) => Buffer.from(`${keychain.key}|${plaintext}`),
    decryptString: (ciphertext: Buffer) => {
      const [key, ...rest] = ciphertext.toString().split("|");
      if (key !== keychain.key) throw new Error("Error while decrypting the ciphertext");
      return rest.join("|");
    },
  }),
}));
const vault = vi.hoisted(() => ({ value: "" }));
vi.mock("../../../security/secret-references/resolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../security/secret-references/resolver")>()),
  resolveSecretValue: async (value?: string) => (value?.startsWith("op://") ? vault.value : value),
}));

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("Claude subscription tokens in provider settings", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let db: Database.Database;
  let Repository: typeof import("../../../database/SecureSettingsRepository").SecureSettingsRepository;
  let Factory: typeof import("../provider-factory").LLMProviderFactory;
  let logged: string[];

  const row = () =>
    db
      .prepare("SELECT encrypted_data, revision FROM secure_settings WHERE category = 'llm'")
      .get() as { encrypted_data: string; revision: number };
  const storedText = () => Buffer.from(row().encrypted_data.slice(3), "base64").toString();
  /** A new process: nothing cached, the row read again. */
  const restart = () => {
    const repository = new Repository(db);
    Factory.clearCache();
    return repository;
  };
  const seed = (settings: object) => {
    new Repository(db).save("llm", settings);
    return restart();
  };

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-subscription-token-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    keychain.key = "identity-a";
    keychain.available = true;
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE secure_settings (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL UNIQUE,
        encrypted_data TEXT NOT NULL,
        checksum TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    logged = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        logged.push(args.map(String).join(" "));
      });
    }
    vi.resetModules();
    Repository = (await import("../../../database/SecureSettingsRepository"))
      .SecureSettingsRepository;
    (Repository as unknown as { instance: unknown }).instance = null;
    Factory = (await import("../provider-factory")).LLMProviderFactory;
  });

  afterEach(() => {
    const output = logged.join("\n");
    vi.restoreAllMocks();
    db.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    expect(output).not.toContain("sk-ant-oat");
  });

  it.each([
    ["its own field", { subscriptionToken: TOKEN, authMethod: "subscription" }],
    ["the API key field", { apiKey: TOKEN, authMethod: "api_key" }],
  ])("deletes a lone token saved in %s and explains it at use", (_where, anthropic) => {
    seed({ providerType: "anthropic", modelKey: "opus-5-6", anthropic });

    expect(Factory.loadSettings()).toMatchObject({
      providerType: "anthropic",
      modelKey: "opus-5-6",
      anthropic: { legacySignInRemoved: true },
    });
    expect(storedText()).not.toContain("sk-ant-oat");
    expect(storedText()).not.toContain("authMethod");
    expect(Factory.getAvailableProviders().find(({ type }) => type === "anthropic")).toMatchObject({
      configured: false,
    });
    expect(() => Factory.createProvider()).toThrow(ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED);
    expect(logged.filter((line) => line.includes("Deleted a saved"))).toHaveLength(1);

    // The explanation survives a restart, which writes nothing more.
    const { revision } = row();
    restart();
    expect(() => Factory.createProvider()).toThrow(ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED);
    expect(row().revision).toBe(revision);

    Factory.saveSettings({
      ...Factory.loadSettings(),
      anthropic: { apiKey: "sk-ant-api-new", legacySignInRemoved: true },
    });
    const { anthropic: saved } = Factory.loadSettings();
    expect(saved?.apiKey).toBe("sk-ant-api-new");
    expect(saved).not.toHaveProperty("legacySignInRemoved");
  });

  it("keeps a valid API key and every other setting", () => {
    const kept = {
      providerType: "anthropic",
      modelKey: "opus-5-6",
      openai: { authMethod: "oauth", accessToken: "a", refreshToken: "r" },
    };
    seed({
      ...kept,
      anthropic: {
        apiKey: "sk-ant-api-key",
        subscriptionToken: TOKEN,
        authMethod: "subscription",
        reasoningEffort: "high",
      },
    });

    Factory.loadSettings();
    expect(JSON.parse(storedText().split("|").slice(1).join("|"))).toEqual({
      ...kept,
      anthropic: { apiKey: "sk-ant-api-key", reasoningEffort: "high" },
    });
    expect(() => Factory.createProvider()).not.toThrow();
  });

  it("does not write when there is nothing to remove", () => {
    seed({ providerType: "anthropic", anthropic: { apiKey: "sk-ant-api-key" } });
    const before = row();
    Factory.loadSettings();
    expect(row()).toEqual(before);
  });

  it("leaves a row it cannot decrypt untouched, and cleans it when the key is back", () => {
    seed({ providerType: "anthropic", anthropic: { apiKey: "k", subscriptionToken: TOKEN } });
    const before = row();

    keychain.key = "identity-b";
    restart();
    Factory.loadSettings();
    expect(row()).toEqual(before);

    keychain.key = "identity-a";
    keychain.available = false;
    restart();
    Factory.loadSettings();
    expect(row()).toEqual(before);

    keychain.available = true;
    restart();
    expect(Factory.loadSettings().anthropic).toMatchObject({ apiKey: "k" });
    expect(storedText()).not.toContain("sk-ant-oat");
  });

  it("does not use the token when the store refuses the write, and keeps the rest", () => {
    const repository = seed({
      providerType: "anthropic",
      anthropic: { subscriptionToken: TOKEN },
      openai: { apiKey: "openai-key" },
    });
    const before = row();
    vi.spyOn(repository, "refusesWrites").mockReturnValue(true);

    const settings = Factory.loadSettings();
    expect(JSON.stringify(settings)).not.toContain("sk-ant-oat");
    expect(settings.openai?.apiKey).toBe("openai-key");
    expect(row()).toEqual(before);
  });

  it("refuses to save a token for any provider and keeps the saved settings", () => {
    seed({ providerType: "anthropic", anthropic: { apiKey: "sk-ant-api-key" } });
    const before = row();
    for (const patch of [
      { anthropic: { apiKey: TOKEN } },
      { pi: { provider: "anthropic", apiKey: TOKEN } },
      { customProviders: { opencode: { apiKey: TOKEN } } },
    ]) {
      expect(() => Factory.saveSettings({ ...Factory.loadSettings(), ...patch })).toThrow(
        ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
      );
    }
    // Callers that edit the cached object in place do not leave the token behind.
    const cached = Factory.loadSettings();
    cached.anthropic = { apiKey: TOKEN };
    expect(() => Factory.saveSettings(cached)).toThrow(ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED);
    expect(Factory.loadSettings().anthropic).toMatchObject({ apiKey: "sk-ant-api-key" });
    expect(row()).toEqual(before);
  });

  it("cleans a legacy settings file while moving it into the encrypted store", () => {
    new Repository(db);
    fs.writeFileSync(
      path.join(tmpDir, "llm-settings.json"),
      JSON.stringify({
        providerType: "anthropic",
        anthropic: { apiKey: "sk-ant-api-key", subscriptionToken: TOKEN },
      }),
    );
    Factory.initialize();
    expect(storedText()).toContain("sk-ant-api-key");
    expect(storedText()).not.toContain("sk-ant-oat");
  });

  it("refuses a token read from a password manager, for a request and the model list", async () => {
    vault.value = TOKEN;
    seed({ providerType: "anthropic", anthropic: { apiKey: "op://Private/Claude/key" } });

    await expect(
      Factory.createProvider().createMessage({ model: "m", maxTokens: 1, messages: [] } as never),
    ).rejects.toThrow(ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED);
    await expect(Factory.getAnthropicModels()).rejects.toThrow(
      ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED,
    );
  });

  it.each([
    ["anthropic", { anthropicApiKey: TOKEN }],
    ["pi", { piProvider: "anthropic", piApiKey: TOKEN }],
    ["azure-anthropic", { azureAnthropicApiKey: TOKEN }],
    ["openrouter", { openrouterApiKey: TOKEN }],
    [
      "openai-compatible",
      { openaiCompatibleApiKey: TOKEN, openaiCompatibleBaseUrl: "https://api.anthropic.com/v1" },
    ],
    ["opencode", { providerApiKey: TOKEN, providerBaseUrl: "https://api.anthropic.com/v1" }],
  ])("refuses a token when testing the %s provider", async (type, config) => {
    await expect(
      Factory.testProvider({ type, model: "claude-opus-5-6", ...config } as never),
    ).resolves.toEqual({ success: false, error: ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED });
  });
});
