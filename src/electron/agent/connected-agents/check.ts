/**
 * Asks an added agent, once, whether it is ready and which models it has. It starts the program
 * in an empty folder and sends no message, so it costs nothing; the empty conversation this
 * makes is dropped where the agent can do that.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type {
  ConnectedAgentOption,
  ConnectedAgentSignIn,
  ConnectedAgentStatus,
} from "../../../shared/connected-agents";
import type { LocateOptions } from "../claude-code/locate";
import { INSTALLED_AGENT_SETUP } from "../../../shared/connected-agents";
import { AgentConnection, agentWords, describeFailure } from "./connection";
import { ConnectedAgentError } from "./errors";
import { withoutTransport } from "./options";
import { AUTH_REQUIRED, RpcError } from "./rpc";
import type { SavedAgent } from "./settings";

export interface AgentCheck {
  status: ConnectedAgentStatus;
  /** Undefined when the agent couldn't be asked, so older ones stay. */
  options?: ConnectedAgentOption[];
}

export async function checkAgent(
  agent: SavedAgent,
  input: {
    /** Asks the agent to sign in this way first. */
    signInWith?: string;
    model?: string;
    env?: NodeJS.ProcessEnv;
    locate?: LocateOptions;
  } = {},
): Promise<AgentCheck> {
  const setup = INSTALLED_AGENT_SETUP[agent.program];
  if (input.signInWith && setup) throw new Error(setup.signIn);
  let connection: AgentConnection | undefined;
  let signIn: ConnectedAgentSignIn[] = [];
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-agent-"));
  const result = (
    state: ConnectedAgentStatus["state"],
    message?: string,
  ): ConnectedAgentStatus => ({
    state,
    ...(connection?.version ? { version: connection.version } : {}),
    ...(message ? { message } : {}),
    signIn,
    checkedAt: Date.now(),
  });
  try {
    connection = await AgentConnection.start(agent, folder, {
      source: input.env,
      locate: input.locate,
      signingIn: input.signInWith !== undefined,
      emptyFolder: true,
    });
    signIn = setup ? [] : connection.signIn;
    const { signInWith } = input;
    if (signInWith) {
      const method = signIn.find(({ id }) => id === signInWith);
      if (!method || method.command) throw new Error("The agent doesn't offer this sign-in.");
      await connection.authenticate(signInWith);
    }
    await connection.newSession();
    try {
      if (input.model) {
        const model = connection.options.find((option) => option.kind === "model");
        if (!model?.values.some(({ value }) => value === input.model)) {
          throw new Error("The agent no longer offers this model.");
        }
        if (model.current !== input.model) await connection.choose(model, input.model);
      }
      const cannotAsk = await connection.askProblem();
      await connection.limitsRead();
      return {
        status: { ...result("ready"), ...(cannotAsk ? { cannotAsk } : {}) },
        options: withoutTransport(connection.options),
      };
    } finally {
      await connection.discardSession();
    }
  } catch (error) {
    if (error instanceof RpcError && error.code === AUTH_REQUIRED) {
      return { status: result("sign_in", agentWords(error.message)) };
    }
    const failure = describeFailure(agent.name, error);
    const missing = failure instanceof ConnectedAgentError && failure.reason === "not_installed";
    return { status: result(missing ? "not_installed" : "failed", failure.message) };
  } finally {
    await connection?.stop();
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}
