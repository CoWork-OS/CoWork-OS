import { expect, vi, it } from "vitest";
import { TeamRoomTools } from "../team-room-tools";
import type { AgentDaemon } from "../../daemon";
import type { Workspace } from "../../../../shared/types";
const agent = vi.hoisted(() => vi.fn());
vi.mock("../../../control-plane/room-bridge", () => ({ rooms: () => ({ agent }) }));
it("takes the room job from the admitted task and refuses unrelated workspaces", async () => {
  const getTaskById = vi.fn().mockResolvedValue({
    workspaceId: "one",
    id: "task",
    agentConfig: { roomJob: { room: "project", id: "job" } },
  });
  const tool = new TeamRoomTools(
    { id: "one" } as Workspace,
    { getTaskById } as unknown as AgentDaemon,
    "task",
  );
  expect(TeamRoomTools.getToolDefinitions()[0].name).toBe("team_room");
  await tool.execute({ kind: "checkpoint", job: "wrong", text: "Saved" });
  expect(agent).toHaveBeenCalledWith("task", { kind: "checkpoint", job: "job", text: "Saved" });
  getTaskById.mockResolvedValue({ workspaceId: "two", agentConfig: { roomJob: { id: "job" } } });
  await expect(tool.execute({ kind: "read" })).rejects.toThrow("membership");
  expect(agent).toHaveBeenCalledOnce();
});
