import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pause from "../../../mcp/connector-pause";
import { notionRequest } from "../../../utils/notion-api";
import {
  dispatchExternal,
  externalRoute,
  retainBackgroundAction,
  withExternalAction,
} from "../external-action";

const scope = {
  workspaceId: "ws",
  taskId: "task",
  tool: "notion_action",
  route: "native",
} as const;
let store: pause.ConnectorPauseStore;
function suspend(serverId?: string) {
  store.pause({ workspaceId: "ws", serverId, reason: "incident" }, "operator", []);
}

describe("workspace emergency pause", () => {
  beforeEach(() => {
    store = new pause.ConnectorPauseStore(":memory:");
    vi.spyOn(pause, "connectorPauseStore").mockReturnValue(store);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({})),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    store.close();
  });

  it("classifies only known observations as reads and ignores agent assurances", () => {
    for (const name of [
      "run_command",
      "execute_code",
      "git_push",
      "browser_act_batch",
      "browser_evaluate",
      "canvas_eval",
      "browser_navigate",
      "gmail_action",
      "mailbox_action",
      "unrecognized_action",
    ]) {
      expect(
        externalRoute(name, { readOnly: true, action: "list", workspaceId: "other" }),
        name,
      ).toBeDefined();
    }
    for (const input of [
      { method: "POST" },
      { method: "HEAD", credentialId: "id" },
      { headers: { Authorization: "value" } },
      { body: "text" },
      { method: 1 },
    ]) {
      expect(externalRoute("http_request", input)).toBe("api");
    }
    for (const name of [
      "read_file",
      "write_file",
      "stop_process",
      "process_output",
      "browser_snapshot",
      "browser_tabs",
      "http_request",
    ]) {
      expect(externalRoute(name, {}), name).toBeUndefined();
    }
    expect(externalRoute("notion_action", { action: "get_page" })).toBeUndefined();
  });

  it("invalidates old native approval even if an operator already resumed", async () => {
    const send = (beforeSend?: () => void) =>
      withExternalAction(scope, () =>
        notionRequest(
          { enabled: true, apiKey: "fixture" },
          { method: "POST", path: "/pages", body: { title: "fixture" }, beforeSend },
        ),
      );
    await expect(
      send(() => {
        suspend();
        store.resume(store.status("ws").pauses[0], "operator");
      }),
    ).rejects.toThrow(/writes paused/);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.status("ws").calls).toEqual([]);
    await send();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("isolates concurrent task contexts while denying unscoped writes", async () => {
    const actions: string[] = [];
    const pending = ["ws", "other", undefined].map((workspaceId) =>
      withExternalAction({ ...scope, workspaceId }, async () => {
        await Promise.resolve();
        dispatchExternal(() => actions.push(workspaceId ?? "missing"));
      }),
    );
    suspend();
    expect((await Promise.allSettled(pending)).map((r) => r.status)).toEqual([
      "rejected",
      "fulfilled",
      "rejected",
    ]);
    expect(actions).toEqual(["other"]);
  });

  it("keeps a server pause local and stops a follow-up after the workspace pause", async () => {
    suspend("mcp-server");
    const submit = vi.fn();
    await expect(
      withExternalAction(scope, async () => {
        dispatchExternal(submit);
        suspend();
        await Promise.resolve();
        dispatchExternal(submit);
      }),
    ).rejects.toThrow(/writes paused/);
    expect(submit).toHaveBeenCalledOnce();
    expect(store.status("ws").calls).toMatchObject([
      { state: "unknown", serverId: "@agent/native" },
    ]);
  });

  it("tracks a background command until the child closes", async () => {
    const child = new EventEmitter() as ChildProcess;
    await withExternalAction({ ...scope, route: "shell", tool: "run_command" }, async () => {
      retainBackgroundAction(dispatchExternal(() => child));
    });
    suspend();
    expect(store.status("ws").calls).toMatchObject([{ state: "in_flight", taskId: "task" }]);
    child.emit("close", 0);
    expect(store.status("ws").calls).toMatchObject([{ state: "returned" }]);
  });

  it("preserves uncertain dispatch without persisting payloads", async () => {
    await withExternalAction({ ...scope, route: "api", tool: "http_request" }, async () =>
      dispatchExternal(() => ({ result: { status: 0, body: "private contents" } })),
    );
    const calls = store.status("ws").calls;
    expect(calls).toMatchObject([{ state: "unknown", serverId: "@agent/api" }]);
    expect(JSON.stringify(calls)).not.toContain("private contents");
  });

  it("does not submit when the journal is unavailable", async () => {
    const submit = vi.fn();
    await expect(
      withExternalAction(scope, async () => {
        store.close();
        dispatchExternal(submit);
      }),
    ).rejects.toThrow();
    expect(submit).not.toHaveBeenCalled();
    store = new pause.ConnectorPauseStore(":memory:");
  });
});
