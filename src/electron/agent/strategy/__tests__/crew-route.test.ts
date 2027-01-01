import { describe, expect, it, vi } from "vitest";
import { STUDIO_LEAD } from "../../../../shared/studio-projects";
import type { AgentConfig } from "../../../../shared/types";

vi.mock("electron", () => ({ app: { getPath: () => "", isPackaged: false } }));

import { AgentDaemon } from "../../daemon";

const title = "@lead · A short film about a paper snow leopard";

function start(prompt: string, agentConfig: AgentConfig): AgentConfig {
  const daemon = Object.create(AgentDaemon.prototype) as unknown as {
    isCodeProjectWorkspace: () => boolean;
    deriveTaskStrategy(input: object): { agentConfig: AgentConfig };
  };
  daemon.isCodeProjectWorkspace = () => false;
  return daemon.deriveTaskStrategy({ title, prompt, agentConfig }).agentConfig;
}

describe("the first message to an agent of a Studio crew", () => {
  it.each(["person", "project", "automatic"] as const)(
    "starts the work with every tool (%s)",
    (studioInitialTurn) => {
      const config = start(STUDIO_LEAD.firstMessage, { studioInitialTurn });
      expect(config.executionMode).toBe("execute");
      expect(config.taskIntent).toBe("execution");
      expect(config.taskStrategySnapshot?.directResponseMode).toBe("none");
    },
  );

  it("stays a plan when only a plan was asked for", () => {
    const config = start("Only plan the work.", { studioInitialTurn: "person" });
    expect(config.executionMode).toBe("plan");
  });

  it("changes nothing for the same words in another session", () => {
    expect(start(STUDIO_LEAD.firstMessage, {}).executionMode).toBe("plan");
  });
});
