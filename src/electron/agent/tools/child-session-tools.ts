/**
 * Child sessions: `start_session` starts another session when the person asks for one in this
 * chat ("open a new session and do X"). It runs next to this one, with a card here and a row
 * under this session in the sidebar. See docs/child-sessions.md.
 */
import type { LLMTool } from "../llm/types";
import { CHILD_SESSION_LIMITS } from "../../../shared/child-sessions";
import type {
  ChildSessionService,
  StartSessionTurn,
} from "../../child-sessions/ChildSessionService";

export class ChildSessionTools {
  constructor(
    private readonly service: ChildSessionService,
    private readonly taskId: string,
    private readonly turn: () => StartSessionTurn,
  ) {}

  static getToolDefinitions(): LLMTool[] {
    const limits = CHILD_SESSION_LIMITS;
    return [
      {
        name: "start_session",
        description:
          "Start another session for work the user asked, in words, to have in its own session, " +
          "chat or thread: 'open a new session and do X', 'do this in a separate session', " +
          "'start one for each of these'. It starts right away, runs next to this one, and the " +
          "user can open it and talk to it. Call it once per session they asked for. " +
          "Do not use it to split up your own work (use sub-agents) or for work the user did not " +
          "ask to have in its own session (use propose_task). The new session does not see this " +
          "conversation, so task and context must say everything it needs. Do not do that work " +
          "here as well, and do not wait for it. In a plan, starting it is one step; add no " +
          "step that does or checks its work.",
        input_schema: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: `Names the session in a few words (at most ${limits.titleMaxChars} characters)`,
            },
            task: {
              type: "string",
              description:
                "What the new session should do, written to it: the goal, any constraints the " +
                "user gave, and what done looks like. Name every file it must save, with the name " +
                "the user gave it: files you leave out are still expected from you here",
            },
            context: {
              type: "string",
              description:
                "What it has to know from this conversation: findings, decisions, and files " +
                "(repository-relative paths). Shown to the user folded.",
            },
            project: {
              type: "string",
              description:
                "Only when the user named another of their projects for it: that project's " +
                "name. Leave out to work in this session's folder.",
            },
            worktree: {
              type: "boolean",
              description:
                "true to give it its own git worktree and branch: for code changes, so they " +
                "do not mix with the ones made here. Always on when this session has one",
            },
          },
          required: ["title", "task"],
        },
      },
    ];
  }

  async startSession(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.service.start(
      this.taskId,
      {
        title: input.title,
        task: input.task,
        context: input.context,
        project: input.project,
        worktree: input.worktree,
      },
      this.turn(),
    );
    // A refusal is a note for the agent, never a failed tool call, which would fail its step.
    if (!result.ok) return { success: true, started: false, note: result.error };
    return {
      success: true,
      started: true,
      session_id: result.task.id,
      title: result.task.title,
      project: result.workspace.name,
      own_worktree: result.worktree,
      message:
        "The session is running, and the user sees a card for it here. Say in one sentence what " +
        "it will do. To see later how it went, read it with task_get and this session_id." +
        (result.worktree
          ? " It works in its own checkout: changes made here that are not merged are not in it, " +
            "so tell the user if its work depends on them."
          : ""),
    };
  }
}
