import * as os from "node:os";
import { EXTERNAL_RUNTIME_AGENTS, type ExternalRuntimeAgent } from "../../shared/types";
import {
  knownWorkspaceRoots,
  locateProgram,
  type LocateOptions,
} from "../agent/claude-code/locate";
import { programDirs } from "./codex-sign-in";

/** Where a program's name differs from the agent's id. */
const PROGRAMS: Partial<Record<ExternalRuntimeAgent, string>> = { cursor: "cursor-agent" };

/** The agents installed on this computer that CoWork can hand work to. Starts none of them. */
export async function listInstalledAgents(
  options: LocateOptions = {},
): Promise<ExternalRuntimeAgent[]> {
  const excludedRoots = options.excludedRoots ?? (await knownWorkspaceRoots());
  const extraDirs = programDirs(options.homedir ?? os.homedir());
  return EXTERNAL_RUNTIME_AGENTS.filter(
    (agent) =>
      locateProgram(PROGRAMS[agent] ?? agent, { ...options, excludedRoots, extraDirs }) !== null,
  );
}
