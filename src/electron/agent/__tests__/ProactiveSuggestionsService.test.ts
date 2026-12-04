import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const memoryCapture = vi.fn();
const memorySearch = vi.fn();
const repoLoad = vi.fn();
const repoSave = vi.fn();
const gate = vi.hoisted(() => ({ enabled: true, strict: false }));
const profile = vi.hoisted(() => ({ db: null as import("better-sqlite3").Database | null }));

vi.mock("../../memory/MemoryService", () => ({
  MemoryService: {
    getDatabase: () => profile.db,
    search: (...args: unknown[]) => memorySearch(...args),
    searchByContentMarker: (...args: unknown[]) => memorySearch(...args),
    capture: (...args: unknown[]) => memoryCapture(...args),
    getRecent: vi.fn(() => []),
    prepareDerivedRecord: vi.fn(async (_workspaceId: string, content: string) =>
      gate.enabled ? { content, isPrivate: gate.strict } : null,
    ),
  },
}));

vi.mock("../../memory/UserProfileService", () => ({
  UserProfileService: {
    getProfile: vi.fn(() => ({ facts: [] })),
  },
}));

vi.mock("../../knowledge-graph/KnowledgeGraphService", () => ({
  KnowledgeGraphService: {
    isInitialized: vi.fn(() => false),
    search: vi.fn(() => []),
    getObservations: vi.fn(() => []),
  },
}));

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: vi.fn(() => true),
    getInstance: vi.fn(() => ({
      load: (...args: unknown[]) => repoLoad(...args),
      save: (...args: unknown[]) => repoSave(...args),
    })),
  },
}));

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

/** Store a suggestion row directly, as an earlier run (or the archive migration) left it. */
function seedSuggestion(workspaceId: string, id: string, title: string, createdAt = Date.now()) {
  profile
    .db!.prepare(
      `INSERT INTO suggestions (id, workspace_id, type, title, description, confidence, payload,
         status, is_private, created_at, expires_at, updated_at)
       VALUES (?, ?, 'follow_up', ?, ?, 0.6, ?, 'active', 0, ?, ?, ?)`,
    )
    .run(
      id,
      workspaceId,
      title,
      `${title} description`,
      JSON.stringify({
        id,
        type: "follow_up",
        title,
        description: `${title} description`,
        confidence: 0.6,
      }),
      createdAt,
      createdAt + SEVEN_DAYS,
      createdAt,
    );
}

/** Let the fire-and-forget feedback write settle. */
async function flush() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe("ProactiveSuggestionsService", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T15:00:00Z"));
    profile.db = new Database(":memory:");
    const { ensureSuggestionsSchema } = await import("../../memory/suggestions-sql");
    ensureSuggestionsSchema(profile.db);
    gate.enabled = true;
    gate.strict = false;
    memorySearch.mockReset();
    memoryCapture.mockReset();
    repoLoad.mockReset();
    repoSave.mockReset();
    repoLoad.mockReturnValue({
      dismissed: [],
      actedOn: [],
      surfacedAt: {},
      telemetryEvents: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    profile.db?.close();
    profile.db = null;
  });

  it("records surface and dismiss telemetry for visible suggestions", async () => {
    seedSuggestion("ws-1", "s1", "Write tests");
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    const suggestions = await ProactiveSuggestionsService.listActive("ws-1");
    expect(suggestions).toHaveLength(1);

    const savedAfterSurface = repoSave.mock.calls.at(-1)?.[1];
    expect(
      savedAfterSurface.telemetryEvents.some(
        (event: { type: string }) => event.type === "surfaced",
      ),
    ).toBe(true);

    await ProactiveSuggestionsService.dismiss("ws-1", "s1");
    expect(profile.db!.prepare("SELECT status FROM suggestions WHERE id = 's1'").get()).toEqual({
      status: "dismissed",
    });
    expect(await ProactiveSuggestionsService.listActive("ws-1")).toEqual([]);
    const savedAfterDismiss = repoSave.mock.calls.at(-1)?.[1];
    expect(
      savedAfterDismiss.telemetryEvents.some(
        (event: { type: string; suggestionId: string }) =>
          event.type === "dismissed" && event.suggestionId === "s1",
      ),
    ).toBe(true);
  });

  it("keeps one thumbs rating per suggestion, returns it with the suggestion, and takes it back", async () => {
    seedSuggestion("ws-1", "s-rate", "Write tests");
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    expect(await ProactiveSuggestionsService.rate("ws-1", "s-rate", "up")).toBe(true);
    expect(await ProactiveSuggestionsService.rate("ws-1", "s-rate", "down")).toBe(true);
    const saved = repoSave.mock.calls.at(-1)?.[1];
    expect(Object.keys(saved.ratedSuggestions)).toEqual(["s-rate"]);
    expect(saved.ratedSuggestions["s-rate"]).toMatchObject({
      rating: "down",
      classKey: "ws-1::follow_up",
    });
    const [rated] = await ProactiveSuggestionsService.listActive("ws-1");
    expect(rated.userRating).toBe("down");
    // Rating neither hides nor starts it.
    expect(rated.id).toBe("s-rate");

    expect(await ProactiveSuggestionsService.rate("ws-1", "s-rate", null)).toBe(true);
    expect(repoSave.mock.calls.at(-1)?.[1].ratedSuggestions).toEqual({});
    const [cleared] = await ProactiveSuggestionsService.listActive("ws-1");
    expect(cleared.userRating).toBeUndefined();
  });

  it("refuses a rating for a suggestion it can't find", async () => {
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");
    expect(await ProactiveSuggestionsService.rate("ws-1", "missing", "up")).toBe(false);
    expect(repoSave).not.toHaveBeenCalled();
  });

  it("ranks suggestions of a kind the user rated down below the rest", async () => {
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");
    const service = ProactiveSuggestionsService as unknown as {
      getFeedbackAdjustment: (workspaceId: string, suggestion: object) => number;
    };
    seedSuggestion("ws-1", "s-a", "First");
    seedSuggestion("ws-1", "s-b", "Second");
    const followUp = { id: "s-new", type: "follow_up", title: "Another follow-up" };
    expect(service.getFeedbackAdjustment("ws-1", followUp)).toBe(0);

    await ProactiveSuggestionsService.rate("ws-1", "s-a", "down");
    await ProactiveSuggestionsService.rate("ws-1", "s-b", "down");
    expect(service.getFeedbackAdjustment("ws-1", followUp)).toBeCloseTo(-0.16);
    // Another kind, and the same kind in another workspace, are untouched.
    expect(service.getFeedbackAdjustment("ws-1", { ...followUp, type: "insight" })).toBe(0);
    expect(service.getFeedbackAdjustment("ws-2", followUp)).toBe(0);
  });

  it("defers low-signal suggestions from interactive surfaces but keeps them for briefings", async () => {
    seedSuggestion("ws-1", "s2", "Review backlog");
    // The service buckets telemetry by local hour (Date#getHours), so derive the fixture hours
    // from the pinned clock in the same zone: dismissals now, acts six hours away.
    const nowHour = new Date().getHours();
    const actedHour = (nowHour + 18) % 24;
    repoLoad.mockReturnValue({
      dismissed: [],
      actedOn: [],
      surfacedAt: {},
      telemetryEvents: [
        { workspaceId: "ws-1", suggestionId: "old-1", type: "acted_on", at: 1, hour: actedHour },
        { workspaceId: "ws-1", suggestionId: "old-2", type: "acted_on", at: 2, hour: actedHour },
        { workspaceId: "ws-1", suggestionId: "old-3", type: "acted_on", at: 3, hour: actedHour },
        { workspaceId: "ws-1", suggestionId: "old-4", type: "dismissed", at: 4, hour: nowHour },
        { workspaceId: "ws-1", suggestionId: "old-5", type: "dismissed", at: 5, hour: nowHour },
        { workspaceId: "ws-1", suggestionId: "old-6", type: "dismissed", at: 6, hour: nowHour },
      ],
    });

    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    expect(await ProactiveSuggestionsService.listActive("ws-1")).toHaveLength(0);
    expect(await ProactiveSuggestionsService.getTopForBriefing("ws-1", 3)).toHaveLength(1);
  });

  it("stores and parses companion suggestion metadata", async () => {
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    const created = await ProactiveSuggestionsService.createCompanionSuggestion("ws-1", {
      title: "Companion summary",
      description: "Cross-workspace pressure detected.",
      confidence: 0.88,
      suggestionClass: "cross_workspace",
      urgency: "medium",
      learningSignalIds: ["sig-1", "sig-2"],
      workspaceScope: "all",
      sourceSignals: ["focus-1", "due-1"],
      recommendedDelivery: "inbox",
      companionStyle: "email",
    });

    expect(created).toMatchObject({
      title: "Companion summary",
      workspaceScope: "all",
      recommendedDelivery: "inbox",
      companionStyle: "email",
      suggestionClass: "cross_workspace",
    });
    // Stored in the suggestions table, never in the memory archive.
    expect(memoryCapture).not.toHaveBeenCalled();
    const row = profile.db!.prepare("SELECT * FROM suggestions").get() as Record<string, unknown>;
    expect(row).toMatchObject({
      workspace_id: "ws-1",
      title: "Companion summary",
      status: "active",
    });
    expect(JSON.parse(row.payload as string)).toMatchObject({ workspaceScope: "all" });
    const [listed] = await ProactiveSuggestionsService.listActive("ws-1", {
      includeDeferred: true,
      recordSurface: false,
    });
    expect(listed).toMatchObject({
      id: created!.id,
      workspaceScope: "all",
      recommendedDelivery: "inbox",
      companionStyle: "email",
      sourceSignals: expect.arrayContaining(["focus-1", "due-1"]),
    });
  });

  it("records feedback in suggestion_feedback and acted-on status on the row", async () => {
    seedSuggestion("ws-1", "s3", "Draft the launch email");
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    await ProactiveSuggestionsService.actOn("ws-1", "s3");
    await flush();
    expect(memoryCapture).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(profile.db!.prepare("SELECT COUNT(*) AS n FROM suggestion_feedback").get()).toEqual({
        n: 1,
      }),
    );
    expect(profile.db!.prepare("SELECT status FROM suggestions WHERE id = 's3'").get()).toEqual({
      status: "acted_on",
    });
    expect(
      profile.db!.prepare("SELECT suggestion_id, action, title FROM suggestion_feedback").all(),
    ).toEqual([{ suggestion_id: "s3", action: "acted_on", title: "Draft the launch email" }]);
    const { getProactiveSuggestionStore } = await import("../../memory/ProactiveSuggestionStore");
    expect(await (await getProactiveSuggestionStore())!.countFeedback("ws-1", "acted_on", 2)).toBe(
      1,
    );
  });

  it("keeps a follow-up as a commitment due a day later, and records it as acted on", async () => {
    seedSuggestion("ws-1", "s4", "Send Dana the Q3 proposal");
    const remember = vi.fn(async () => true);
    vi.doMock("../../memory/RelationshipMemoryService", () => ({
      RelationshipMemoryService: { rememberUserCommitment: remember },
    }));
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");
    const now = Date.now();

    expect(await ProactiveSuggestionsService.addAsCommitment("ws-1", "missing", now)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await ProactiveSuggestionsService.addAsCommitment("ws-1", "s4", now)).toEqual({
      ok: true,
    });
    expect(remember).toHaveBeenCalledWith({
      text: "Send Dana the Q3 proposal",
      dueAt: now + 24 * 60 * 60 * 1000,
      suggestionId: "s4",
    });
    expect(profile.db!.prepare("SELECT status FROM suggestions WHERE id = 's4'").get()).toEqual({
      status: "acted_on",
    });

    // Not saved: the suggestion stays open.
    seedSuggestion("ws-1", "s5", "Call the venue");
    remember.mockResolvedValueOnce(false);
    expect(await ProactiveSuggestionsService.addAsCommitment("ws-1", "s5", now)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(profile.db!.prepare("SELECT status FROM suggestions WHERE id = 's5'").get()).toEqual({
      status: "active",
    });
    vi.doUnmock("../../memory/RelationshipMemoryService");
  });

  it("reads a suggestion for a card action only while it is still shown", async () => {
    seedSuggestion("ws-1", "s6", "Block focus time for the deck");
    seedSuggestion("ws-1", "s7", "Old idea", Date.now() - 2 * SEVEN_DAYS);
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    expect((await ProactiveSuggestionsService.getActive("ws-1", "s6"))?.title).toBe(
      "Block focus time for the deck",
    );
    expect(await ProactiveSuggestionsService.getActive("ws-1", "missing")).toBeNull();
    expect(await ProactiveSuggestionsService.getActive("ws-1", "s7")).toBeNull();
    await ProactiveSuggestionsService.actOn("ws-1", "s6");
    expect(await ProactiveSuggestionsService.getActive("ws-1", "s6")).toBeNull();
    // The stored status counts too, not only the ids this run remembers.
    seedSuggestion("ws-1", "s8", "Plan the offsite");
    profile.db!.prepare("UPDATE suggestions SET status = 'dismissed' WHERE id = 's8'").run();
    expect(await ProactiveSuggestionsService.getActive("ws-1", "s8")).toBeNull();
  });

  it("stores nothing when memory settings do not allow it", async () => {
    gate.enabled = false;
    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");
    expect(
      await ProactiveSuggestionsService.createCompanionSuggestion("ws-1", {
        title: "Should not persist",
        description: "x",
        confidence: 0.9,
      }),
    ).toBeNull();
    expect(profile.db!.prepare("SELECT COUNT(*) AS n FROM suggestions").get()).toEqual({ n: 0 });
  });

  it("aggregates briefing suggestions across multiple workspaces when requested", async () => {
    seedSuggestion("ws-1", "s1", "Workspace one");
    seedSuggestion("ws-2", "s2", "Workspace two");

    const { ProactiveSuggestionsService } = await import("../ProactiveSuggestionsService");

    const suggestions = await ProactiveSuggestionsService.getTopForBriefingForWorkspaces(
      "all",
      ["ws-1", "ws-2"],
      10,
    );

    expect(suggestions.map((s) => s.title).sort()).toEqual(["Workspace one", "Workspace two"]);
    expect(suggestions.map((s) => s.workspaceId).sort()).toEqual(["ws-1", "ws-2"]);
  });
});
