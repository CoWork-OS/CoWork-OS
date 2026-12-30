import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceRemover, type WorkspaceRemovalDeps } from "../workspace-removal";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const sessions = [{ id: "a" }, { id: "b" }];

let blockers: string[];
let problem: string | null;
const forgotten = vi.fn();

function setup() {
  const deps = {
    workspaces: {
      findById: vi.fn(async (id: string) =>
        id === WORKSPACE ? { id, path: "/films" } : undefined,
      ),
      removalBlockers: vi.fn(async () => blockers),
      removeWithHistory: vi.fn(async () => ({ removed: true, blockers: [] as string[] })),
    },
    tasks: {
      findByWorkspace: vi.fn(async () => sessions),
      // The second one went with the first.
      findById: vi.fn(async (id: string) => (id === "a" ? sessions[0] : undefined)),
    },
    deleteTask: vi.fn(async () => undefined),
    purgeMemory: vi.fn(async () => ({ errors: { chronicle: "locked" } })),
    studio: () => ({ workspaceRemoval: async () => ({ problem, removed: forgotten }) }),
    removed: vi.fn(),
  };
  return { deps, remove: createWorkspaceRemover(deps as unknown as WorkspaceRemovalDeps) };
}

beforeEach(() => {
  blockers = ["sessions"];
  problem = null;
  forgotten.mockClear();
});

describe("taking a workspace out of CoWork", () => {
  it("deletes its sessions and memory, then the workspace", async () => {
    const { deps, remove } = setup();
    await expect(remove(WORKSPACE)).resolves.toEqual({
      removed: true,
      tasks: 2,
      memoryErrors: ["chronicle"],
    });
    expect(deps.deleteTask.mock.calls).toEqual([["a"]]);
    expect(deps.workspaces.removeWithHistory).toHaveBeenCalledWith(WORKSPACE);
    expect(forgotten).toHaveBeenCalledOnce();
    expect(deps.removed).toHaveBeenCalledWith(WORKSPACE);
  });

  it.each([
    ["something is still bound to it", ["sessions", "rented Studio machines"], null],
    ["a film still renders", [], "Projects in this folder still have work on a GPU machine."],
  ])("deletes nothing when %s", async (_why, bound, said) => {
    blockers = bound;
    problem = said;
    const { deps, remove } = setup();
    await expect(remove(WORKSPACE)).rejects.toThrow(said ?? "used by rented Studio machines.");
    expect(deps.deleteTask).not.toHaveBeenCalled();
    expect(deps.purgeMemory).not.toHaveBeenCalled();
    expect(deps.workspaces.removeWithHistory).not.toHaveBeenCalled();
    expect(forgotten).not.toHaveBeenCalled();
  });

  it("says so when something was bound to it meanwhile", async () => {
    const { deps, remove } = setup();
    deps.workspaces.removeWithHistory.mockResolvedValue({ removed: false, blockers: ["planner"] });
    await expect(remove(WORKSPACE)).rejects.toThrow("used by planner");
    expect(deps.removed).not.toHaveBeenCalled();
  });
});
