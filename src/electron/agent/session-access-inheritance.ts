/**
 * What a session started from another one keeps from it: its access and its limits. Used for
 * sessions that are not sub-agents (suggested tasks, child sessions). A sub-agent's settings
 * are worked out in AgentDaemon.createChildTask.
 */
import type { AgentConfig, SensitiveSourceRef } from "../../shared/types";
import { inheritableAccessCeilings } from "../../shared/access-profiles";
import { narrowestBotWorksOn, type BotWorksOn } from "../../shared/bot-computer";
import { mergeConnectorsOff } from "../../shared/connectors-off";
import { mergeInitialUntrustedSources } from "./security/untrusted-content-source";

/** The access, limits, untrusted sources and picked model of the session `origin` describes. */
export function inheritedSessionConfig(
  origin: AgentConfig | undefined,
  /** Every untrusted source the session holds, when the caller can read them all. */
  heldSources?: readonly SensitiveSourceRef[],
): AgentConfig {
  const config: AgentConfig = {};
  if (origin?.accessProfileId) {
    config.accessProfileId = origin.accessProfileId;
  } else {
    if (origin?.permissionMode) config.permissionMode = origin.permissionMode;
    if (origin?.shellAccess !== undefined) config.shellAccess = origin.shellAccess;
  }
  const ceilings = inheritableAccessCeilings(origin);
  if (ceilings.length > 0) config.inheritedAccessCeilingProfileIds = ceilings;
  if (origin?.inheritedBotWorksOn) config.inheritedBotWorksOn = origin.inheritedBotWorksOn;
  // The first prompt was written by a run that may carry untrusted content (an Inbox email);
  // the new session starts tainted with it too.
  const untrustedSources = mergeInitialUntrustedSources(origin, {
    initialUntrustedSources: heldSources,
  });
  if (untrustedSources.length > 0) config.initialUntrustedSources = untrustedSources;
  if (origin?.modelPinned && origin.providerType && origin.modelKey) {
    config.providerType = origin.providerType;
    config.modelKey = origin.modelKey;
    config.modelPinned = true;
  }
  return config;
}

/**
 * Settings for a session the agent starts without a click from the person. Besides the access
 * above it keeps everything that narrows the first session: tool limits, connectors that are
 * off, the read-only and spending limits, and the computer it works on.
 */
export function childSessionConfig(
  origin: AgentConfig | undefined,
  live: {
    heldSources?: readonly SensitiveSourceRef[];
    roleWorksOn?: BotWorksOn;
    gameSpendLatched?: boolean;
  } = {},
): AgentConfig {
  const config = inheritedSessionConfig(origin, live.heldSources);
  const worksOn = narrowestBotWorksOn(live.roleWorksOn, origin?.inheritedBotWorksOn);
  if (worksOn && worksOn !== "auto") config.inheritedBotWorksOn = worksOn;
  if (origin?.toolRestrictions?.length) config.toolRestrictions = [...origin.toolRestrictions];
  if (origin?.allowedTools) config.allowedTools = [...origin.allowedTools];
  const connectorsOff = mergeConnectorsOff(origin?.connectorsOff, undefined);
  if (connectorsOff.length > 0) config.connectorsOff = connectorsOff;
  if (origin?.readOnlyExecution) config.readOnlyExecution = true;
  if (origin?.gameSpendLatched || live.gameSpendLatched) config.gameSpendLatched = true;
  if (origin?.executionEnvironment) {
    config.executionEnvironment = structuredClone(origin.executionEnvironment);
  }
  return config;
}
