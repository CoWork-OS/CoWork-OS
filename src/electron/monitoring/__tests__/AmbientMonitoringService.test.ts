import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const watchMock = vi.fn();
const execFileMock = vi.fn();
const googleCalendarRequestMock = vi.fn();
const loadGoogleSettingsMock = vi.fn(() => ({ enabled: false }));

vi.mock("chokidar", () => ({
  default: {
    watch: (...args: unknown[]) => watchMock(...args),
  },
}));

vi.mock("child_process", () => ({
  execFile: (...args: unknown[]) => execFileMock(...args),
}));

vi.mock("../../settings/google-workspace-manager", () => ({
  GoogleWorkspaceSettingsManager: {
    loadSettings: () => loadGoogleSettingsMock(),
  },
}));

vi.mock("../../utils/google-calendar-api", () => ({
  googleCalendarRequest: (...args: unknown[]) => googleCalendarRequestMock(...args),
}));

describe("AmbientMonitoringService", () => {
  function createWorkspaceDir(name: string, entries: string[] = ["src"]): string {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), `cowork-ambient-${name}-`));
    for (const entry of entries) {
      const fullPath = path.join(baseDir, entry);
      if (path.extname(entry)) {
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, "test", "utf8");
      } else {
        fs.mkdirSync(fullPath, { recursive: true });
      }
    }
    return baseDir;
  }

  beforeEach(() => {
    vi.resetModules();
    watchMock.mockReset();
    execFileMock.mockReset();
    googleCalendarRequestMock.mockReset();
    loadGoogleSettingsMock.mockReset();
    loadGoogleSettingsMock.mockReturnValue({ enabled: false });
  });

  describe("file changes", () => {
    async function watch() {
      const handlers = new Map<string, (filePath: string) => void>();
      watchMock.mockReturnValue({
        on: vi.fn((event: string, handler: (filePath: string) => void) => {
          handlers.set(event, handler);
        }),
        close: vi.fn().mockResolvedValue(undefined),
      });
      execFileMock.mockImplementation(
        (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
          cb(null, { stdout: "" }),
      );
      const deps = {
        recordActivity: vi.fn(),
        emitTriggers: vi.fn(),
        recheckSources: vi.fn(),
        wakeHeartbeats: vi.fn(),
        captureAwarenessEvent: vi.fn(),
      };
      const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
      const workspacePath = createWorkspaceDir("file-change");
      const service = new AmbientMonitoringService({
        listWorkspaces: () => [{ workspaceId: "ws-1", workspacePath, name: "Workspace" }],
        getDefaultWorkspaceId: () => "ws-1",
        ...deps,
      });
      await service.start();
      const happen = (event: "add" | "change" | "unlink", relPath: string) =>
        handlers.get(event)?.(path.join(workspacePath, relPath));
      return { service, deps, happen, workspacePath };
    }

    it("lists a single change with its path everywhere", async () => {
      const { service, deps, happen, workspacePath } = await watch();
      happen("change", "src/app.ts");
      await service.stop();

      expect(deps.recordActivity.mock.calls).toEqual([
        [
          {
            workspaceId: "ws-1",
            activityType: "file_modified",
            title: "Workspace file modified",
            description: "src/app.ts",
            metadata: { path: "src/app.ts" },
          },
        ],
      ]);
      expect(deps.emitTriggers.mock.calls).toEqual([
        [
          [
            {
              source: "file_change",
              timestamp: expect.any(Number),
              fields: { workspaceId: "ws-1", path: "src/app.ts", eventType: "file_modified" },
            },
          ],
        ],
      ]);
      expect(deps.recheckSources).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        workspacePath,
        paths: ["src/app.ts"],
      });
      expect(deps.captureAwarenessEvent).toHaveBeenCalledWith(
        expect.objectContaining({ title: "File modified", summary: "src/app.ts" }),
      );
      expect(deps.wakeHeartbeats).toHaveBeenCalledWith({
        text: "Workspace file change detected in Workspace: file_modified src/app.ts",
        mode: "next-heartbeat",
        workspaceId: "ws-1",
        category: "file_change",
      });
    });

    it("lists a few files one by one, with a single wake", async () => {
      const { service, deps, happen } = await watch();
      for (let i = 0; i < 5; i += 1) happen("change", `src/${i}.ts`);
      await service.stop();
      expect(deps.recordActivity).toHaveBeenCalledTimes(5);
      expect(deps.wakeHeartbeats).toHaveBeenCalledTimes(1);
    });

    it("records a burst once, and still gives rules and memories every path", async () => {
      const { service, deps, happen } = await watch();
      for (let i = 0; i < 3_000; i += 1) happen("change", `src/${i}.ts`);
      await service.stop();

      expect(deps.recordActivity).toHaveBeenCalledTimes(1);
      expect(deps.recordActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          activityType: "file_modified",
          title: "3,000 workspace files modified",
          description: "3,000 modified in src",
          metadata: expect.objectContaining({ count: 3_000, modified: 3_000 }),
        }),
      );
      expect(deps.recordActivity.mock.calls[0][0].metadata.paths).toHaveLength(20);
      expect(deps.wakeHeartbeats).toHaveBeenCalledTimes(1);
      expect(deps.captureAwarenessEvent).toHaveBeenCalledTimes(1);
      expect(deps.emitTriggers).toHaveBeenCalledTimes(1);
      expect(deps.emitTriggers.mock.calls[0][0]).toHaveLength(3_000);
      expect(deps.recheckSources).toHaveBeenCalledTimes(1);
      expect(deps.recheckSources.mock.calls[0][0].paths).toHaveLength(3_000);
    });

    it("tells only the rules about a file that came and went", async () => {
      const { service, deps, happen } = await watch();
      happen("add", "src/app.ts.tmp");
      happen("unlink", "src/app.ts.tmp");
      await service.stop();
      expect(deps.emitTriggers.mock.calls[0][0]).toHaveLength(2);
      expect(deps.recordActivity).not.toHaveBeenCalled();
      expect(deps.recheckSources).not.toHaveBeenCalled();
      expect(deps.wakeHeartbeats).not.toHaveBeenCalled();
    });
  });

  it("emits git drift signals when the repository snapshot changes", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(
      (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
        cb(null, { stdout: "" }),
    );
    execFileMock
      .mockImplementationOnce(
        (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
          cb(null, { stdout: "## main\n" }),
      )
      .mockImplementationOnce(
        (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
          cb(null, { stdout: "## main\n M src/app.ts\n" }),
      );

    const recordActivity = vi.fn();
    const emitTriggers = vi.fn();
    const wakeHeartbeats = vi.fn();
    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const workspacePath = createWorkspaceDir("git-poll");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [{ workspaceId: "ws-1", workspacePath, name: "Workspace" }],
      getDefaultWorkspaceId: () => "ws-1",
      recordActivity,
      emitTriggers,
      recheckSources: vi.fn(),
      wakeHeartbeats,
    });

    await (service as unknown as { pollGit: () => Promise<void> }).pollGit();
    await (service as unknown as { pollGit: () => Promise<void> }).pollGit();

    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        activityType: "info",
        title: "Git workspace state changed",
      }),
    );
    expect(emitTriggers).toHaveBeenCalledWith([
      expect.objectContaining({
        source: "connector_event",
      }),
    ]);
    expect(wakeHeartbeats).toHaveBeenCalled();
  });

  it("does not block startup on initial external probes", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(() => {
      // Simulate a slow git or calendar process. start() should still resolve.
    });

    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const workspacePath = createWorkspaceDir("slow-probes");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [{ workspaceId: "ws-1", workspacePath, name: "Workspace" }],
      getDefaultWorkspaceId: () => "ws-1",
      recordActivity: vi.fn(),
      emitTriggers: vi.fn(),
      recheckSources: vi.fn(),
      wakeHeartbeats: vi.fn(),
    });

    await expect(
      Promise.race([
        service.start().then(() => "started"),
        new Promise((resolve) => setTimeout(() => resolve("timed-out"), 25)),
      ]),
    ).resolves.toBe("started");

    await service.stop();
  });

  it("emits calendar signals when connected calendars change", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(
      (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
        cb(null, { stdout: "" }),
    );
    loadGoogleSettingsMock.mockReturnValue({ enabled: true });
    googleCalendarRequestMock
      .mockResolvedValueOnce({ data: { items: [{ id: "1", summary: "Standup" }] } })
      .mockResolvedValueOnce({ data: { items: [{ id: "2", summary: "Retro" }] } });

    const recordActivity = vi.fn();
    const emitTriggers = vi.fn();
    const wakeHeartbeats = vi.fn();
    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const workspacePath = createWorkspaceDir("calendar");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [{ workspaceId: "ws-1", workspacePath, name: "Workspace" }],
      getDefaultWorkspaceId: () => "ws-1",
      recordActivity,
      emitTriggers,
      recheckSources: vi.fn(),
      wakeHeartbeats,
    });

    await service.start();
    await (service as unknown as { pollCalendars: () => Promise<void> }).pollCalendars();

    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Calendar events changed",
      }),
    );
    expect(emitTriggers).toHaveBeenCalledWith([
      expect.objectContaining({
        source: "connector_event",
      }),
    ]);
    expect(wakeHeartbeats).toHaveBeenCalled();
    await service.stop();
  });

  it("skips broad remembered roots and only watches eligible workspaces", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(
      (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
        cb(null, { stdout: "" }),
    );

    const log = vi.fn();
    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const projectPath = createWorkspaceDir("eligible-project");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [
        {
          workspaceId: "downloads",
          workspacePath: path.join(os.homedir(), "Downloads"),
          name: "Downloads",
        },
        {
          workspaceId: "desktop",
          workspacePath: path.join(os.homedir(), "Desktop"),
          name: "Desktop",
        },
        { workspaceId: "project", workspacePath: projectPath, name: "Project" },
      ],
      getDefaultWorkspaceId: () => "project",
      recordActivity: vi.fn(),
      emitTriggers: vi.fn(),
      recheckSources: vi.fn(),
      wakeHeartbeats: vi.fn(),
      log,
    });

    await service.start();

    expect(watchMock).toHaveBeenCalledTimes(1);
    expect(watchMock).toHaveBeenCalledWith(
      [path.join(projectPath, "src")],
      expect.objectContaining({ ignoreInitial: true }),
    );
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Skipped 2 broad workspace root(s)"));

    await service.stop();
  });

  it("deduplicates repeated blocked-root skip logging into one summary", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(
      (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
        cb(null, { stdout: "" }),
    );

    const log = vi.fn();
    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [
        { workspaceId: "downloads-1", workspacePath: path.join(os.homedir(), "Downloads") },
        { workspaceId: "downloads-2", workspacePath: path.join(os.homedir(), "Downloads") },
        { workspaceId: "home", workspacePath: os.homedir() },
      ],
      getDefaultWorkspaceId: () => undefined,
      recordActivity: vi.fn(),
      emitTriggers: vi.fn(),
      recheckSources: vi.fn(),
      wakeHeartbeats: vi.fn(),
      log,
    });

    await service.start();
    await (service as unknown as { pollGit: () => Promise<void> }).pollGit();

    const messages = log.mock.calls.map((call) => String(call[0]));
    expect(
      messages.filter((message) => message.includes("Skipped 2 broad workspace root(s)")),
    ).toHaveLength(1);
    expect(messages.some((message) => message.includes("Downloads"))).toBe(true);
    expect(messages.some((message) => message.includes(os.homedir()))).toBe(true);

    await service.stop();
  });

  it("summarizes root-level watch skips with no project markers", async () => {
    watchMock.mockReturnValue({
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    });
    execFileMock.mockImplementation(
      (_cmd, _args, _opts, cb: (err: null, result: { stdout: string }) => void) =>
        cb(null, { stdout: "" }),
    );

    const log = vi.fn();
    const emptyWorkspace = createWorkspaceDir("empty-workspace", []);
    const { AmbientMonitoringService } = await import("../AmbientMonitoringService");
    const service = new AmbientMonitoringService({
      listWorkspaces: () => [
        { workspaceId: "empty", workspacePath: emptyWorkspace, name: "Empty" },
      ],
      getDefaultWorkspaceId: () => "empty",
      recordActivity: vi.fn(),
      emitTriggers: vi.fn(),
      recheckSources: vi.fn(),
      wakeHeartbeats: vi.fn(),
      log,
    });

    await service.start();

    expect(watchMock).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("Skipped 1 root-level workspace watch(es) with no project markers"),
    );

    await service.stop();
  });
});
