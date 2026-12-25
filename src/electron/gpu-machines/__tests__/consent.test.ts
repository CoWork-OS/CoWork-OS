import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearGpuMachineConsentsForTesting,
  hasGpuMachineConsent,
  requestGpuMachineConsent,
} from "../consent";

const machine = {
  id: "m1",
  name: "Lambda A10",
  host: "203.0.113.5",
  user: "ubuntu",
  hourlyUsd: 1.29,
};

function setup(answer: boolean | (() => Promise<boolean>) = true) {
  const parents: Record<string, string | undefined> = { child: "root", grandchild: "child" };
  const authority = { value: "rights-1" as string | null };
  const rights: Record<string, string | null> = {};
  const statuses: Record<string, string> = {};
  const requestApproval = vi.fn(async (..._args: Any[]) =>
    typeof answer === "function" ? answer() : answer,
  );
  const daemon = {
    requestApproval,
    getTaskConsentAuthority: vi.fn(async (id: string) =>
      id in rights ? rights[id] : authority.value,
    ),
    getTaskById: vi.fn(async (id: string) => ({
      id,
      parentTaskId: parents[id],
      status: statuses[id] ?? "executing",
    })),
  } as Any;
  const ask = (taskId: string, target = machine, signal?: AbortSignal) =>
    requestGpuMachineConsent(daemon, taskId, target, signal);
  const has = (taskId: string) => hasGpuMachineConsent(daemon, taskId, machine);
  return { ask, has, requestApproval, authority, rights, statuses };
}

beforeEach(() => clearGpuMachineConsentsForTesting());

describe("consent for a GPU machine", () => {
  it("names the machine, its address and its price, and cannot be answered by a rule", async () => {
    const { ask, requestApproval } = setup();
    expect(await ask("root")).toBe(true);
    const [taskId, type, question, details, options] = requestApproval.mock.calls[0];
    expect([taskId, type]).toEqual(["root", "external_service"]);
    expect(question).toBe(
      "Let this task use the GPU machine Lambda A10 (ubuntu@203.0.113.5, $1.29 an hour by the price you entered)?",
    );
    expect(details.taskConsentScope).toContain("including by sub-agents");
    expect(options).toMatchObject({ allowAutoApprove: false, requireExplicitApproval: true });
  });

  it("covers the task and its sub-agents, but no other task or machine", async () => {
    const { ask, requestApproval } = setup();
    await ask("root");
    expect(await ask("child")).toBe(true);
    expect(await ask("grandchild")).toBe(true);
    expect(requestApproval).toHaveBeenCalledTimes(1);
    await ask("other");
    await ask("root", { ...machine, id: "m2" });
    // The same entry now points somewhere else.
    await ask("root", { ...machine, host: "203.0.113.9" });
    expect(requestApproval).toHaveBeenCalledTimes(4);
  });

  it("asks once when several agents start together", async () => {
    let answer: (value: boolean) => void = () => undefined;
    const { ask, requestApproval } = setup(() => new Promise((resolve) => (answer = resolve)));
    const answers = [ask("root"), ask("child"), ask("grandchild")];
    await vi.waitFor(() => expect(requestApproval).toHaveBeenCalled());
    answer(true);
    expect(await Promise.all(answers)).toEqual([true, true, true]);
    expect(requestApproval).toHaveBeenCalledTimes(1);
  });

  it("remembers no refusal and no answer given under other rights", async () => {
    const refused = setup(false);
    expect(await refused.ask("root")).toBe(false);
    expect(await refused.ask("root")).toBe(false);
    expect(refused.requestApproval).toHaveBeenCalledTimes(2);

    clearGpuMachineConsentsForTesting();
    const changed = setup();
    await changed.ask("root");
    changed.authority.value = "rights-2";
    await changed.ask("root");
    expect(changed.requestApproval).toHaveBeenCalledTimes(2);
  });

  it.each(["rights-2", null])(
    "stops covering sub-agents once the main task's rights become %s",
    async (changed) => {
      const { ask, has, rights, requestApproval } = setup();
      await ask("root");
      expect(await ask("child")).toBe(true);
      rights.root = changed;
      // One that used the machine before, and one that did not.
      expect(await has("child")).toBe(false);
      expect(await has("grandchild")).toBe(false);
      await ask("grandchild");
      expect(requestApproval).toHaveBeenCalledTimes(2);
    },
  );

  it("still covers a sub-agent that works on after its main task ended", async () => {
    const { ask, has, rights, statuses } = setup();
    await ask("root");
    rights.root = null;
    statuses.root = "completed";
    expect(await has("child")).toBe(true);
    expect(await ask("child")).toBe(true);
  });

  it("is not given when the rights change while the question is open", async () => {
    const { ask, authority } = setup(async () => {
      authority.value = "rights-2";
      return true;
    });
    expect(await ask("root")).toBe(false);
  });
});
