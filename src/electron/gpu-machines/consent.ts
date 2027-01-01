/**
 * One question per task and machine: "Let this task use <machine>?". Rendering or training takes
 * many commands, and asking for each one would teach people to click through. The answer covers
 * the task and the sub-agents it starts, so a team of agents doesn't ask once each, and it ends
 * with the app, a change of the machine, or a change of what the task may do.
 */
import { createHash } from "crypto";
import { gpuMachineAddress, type GpuMachine } from "../../shared/gpu-machines";
import { deriveCanonicalTaskStatus, isTerminalTaskStatus } from "../../shared/task-status";
import type { AgentDaemon } from "../agent/daemon";

export type GpuConsentDaemon = Pick<AgentDaemon, "requestApproval"> &
  Partial<Pick<AgentDaemon, "getTaskConsentAuthority" | "getTaskById">>;

const MAX_GRANTS = 500;
const MAX_ANCESTORS = 10;

interface Grant {
  /** The task the person answered in. */
  askedBy: string;
  /** What each task could do when it used the answer. */
  authorities: Map<string, string>;
}

/** Per root task and machine. */
const grants = new Map<string, Grant>();
const questions = new Map<string, Promise<boolean>>();

/** The task the person started, for a task or any of the sub-agents below it. */
export async function findRootTaskId(daemon: GpuConsentDaemon, taskId: string): Promise<string> {
  let current = taskId;
  for (let depth = 0; depth < MAX_ANCESTORS; depth++) {
    const parent = (await daemon.getTaskById?.(current))?.parentTaskId;
    if (!parent || parent === current) return current;
    current = parent;
  }
  return current;
}

/** Changes with anything that decides which computer is reached, or as whom. */
function machineFingerprint(machine: GpuMachine): string {
  const { id, host, user, port, identityFile, hostKey } = machine;
  return createHash("sha256")
    .update(JSON.stringify([id, host, user, port, identityFile, hostKey]))
    .digest("hex");
}

/**
 * A new answer covers the task and its sub-agents from here on, so what each of them could do
 * when an older answer was used no longer counts.
 */
function remember(key: string, taskId: string, authority: string): void {
  grants.delete(key);
  const oldest = grants.size >= MAX_GRANTS ? grants.keys().next().value : undefined;
  if (oldest !== undefined) grants.delete(oldest);
  grants.set(key, { askedBy: taskId, authorities: new Map([[taskId, authority]]) });
}

/**
 * The person's yes to renting a machine is also the yes to use it, for the session that asked. It
 * waits here until the machine is first used: a provider that gives no host key up front leaves
 * it to the person to trust one, and only then is the machine complete.
 */
const rented = new Map<string, { address: string; taskId: string; authority: string }>();

const rentedKey = (rootTaskId: string, machineId: string) => `${rootTaskId}:${machineId}`;
const withoutHostKey = (machine: GpuMachine) =>
  machineFingerprint({ ...machine, hostKey: undefined });

/** What the session may do now. The yes to a rental counts only while that is unchanged. */
export async function rentalConsentAuthority(
  daemon: GpuConsentDaemon,
  taskId: string,
): Promise<string | null> {
  return (
    (await daemon.getTaskConsentAuthority?.(
      taskId,
      { tool: "gpu_machines" },
      "external_service",
    )) ?? null
  );
}

export async function allowRentedMachine(
  daemon: GpuConsentDaemon,
  taskId: string,
  machine: GpuMachine,
  /** Read before the person was asked. */
  authority: string | null,
): Promise<void> {
  if (!authority || (await rentalConsentAuthority(daemon, taskId)) !== authority) return;
  const rootTaskId = await findRootTaskId(daemon, taskId);
  rented.set(rentedKey(rootTaskId, machine.id), {
    address: withoutHostKey(machine),
    taskId,
    authority,
  });
}

/** Turns a yes to a rental into the consent for its machine, the first time it is used. */
async function useRentalConsent(
  daemon: GpuConsentDaemon,
  taskId: string,
  machine: GpuMachine,
  key: string,
  readAuthority: ReadAuthority,
): Promise<void> {
  const rootTaskId = await findRootTaskId(daemon, taskId);
  const id = rentedKey(rootTaskId, machine.id);
  const yes = rented.get(id);
  if (!yes || grants.has(key)) return;
  // Without a host key the machine can't be reached yet, so the yes is not used up.
  if (machine.hostKey) rented.delete(id);
  if (yes.address !== withoutHostKey(machine)) return;
  if ((await rentalConsentAuthority(daemon, yes.taskId)) !== yes.authority) return;
  const current = await readAuthority(yes.taskId);
  if (current) remember(key, yes.taskId, current);
}

type ReadAuthority = (taskId: string) => Promise<string | null>;

/**
 * Whether an answer covers this task, so that it can use the machine without a question. A
 * sub-agent has rights of its own, so the task the person answered in must be unchanged as well,
 * for as long as it runs.
 */
async function isCovered(
  daemon: GpuConsentDaemon,
  key: string,
  taskId: string,
  authority: string | null,
  readAuthority: ReadAuthority,
): Promise<boolean> {
  const grant = grants.get(key);
  if (!grant || !authority) return false;
  const known = grant.authorities.get(taskId);
  if (known !== undefined && known !== authority) return false;
  if (grant.askedBy === taskId) return true;
  const asker = await daemon.getTaskById?.(grant.askedBy);
  if (!asker) return false;
  if (isTerminalTaskStatus(deriveCanonicalTaskStatus(asker))) return true;
  const current = await readAuthority(grant.askedBy);
  return current !== null && current === grant.authorities.get(grant.askedBy);
}

async function consentContext(daemon: GpuConsentDaemon, taskId: string, machine: GpuMachine) {
  const rootTaskId = await findRootTaskId(daemon, taskId);
  const key = `${rootTaskId}:${machineFingerprint(machine)}`;
  const address = gpuMachineAddress(machine);
  const price = machine.hourlyUsd ? `, $${machine.hourlyUsd} an hour by the price you entered` : "";
  const details = {
    tool: "gpu_machines",
    params: { machine: machine.name, address },
    taskConsentScope: `running commands on ${machine.name} (${address}${price}) and copying files between it and this workspace, including by sub-agents of this task`,
    taskConsentLabel: "Allow for this task",
  };
  const readAuthority: ReadAuthority = async (id) =>
    (await daemon.getTaskConsentAuthority?.(id, details, "external_service")) ?? null;
  return { key, address, price, details, readAuthority };
}

/**
 * Whether the person already allowed the machine for this task or the task it works for. A
 * sub-agent cannot ask by itself, so this decides whether its call can go ahead.
 */
export async function hasGpuMachineConsent(
  daemon: GpuConsentDaemon,
  taskId: string,
  machine: GpuMachine,
): Promise<boolean> {
  const { key, readAuthority } = await consentContext(daemon, taskId, machine);
  await useRentalConsent(daemon, taskId, machine, key, readAuthority);
  return (
    grants.has(key) &&
    (await isCovered(daemon, key, taskId, await readAuthority(taskId), readAuthority))
  );
}

export async function requestGpuMachineConsent(
  daemon: GpuConsentDaemon,
  taskId: string,
  machine: GpuMachine,
  signal?: AbortSignal,
): Promise<boolean> {
  const { key, address, price, details, readAuthority } = await consentContext(
    daemon,
    taskId,
    machine,
  );

  // Another agent of the same task may be asking already: wait for that answer, which counts here
  // too. Nothing is awaited between the last look and taking the turn below, so agents that start
  // together ask once.
  for (let open = questions.get(key); open; open = questions.get(key)) {
    const answer = await open.catch(() => null);
    if (signal?.aborted || answer === false) return false;
  }

  const decide = async (): Promise<boolean> => {
    await useRentalConsent(daemon, taskId, machine, key, readAuthority);
    const authority = await readAuthority(taskId);
    if (authority && (await isCovered(daemon, key, taskId, authority, readAuthority))) {
      grants.get(key)?.authorities.set(taskId, authority);
      return true;
    }
    if (signal?.aborted) throw new Error("Cancelled");
    if (!(await askPerson(daemon, taskId, machine, address, price, details, signal))) return false;
    // An answer given under different rights (the access profile changed meanwhile) is void.
    const current = await readAuthority(taskId);
    if (current !== authority) return false;
    if (current) remember(key, taskId, current);
    return true;
  };
  const question = decide();
  questions.set(key, question);
  try {
    return await question;
  } catch (error) {
    if (signal?.aborted) return false;
    throw error;
  } finally {
    if (questions.get(key) === question) questions.delete(key);
  }
}

async function askPerson(
  daemon: GpuConsentDaemon,
  taskId: string,
  machine: GpuMachine,
  address: string,
  price: string,
  details: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<boolean> {
  const approved = await daemon.requestApproval(
    taskId,
    "external_service",
    `Let this task use the GPU machine ${machine.name} (${address}${price})?`,
    details,
    { allowAutoApprove: false, requireExplicitApproval: true, signal },
  );
  // Nobody answered a cancelled question, so it must not decide for the other agents.
  if (signal?.aborted) throw new Error("Cancelled");
  return approved === true;
}

export function clearGpuMachineConsentsForTesting(): void {
  grants.clear();
  questions.clear();
  rented.clear();
}
