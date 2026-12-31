import { beforeEach, describe, expect, it, vi } from "vitest";
import { GITHUB_WORK_CHANNELS as names } from "../../../shared/github-work";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupGitHubWorkHandlers } from "../github-work-handlers";

const { handlers, owner, reader } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  owner: vi.fn(),
  reader: { projects: vi.fn(), read: vi.fn() },
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../git/github-work", () => ({
  GitHubWorkReader: class {
    constructor() {
      return reader;
    }
  },
}));

const send = (name: string, data?: unknown) => handlers.get(name)!({ sender: { id: 5 } }, data);

describe("GitHub work IPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    setupGitHubWorkHandlers({
      workspaces: async () => [],
      sessions: async () => [],
      isOwner: owner,
    });
  });

  it("answers only the owner's own window", async () => {
    owner.mockReturnValue(false);
    for (const name of Object.values(names)) {
      await expect(send(name, {})).rejects.toThrow("desktop app");
      expect(GUEST_IPC_ALLOWLIST.has(name)).toBe(false);
    }
    expect(reader.projects).not.toHaveBeenCalled();
    expect(reader.read).not.toHaveBeenCalled();
  });

  it("takes nothing but whether to ask again", async () => {
    for (const input of [undefined, "force", { force: "yes" }, { force: true, repo: "acme/x" }])
      await expect(send(names.READ, input)).rejects.toThrow();
    expect(reader.read).not.toHaveBeenCalled();
    await send(names.READ, {});
    await send(names.READ, { force: true });
    expect(reader.read.mock.calls).toEqual([[false], [true]]);
  });
});
