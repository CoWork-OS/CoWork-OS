import { describe, expect, it, vi, afterEach } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { changeLanguage, prepareLanguageRestore } from "../../../i18n";
import { translate } from "../../../i18n/catalog";
import {
  FIRST_TASK_WORKSPACE_CHANGED,
  FirstTaskSubmission,
  firstTaskAction,
  matchFirstTaskMessageKey,
} from "../first-task-submission";

const workspace: Workspace = {
  id: "main",
  name: "Main",
  path: "/workspace",
  createdAt: 1,
  permissions: { read: true, write: true, network: false, delete: false, shell: false },
};
const prompt = "  Prepare the brief.\nKeep this formatting.  ";
const action = (id: string | null = workspace.id) => firstTaskAction(prompt, id)!;
const fixture = () => ({
  currentWorkspace: vi.fn((): Workspace | null => workspace),
  temporaryWorkspace: vi.fn(async () => ({ ...workspace, id: "temporary" })),
  create: vi.fn(async (_workspace: Workspace, _current: () => boolean) => true),
  onSuccess: vi.fn(),
  onFailure: vi.fn(),
});
function delayed<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

describe("explicit onboarding task submission", () => {
  it("does not turn blank input into a command", () => {
    expect(firstTaskAction("   ", null)).toBeUndefined();
  });

  it("consumes one action through duplicate clicks, effect replay and delayed success", async () => {
    const controller = new FirstTaskSubmission();
    const host = fixture();
    const reply = delayed<boolean>();
    host.create.mockReturnValueOnce(reply.promise);
    const command = controller.begin(action())!;
    expect(controller.begin(action())).toBeUndefined();
    const first = controller.dispatch(command, host);
    await controller.dispatch(command, host);
    expect(host.create).toHaveBeenCalledTimes(1);
    reply.resolve(true);
    await first;
    await controller.dispatch(command, host);
    expect(host.create).toHaveBeenCalledTimes(1);
    expect(host.onSuccess).toHaveBeenCalledTimes(1);
    expect(controller.draft).toBeUndefined();
  });

  it.each(["explore", "skip", "cancel"] as const)(
    "keeps a failed draft editable and clears pending work on %s",
    async (kind) => {
      const controller = new FirstTaskSubmission();
      const host = fixture();
      host.create.mockResolvedValueOnce(false);
      const submit = controller.begin(action())!;
      await controller.dispatch(submit, host);
      expect(controller.draft?.prompt).toBe(prompt);
      expect(host.onFailure).toHaveBeenCalledOnce();
      await controller.dispatch(submit, host);
      expect(controller.begin({ kind })).toBeUndefined();
      await controller.dispatch(submit, host);
      expect(host.create).toHaveBeenCalledTimes(1);
      expect(host.onSuccess).not.toHaveBeenCalled();
      expect(controller.draft).toBeUndefined();
    },
  );

  it("uses the same submission id and temporary workspace on explicit retry after a lost reply", async () => {
    const controller = new FirstTaskSubmission();
    const host = fixture();
    host.currentWorkspace.mockReturnValue(null);
    const first = controller.begin(action(null))!;
    host.create.mockRejectedValueOnce(new Error("Lost acknowledgement"));
    await controller.dispatch(first, host);
    expect(controller.draft).toMatchObject({ prompt, message: "Lost acknowledgement" });
    expect(controller.current(first)).toBe(false);
    const retry = controller.begin(firstTaskAction(prompt, null, controller.draft)!)!;
    expect(retry).toMatchObject({ kind: "retry", submissionId: first.submissionId });
    expect(retry).not.toBe(first);
    await Promise.all([controller.dispatch(first, host), controller.dispatch(retry, host)]);
    expect(host.temporaryWorkspace).toHaveBeenCalledTimes(1);
    expect(host.create).toHaveBeenCalledTimes(2);
    expect(host.create.mock.calls[0][0]).toBe(host.create.mock.calls[1][0]);
    expect(host.onSuccess).toHaveBeenCalledTimes(1);
  });

  it("gives an edited or moved request its own identity", () => {
    const controller = new FirstTaskSubmission();
    const first = controller.begin(action())!;
    controller.fail(first, "Try again");
    const next = controller.begin(firstTaskAction("Edited", workspace.id, controller.draft)!)!;
    expect(next.kind).toBe("submit");
    expect(next.submissionId).not.toBe(first.submissionId);
    expect(controller.workspaceChanged("other")).toBe(true);
    expect(controller.draft?.message).toBe(FIRST_TASK_WORKSPACE_CHANGED);
    const moved = controller.begin(firstTaskAction("Edited", "other", controller.draft)!)!;
    expect(moved.kind).toBe("submit");
    expect(moved.submissionId).not.toBe(next.submissionId);
  });

  it("rejects a workspace switch before dispatch or while obtaining the temporary folder", async () => {
    const controller = new FirstTaskSubmission();
    const host = fixture();
    const first = controller.begin(action())!;
    host.currentWorkspace.mockReturnValue(null);
    await controller.dispatch(first, host);
    expect(host.create).not.toHaveBeenCalled();
    const temp = delayed<Workspace>();
    host.temporaryWorkspace.mockReturnValueOnce(temp.promise);
    const next = controller.begin(action(null))!;
    const dispatch = controller.dispatch(next, host);
    host.currentWorkspace.mockReturnValue(workspace);
    temp.resolve(workspace);
    await dispatch;
    expect(host.create).not.toHaveBeenCalled();
    expect(host.onFailure).toHaveBeenCalledTimes(2);
    expect(controller.draft?.prompt).toBe(prompt);
  });

  it("fences stale connector callbacks and late successes after a workspace change", async () => {
    const controller = new FirstTaskSubmission();
    const host = fixture();
    const reply = delayed<boolean>();
    host.create.mockReturnValueOnce(reply.promise);
    const first = controller.begin(action())!;
    const pending = controller.dispatch(first, host);
    const valid = host.create.mock.calls[0][1];
    expect(valid()).toBe(true);
    controller.workspaceChanged("moved");
    expect(valid()).toBe(false);
    const second = controller.begin(action())!;
    reply.resolve(true);
    await pending;
    expect(controller.current(second)).toBe(true);
    expect(host.onSuccess).not.toHaveBeenCalled();
    expect(host.onFailure).not.toHaveBeenCalled();
    await controller.dispatch(second, host);
    expect(host.onSuccess).toHaveBeenCalledTimes(1);
  });

  it("does not reopen the wizard for an abandoned request that later fails", async () => {
    const controller = new FirstTaskSubmission();
    const host = fixture();
    const reply = delayed<boolean>();
    host.create.mockReturnValueOnce(reply.promise);
    const first = controller.begin(action())!;
    const pending = controller.dispatch(first, host);
    controller.begin({ kind: "explore" });
    reply.resolve(false);
    await pending;
    expect(host.onFailure).not.toHaveBeenCalled();
    expect(controller.draft).toBeUndefined();
  });
});

describe("same-window reload", () => {
  const storage = () => {
    let value: string | null = null;
    return {
      getItem: () => value,
      setItem: (_key: string, input: string) => {
        value = input;
      },
      removeItem: () => {
        value = null;
      },
    };
  };
  const route = async () => ({ providerType: "openai" as const, modelKey: "chosen" });
  it("retains a failed draft but never its command or workspace permissions across reload", async () => {
    const session = storage();
    const before = new FirstTaskSubmission(session);
    const host = { ...fixture(), route };
    host.create.mockResolvedValueOnce(false);
    host.currentWorkspace.mockReturnValue(null);
    const submit = before.begin(action(null))!;
    await before.dispatch(submit, host);
    before.detach();
    const saved = JSON.parse(session.getItem()!);
    expect(saved).toEqual({
      workspaceId: "temporary",
      submissionId: submit.submissionId,
      prompt,
      route: await route(),
    });
    const after = new FirstTaskSubmission(session);
    expect(after.draft?.prompt).toBe(prompt);
    await after.dispatch(submit, host);
    expect(host.create).toHaveBeenCalledTimes(1);
    host.currentWorkspace.mockReturnValue({ ...workspace, id: "temporary" });
    const retry = after.begin(firstTaskAction(prompt, "temporary", after.draft)!)!;
    expect(retry.submissionId).toBe(submit.submissionId);
    await after.dispatch(retry, host);
    expect(host.create).toHaveBeenCalledTimes(2);
    expect(host.temporaryWorkspace).toHaveBeenCalledTimes(1);
    expect(session.getItem()).toBeNull();
  });

  it("refuses route changes and stale preparation callbacks, including after reload", async () => {
    const session = storage();
    const first = new FirstTaskSubmission(session);
    const host = { ...fixture(), route };
    const command = first.begin({
      kind: "submit",
      prompt,
      workspaceId: workspace.id,
      route: await route(),
    })!;
    first.detach();
    const next = new FirstTaskSubmission(session);
    const retry = next.begin(firstTaskAction(prompt, workspace.id, next.draft)!)!;
    await next.dispatch(retry, {
      ...host,
      route: async () => ({ providerType: "anthropic", modelKey: "other" }),
    });
    expect(host.create).not.toHaveBeenCalled();
    expect(next.draft?.message).toContain("model changed");
    const prepared = next.begin(firstTaskAction(prompt, workspace.id, next.draft)!)!;
    expect(prepared.submissionId).toBe(command.submissionId);
    const pending = next.dispatch(prepared, host);
    next.begin({ kind: "skip" });
    await pending;
    expect(host.create).not.toHaveBeenCalled();
    expect(new FirstTaskSubmission(session).draft).toBeUndefined();
  });

  it("ignores corrupted storage and never treats extra fields as trusted", () => {
    const session = storage();
    session.setItem("", "not JSON");
    expect(new FirstTaskSubmission(session).draft).toBeUndefined();
    session.setItem(
      "",
      JSON.stringify({
        kind: "submit",
        prompt,
        submissionId: crypto.randomUUID(),
        workspaceId: "x",
        temporaryWorkspace: workspace,
        agentConfig: { shellAccess: true },
      }),
    );
    const restored = new FirstTaskSubmission(session);
    expect(restored.draft).not.toHaveProperty("temporaryWorkspace");
    expect(restored.draft).not.toHaveProperty("agentConfig");
    expect(restored.draft).not.toHaveProperty("kind");
  });
});

describe("localized first-task notices", () => {
  afterEach(() => {
    // Leave the shared language store as the suite found it.
    prepareLanguageRestore()(undefined);
  });

  it("resolves notices in the language current at emission time", async () => {
    await changeLanguage("es-ES");
    const controller = new FirstTaskSubmission();
    const command = controller.begin(action())!;
    expect(controller.workspaceChanged("other")).toBe(true);
    expect(controller.draft?.message).toBe(
      translate("es-ES", "onboarding.firstTask.workspaceChanged"),
    );
    expect(controller.draft?.message).not.toBe(FIRST_TASK_WORKSPACE_CHANGED);
    expect(command.kind).toBe("submit");
  });

  it("accepts an explicit resolver from the consumer", () => {
    const controller = new FirstTaskSubmission(undefined, (key) => translate("es-ES", key));
    controller.begin(action())!;
    expect(controller.workspaceChanged("other")).toBe(true);
    expect(controller.draft?.message).toBe(
      translate("es-ES", "onboarding.firstTask.workspaceChanged"),
    );
  });

  it("emits the route-changed notice from the catalog when the model route moved", async () => {
    const controller = new FirstTaskSubmission(undefined, (key) => translate("es-ES", key));
    const host = {
      ...fixture(),
      route: async () => ({ providerType: "openai" as const, modelKey: "chosen" }),
    };
    const command = controller.begin({
      kind: "submit",
      prompt,
      workspaceId: workspace.id,
      route: { providerType: "anthropic", modelKey: "other" },
    })!;
    await controller.dispatch(command, host);
    expect(host.create).not.toHaveBeenCalled();
    expect(controller.draft?.message).toBe(translate("es-ES", "onboarding.firstTask.routeChanged"));
  });

  it("maps emitted notices back to catalog keys in either language", () => {
    for (const key of [
      "onboarding.firstTask.workspaceChanged",
      "onboarding.firstTask.unconfirmed",
      "onboarding.firstTask.routeChanged",
      "onboarding.firstTask.couldNotCreateWorkspace",
    ] as const) {
      expect(matchFirstTaskMessageKey(translate("en", key))).toBe(key);
      expect(matchFirstTaskMessageKey(translate("es-ES", key))).toBe(key);
    }
  });

  it("leaves external error text unmapped", () => {
    expect(matchFirstTaskMessageKey("Lost acknowledgement")).toBeNull();
    expect(matchFirstTaskMessageKey("")).toBeNull();
  });
});
