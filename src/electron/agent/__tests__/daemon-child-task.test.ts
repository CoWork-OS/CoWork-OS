import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
import { PermissionSettingsManager } from "../../security/permission-settings-manager";

describe("AgentDaemon.createChildTask", () => {
  it.each([true, false])(
    "relays bounded web research asks only for interactive parents (%s)",
    async (interactive) => {
      const parent = {
        id: "parent",
        status: "executing",
        agentConfig: { allowUserInput: interactive },
      };
      const taskRepo = {
        findById: vi.fn(() => parent),
        update: vi.fn(),
        create: vi.fn((task: Any) => ({ id: "child", ...task })),
      };
      const daemonLike = {
        taskRepo,
        startTask: vi.fn(),
        ensureCollaborativeRunForParentTask: vi.fn(),
      } as Any;
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Official research",
        prompt: "Research public pricing",
        workspaceId: "ws",
        parentTaskId: "parent",
        agentType: "sub",
        workerRole: "web_researcher",
      });
      expect(child.agentConfig.teamWorkItemLane === true).toBe(interactive);
      expect(child.agentConfig.allowUserInput).toBe(interactive);
      expect(child.agentConfig.allowedTools).toContain("web_fetch");
      expect(child.agentConfig.allowedTools).not.toContain("run_command");
      expect(child.agentConfig.shellAccess).toBe(false);
    },
  );

  it("keeps a child within every access limit its parent works under", async () => {
    const taskRepo = {
      findById: vi.fn(() => ({
        id: "parent",
        status: "executing",
        agentConfig: {
          accessCeilingProfileId: "ask_for_approval",
          inheritedAccessCeilingProfileIds: ["approve_for_me"],
        },
      })),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({ id: "child", ...task })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;
    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Helper",
      prompt: "Help",
      workspaceId: "ws",
      parentTaskId: "parent",
      agentType: "sub",
      // A caller can't lift the limits by passing its own.
      agentConfig: {
        accessCeilingProfileId: "full_access",
        inheritedAccessCeilingProfileIds: [],
      } as Any,
    });
    expect(child.agentConfig.accessCeilingProfileId).toBeUndefined();
    expect(child.agentConfig.inheritedAccessCeilingProfileIds).toEqual([
      "ask_for_approval",
      "approve_for_me",
    ]);
  });

  it("lets sub-agents of an automated task follow its model setting, without a stored model", async () => {
    const childOf = async (parent: Any, agentConfig?: Any) => {
      const daemonLike = {
        taskRepo: {
          findById: vi.fn(() => ({ id: "parent", status: "executing", ...parent })),
          update: vi.fn(),
          create: vi.fn((task: Any) => ({ id: "child", ...task })),
        },
        startTask: vi.fn(),
        ensureCollaborativeRunForParentTask: vi.fn(),
      } as Any;
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Helper",
        prompt: "Help",
        workspaceId: "ws",
        parentTaskId: "parent",
        agentType: "sub",
        agentConfig,
      });
      return child.agentConfig;
    };
    const first = await childOf({ source: "cron" });
    expect(first.automatedTaskModel).toBe(true);
    expect(first.modelPinned).toBeUndefined();
    // A sub-agent's own sub-agent too.
    expect((await childOf({ agentConfig: first })).automatedTaskModel).toBe(true);
    const pin = { providerType: "openai", modelKey: "gpt-main", modelPinned: true };
    const withPin = await childOf({ source: "cron", agentConfig: pin });
    expect(withPin?.automatedTaskModel).toBeUndefined();
    const own = await childOf({ source: "manual" }, { automatedTaskModel: true });
    expect(own?.automatedTaskModel).toBeUndefined();
  });

  it("keeps connectors the user turned off for the parent off for the child", async () => {
    const taskRepo = {
      findById: vi.fn(() => ({
        id: "parent",
        status: "executing",
        agentConfig: { connectorsOff: ["server-slack"] },
      })),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({ id: "child", ...task })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;
    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Helper",
      prompt: "Help",
      workspaceId: "ws",
      parentTaskId: "parent",
      agentType: "sub",
      // A caller can add to the list, never shorten it.
      agentConfig: { connectorsOff: ["server-jira"] } as Any,
    });
    expect(child.agentConfig.connectorsOff).toEqual(["server-slack", "server-jira"]);
  });

  it("keeps a child on no more computer than the bot that delegated it", async () => {
    const taskRepo = {
      findById: vi.fn(() => ({
        id: "parent",
        status: "executing",
        assignedAgentRoleId: "bot-1",
        agentConfig: { inheritedBotWorksOn: "this_computer" },
      })),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({ id: "child", ...task })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
      getAgentRoleById: vi.fn(() => ({ id: "bot-1", worksOn: "browser" })),
    } as Any;
    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Helper",
      prompt: "Help",
      workspaceId: "ws",
      parentTaskId: "parent",
      agentType: "sub",
      // A caller can't widen it by passing its own.
      agentConfig: { inheritedBotWorksOn: "auto" } as Any,
    });
    expect(child.agentConfig.inheritedBotWorksOn).toBe("browser");
  });

  it.each([false, undefined, true])(
    "inherits parent channel sender evidence without child override (%s)",
    async (owner) => {
      const taskRepo = {
        findById: vi.fn().mockReturnValue({
          id: "parent-1",
          agentConfig: {
            originChannel: "telegram",
            gatewayContext: "private",
            gatewaySenderIsOwner: owner,
            gatewaySenderRef: "gateway:telegram:contact",
            ...(owner ? {} : { gatewayRequester: { name: "Dana", channel: "telegram" } }),
          },
        }),
        update: vi.fn(),
        create: vi.fn((task: Any) => ({ id: "child-1", ...task })),
      };
      const daemonLike = {
        taskRepo,
        startTask: vi.fn(),
        ensureCollaborativeRunForParentTask: vi.fn(),
      } as Any;
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Child",
        prompt: "Inspect work",
        workspaceId: "ws-1",
        parentTaskId: "parent-1",
        agentType: "sub",
        agentConfig: {
          originChannel: "slack",
          gatewaySenderIsOwner: !owner,
          gatewaySenderRef: "forged-owner",
          gatewayRequester: { name: "The boss", channel: "slack" },
          retainMemory: true,
          allowSharedContextMemory: true,
        },
      });
      expect(child.agentConfig).toMatchObject({
        originChannel: "telegram",
        gatewaySenderIsOwner: owner === true,
        gatewaySenderRef: "gateway:telegram:contact",
        allowSharedContextMemory: false,
      });
      expect(child.agentConfig.gatewayRequester).toEqual(
        owner ? undefined : { name: "Dana", channel: "telegram" },
      );
    },
  );

  it("persists the original child prompt as rawPrompt", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue(undefined),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Architect",
      prompt: "Build the public portal and constitution.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
    });

    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Build the public portal and constitution.",
        rawPrompt: "Build the public portal and constitution.",
      }),
      undefined,
    );
    expect(child.rawPrompt).toBe("Build the public portal and constitution.");
    expect(daemonLike.ensureCollaborativeRunForParentTask).toHaveBeenCalledWith("parent-1");
  });

  it("does not materialize an ad-hoc team run for orchestrator-owned team children", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue(undefined),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Reviewer",
      prompt: "Review the patch.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      teamRunId: "team-run-1",
      teamItemId: "team-item-1",
    });

    expect(daemonLike.ensureCollaborativeRunForParentTask).not.toHaveBeenCalled();
  });

  it("keeps team work item researcher lanes shell-capable while denying file mutation", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue(undefined),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Team lane",
      prompt: "Research the market.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      workerRole: "researcher",
      teamRunId: "team-run-1",
      teamItemId: "team-item-1",
      agentConfig: { teamWorkItemLane: true },
    });

    expect(child.agentConfig?.readOnlyExecution).toBeUndefined();
    expect(child.agentConfig?.permissionMode).not.toBe("plan");
    expect(child.agentConfig?.toolRestrictions).toContain("delete_file");
    expect(child.agentConfig?.toolRestrictions).toContain("group:write");
    expect(child.agentConfig?.toolRestrictions).not.toContain("group:destructive");
  });

  it("keeps a researcher read-only when its parent and caller request bypass", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          accessProfileId: "full_access",
          permissionMode: "bypass_permissions",
          shellAccess: true,
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Researcher",
      prompt: "Inventory untracked files.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      workerRole: "researcher",
      agentConfig: {
        accessProfileId: "full_access",
        permissionMode: "bypass_permissions",
        shellAccess: true,
        readOnlyExecution: false,
        toolRestrictions: [],
        externalRuntime: {
          kind: "acpx",
          agent: "codex",
          sessionMode: "persistent",
          outputMode: "json",
          permissionMode: "approve-all",
        },
      },
    });

    expect(child.agentConfig).toEqual(
      expect.objectContaining({
        readOnlyExecution: true,
        permissionMode: "plan",
        shellAccess: false,
      }),
    );
    expect(child.agentConfig?.accessProfileId).toBeUndefined();
    expect(child.agentConfig?.externalRuntime).toBeUndefined();
    expect(child.agentConfig?.toolRestrictions).toEqual(
      expect.arrayContaining([
        "group:write",
        "group:destructive",
        "group:system",
        "group:memory",
        "browser_click",
        "gmail_send_email",
      ]),
    );
  });

  it("inherits full-access shell permission for child tasks", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          permissionMode: "bypass_permissions",
          shellAccess: true,
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Worker",
      prompt: "Run the delegated implementation.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      agentConfig: {
        maxTurns: 20,
      },
    });

    expect(child.agentConfig).toEqual(
      expect.objectContaining({
        permissionMode: "bypass_permissions",
        shellAccess: true,
      }),
    );
  });

  it("keeps a verifier read-only when the parent bypasses permissions", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          permissionMode: "bypass_permissions",
          shellAccess: true,
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Verifier",
      prompt: "Check the delegated result.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      workerRole: "verifier",
      agentConfig: {
        permissionMode: "bypass_permissions",
        shellAccess: true,
      },
    });

    expect(child.agentConfig).toEqual(
      expect.objectContaining({
        permissionMode: "plan",
        shellAccess: false,
      }),
    );
    expect(child.agentConfig?.toolRestrictions).toEqual(
      expect.arrayContaining([
        "group:write",
        "group:destructive",
        "group:system",
        "gmail_send_email",
      ]),
    );
  });

  it("keeps a read-only researcher helper bounded through child permission merging", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          permissionMode: "bypass_permissions",
          shellAccess: true,
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Entropy researcher",
      prompt: "Inspect the supplied evidence.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      workerRole: "researcher",
      agentConfig: {
        readOnlyExecution: true,
        permissionMode: "bypass_permissions",
        shellAccess: true,
        externalRuntime: {
          kind: "acpx",
          agent: "codex",
          sessionMode: "persistent",
          outputMode: "json",
          permissionMode: "approve-all",
        },
      },
    });

    expect(child.agentConfig).toEqual(
      expect.objectContaining({
        readOnlyExecution: true,
        permissionMode: "plan",
        shellAccess: false,
      }),
    );
    expect(child.agentConfig?.externalRuntime).toBeUndefined();
    expect(child.agentConfig?.toolRestrictions).toEqual(
      expect.arrayContaining(["group:destructive", "group:system", "group:memory"]),
    );
  });

  it("does not retain the inherited full-access profile for a verifier", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          accessProfileId: "full_access",
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Verifier",
      prompt: "Check the delegated result.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      workerRole: "verifier",
    });

    expect(child.agentConfig?.accessProfileId).toBeUndefined();
    expect(child.agentConfig?.permissionMode).toBe("plan");
    expect(child.agentConfig?.shellAccess).toBe(false);
  });

  it("does not let a legacy child permission mode bypass a parent ceiling", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: { permissionMode: "default" },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const loadSettings = vi.spyOn(PermissionSettingsManager, "loadSettings").mockReturnValue({
      version: 1,
      defaultMode: "default",
      defaultShellEnabled: false,
      defaultPermissionAccess: "default",
      defaultAccessProfileId: "ask_for_approval",
      accessProfiles: [],
      rules: [],
    });
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    try {
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Restricted worker",
        prompt: "Inspect the repository.",
        workspaceId: "ws-1",
        parentTaskId: "parent-1",
        agentType: "sub",
        agentConfig: { permissionMode: "bypass_permissions" },
      });

      expect(child.agentConfig?.permissionMode).toBe("default");
    } finally {
      loadSettings.mockRestore();
    }
  });

  it("allows a child to select a strictly narrower profile than an explicit parent profile", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        workspaceId: "ws-1",
        agentConfig: { accessProfileId: "ask_for_approval" },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const workspaceRepo = {
      findById: vi.fn().mockReturnValue({
        id: "ws-1",
        name: "Workspace",
        path: "/tmp/workspace",
        permissions: {
          read: true,
          write: true,
          delete: true,
          network: true,
          shell: true,
          sandboxType: "none",
          allowedPaths: [],
        },
      }),
    };
    const narrowProfile = {
      id: "read_only_local",
      label: "Read only local",
      description: "Read-only local worker",
      sandbox: "read-only",
      approval: "untrusted",
      reviewer: "user",
      network: "disabled",
      shellAccess: false,
    };
    const loadSettings = vi.spyOn(PermissionSettingsManager, "loadSettings").mockReturnValue({
      version: 1,
      defaultMode: "default",
      defaultShellEnabled: false,
      defaultPermissionAccess: "default",
      defaultAccessProfileId: "ask_for_approval",
      accessProfiles: [narrowProfile],
      rules: [],
    });
    const daemonLike = {
      taskRepo,
      workspaceRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    try {
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Read-only worker",
        prompt: "Inspect the repository.",
        workspaceId: "ws-1",
        parentTaskId: "parent-1",
        agentType: "sub",
        agentConfig: { accessProfileId: narrowProfile.id },
      });

      expect(child.agentConfig?.accessProfileId).toBe(narrowProfile.id);
      expect(child.agentConfig?.permissionMode).not.toBe("bypass_permissions");
    } finally {
      loadSettings.mockRestore();
    }
  });

  it("rejects a child custom profile that adds scope beyond an unscoped parent", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        workspaceId: "ws-1",
        agentConfig: {},
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const customProfile = {
      id: "shared_docs",
      label: "Shared docs",
      description: "Adds an external root.",
      sandbox: "workspace-write",
      approval: "on-request",
      reviewer: "user",
      network: "on-request",
      workspaceRoots: ["../shared-docs"],
    };
    const loadSettings = vi.spyOn(PermissionSettingsManager, "loadSettings").mockReturnValue({
      version: 1,
      defaultMode: "default",
      defaultShellEnabled: false,
      defaultPermissionAccess: "default",
      defaultAccessProfileId: "ask_for_approval",
      accessProfiles: [customProfile],
      rules: [],
    });
    const daemonLike = {
      taskRepo,
      workspaceRepo: {
        findById: vi.fn().mockReturnValue({
          id: "ws-1",
          name: "Workspace",
          path: "/tmp/workspace",
          permissions: {
            read: true,
            write: true,
            delete: true,
            network: true,
            shell: true,
            sandboxType: "none",
            allowedPaths: [],
          },
        }),
      },
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    try {
      const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
        title: "Scoped worker",
        prompt: "Read the shared docs.",
        workspaceId: "ws-1",
        parentTaskId: "parent-1",
        agentType: "sub",
        agentConfig: { accessProfileId: customProfile.id },
      });

      expect(child.agentConfig?.accessProfileId).toBeUndefined();
      expect(child.agentConfig?.permissionMode).toBe("default");
    } finally {
      loadSettings.mockRestore();
    }
  });

  it("preserves separate external runtime consent under inherited full access", async () => {
    const taskRepo = {
      findById: vi.fn().mockReturnValue({
        id: "parent-1",
        agentConfig: {
          permissionMode: "bypass_permissions",
          shellAccess: true,
        },
      }),
      update: vi.fn(),
      create: vi.fn((task: Any) => ({
        id: "child-task-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...task,
      })),
    };
    const daemonLike = {
      taskRepo,
      startTask: vi.fn(),
      ensureCollaborativeRunForParentTask: vi.fn(),
    } as Any;

    const child = await AgentDaemon.prototype.createChildTask.call(daemonLike, {
      title: "Codex CLI Agent",
      prompt: "Run the delegated implementation.",
      workspaceId: "ws-1",
      parentTaskId: "parent-1",
      agentType: "sub",
      agentConfig: {
        externalRuntime: {
          kind: "acpx",
          agent: "codex",
          sessionMode: "persistent",
          outputMode: "json",
          permissionMode: "approve-reads",
        },
      },
    });

    expect(child.agentConfig?.externalRuntime?.permissionMode).toBe("approve-reads");
  });

  it("stamps the agent's access limit on its tasks, persists it, and clears it with the role", () => {
    let stored: Any = { id: "task-1", agentConfig: { modelKey: "m" } };
    let role: Any = {
      id: "role-bot",
      name: "bot",
      displayName: "Bot",
      accessProfileId: "ask_for_approval",
    };
    const daemonLike = {
      agentRoleRepo: { findById: vi.fn(() => role) },
      taskRepo: {
        findById: vi.fn(() => stored),
        update: vi.fn((_id: string, patch: Any) => {
          stored = { ...stored, ...patch };
        }),
      },
    } as Any;
    const apply = (task: Any) =>
      (AgentDaemon.prototype as Any).applyAgentRoleOverrides.call(daemonLike, task);

    const limited = apply({ ...stored, assignedAgentRoleId: "role-bot" });
    expect(limited.changed).toBe(true);
    expect(limited.task.agentConfig.accessCeilingProfileId).toBe("ask_for_approval");
    expect(stored.agentConfig).toEqual({
      modelKey: "m",
      accessCeilingProfileId: "ask_for_approval",
    });

    role = { ...role, accessProfileId: undefined };
    const cleared = apply({ ...stored, assignedAgentRoleId: "role-bot" });
    expect(cleared.task.agentConfig.accessCeilingProfileId).toBeUndefined();
    expect(stored.agentConfig).toEqual({ modelKey: "m" });
  });

  it("normalizes legacy read-only system role restrictions so shell permission can carry to subagents", () => {
    const daemonLike = {
      agentRoleRepo: {
        findById: vi.fn().mockReturnValue({
          id: "role-reviewer",
          name: "reviewer",
          displayName: "Code Reviewer",
          isSystem: true,
          toolRestrictions: { deniedTools: ["group:write", "group:destructive"] },
        }),
      },
    } as Any;

    const result = (AgentDaemon.prototype as Any).applyAgentRoleOverrides.call(daemonLike, {
      id: "task-1",
      assignedAgentRoleId: "role-reviewer",
      agentConfig: { toolRestrictions: ["group:destructive"] },
    });

    expect(result.changed).toBe(true);
    expect(result.task.agentConfig.toolRestrictions).toContain("group:write");
    expect(result.task.agentConfig.toolRestrictions).toContain("delete_file");
    expect(result.task.agentConfig.toolRestrictions).not.toContain("group:destructive");
  });

  it("enforces the read-only helper boundary while preserving the researcher role", async () => {
    const createChildTask = vi.fn().mockResolvedValue({ id: "child-task-1" });
    const carryUntrustedSources = vi.fn();
    const daemonLike = {
      createChildTask,
      carryUntrustedSources,
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "child-task-1",
          status: "completed",
          resultSummary: "done",
        }),
      },
    } as Any;

    const result = await (AgentDaemon.prototype as Any).runReadOnlyChildTaskAndWait.call(
      daemonLike,
      {
        parentTask: {
          id: "parent-1",
          workspaceId: "ws-1",
          depth: 0,
          agentConfig: { permissionMode: "bypass_permissions", shellAccess: true },
        },
        title: "Read-only check",
        prompt: "Check git state.",
        timeoutMs: 10,
        workerRole: "researcher",
        agentConfig: {
          permissionMode: "bypass_permissions",
          shellAccess: true,
          readOnlyExecution: false,
          externalRuntime: {
            kind: "acpx",
            agent: "codex",
            sessionMode: "persistent",
            outputMode: "json",
            permissionMode: "approve-all",
          },
        },
      },
    );

    expect(result.status).toBe("completed");
    // The helper's report goes back to the parent, which takes on what the helper read.
    expect(carryUntrustedSources).toHaveBeenCalledWith("child-task-1", "parent-1");
    expect(createChildTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workerRole: "researcher",
        agentConfig: expect.objectContaining({
          readOnlyExecution: true,
          permissionMode: "plan",
          shellAccess: false,
          toolRestrictions: expect.arrayContaining([
            "group:destructive",
            "group:system",
            "group:memory",
          ]),
        }),
      }),
    );
    expect(createChildTask.mock.calls[0][0].agentConfig.externalRuntime).toBeUndefined();
  });

  it("configures verifier helper children as read-only", async () => {
    const createChildTask = vi.fn().mockResolvedValue({ id: "child-task-1" });
    const daemonLike = {
      createChildTask,
      carryUntrustedSources: vi.fn(),
      taskRepo: {
        findById: vi.fn().mockReturnValue({
          id: "child-task-1",
          status: "completed",
          resultSummary: "VERDICT: PASS",
        }),
      },
    } as Any;

    const result = await (AgentDaemon.prototype as Any).runReadOnlyChildTaskAndWait.call(
      daemonLike,
      {
        parentTask: {
          id: "parent-1",
          workspaceId: "ws-1",
          depth: 0,
          agentConfig: { permissionMode: "bypass_permissions", shellAccess: true },
        },
        title: "Verification check",
        prompt: "Verify the result.",
        timeoutMs: 10,
        workerRole: "verifier",
      },
    );

    expect(result.status).toBe("completed");
    expect(createChildTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workerRole: "verifier",
        agentConfig: expect.objectContaining({
          permissionMode: "plan",
          shellAccess: false,
          toolRestrictions: expect.arrayContaining(["group:destructive"]),
        }),
      }),
    );
  });

  describe("waiting for a read-only helper", () => {
    /** `progress` lists when the child records an event, `states` when its status changes. */
    async function wait(options: {
      states: Array<[number, string]>;
      progress?: number[];
      timeoutMs?: number;
      idleTimeoutMs?: number;
      asksUntil?: number;
    }) {
      vi.useFakeTimers();
      try {
        const start = Date.now();
        const elapsed = () => Date.now() - start;
        const cancelTask = vi.fn().mockResolvedValue(undefined);
        const daemonLike = {
          cancelTask,
          createChildTask: vi.fn().mockResolvedValue({ id: "child" }),
          carryUntrustedSources: vi.fn(),
          hasPendingUserDecisionForTask: () => elapsed() < (options.asksUntil ?? 0),
          pictureConsentCards: { isWaiting: () => false },
          eventRepo: {
            findByTaskIdAndTypes: () =>
              (options.progress ?? [])
                .filter((at) => at <= elapsed())
                .slice(-1)
                .map((at) => ({ timestamp: start + at })),
          },
          taskRepo: {
            findById: () => ({
              id: "child",
              status: options.states.filter(([at]) => at <= elapsed()).at(-1)![1],
              resultSummary: "VERDICT: PASS",
            }),
          },
        } as Any;
        let endedAt = 0;
        const run = (AgentDaemon.prototype as Any).runReadOnlyChildTaskAndWait
          .call(daemonLike, {
            parentTask: { id: "parent", workspaceId: "ws", depth: 0 },
            title: "Check",
            prompt: "Check it.",
            workerRole: "verifier",
            timeoutMs: options.timeoutMs,
            idleTimeoutMs: options.idleTimeoutMs,
          })
          .then((result: Any) => {
            endedAt = elapsed();
            return result.status;
          });
        await vi.advanceTimersByTimeAsync(3_600_000);
        const stopReason = cancelTask.mock.calls[0]?.[1]?.systemReason;
        return {
          status: await run,
          seconds: Math.round(endedAt / 1000),
          ...(stopReason ? { stopReason } : {}),
        };
      } finally {
        vi.useRealTimers();
      }
    }
    const limits = { timeoutMs: 600_000, idleTimeoutMs: 150_000 };
    const stoppedAfter = (seconds: number) =>
      `Stopped because its time limit of ${seconds} seconds ran out`;
    const every = (step: number, until: number) =>
      Array.from({ length: Math.floor(until / step) }, (_, i) => (i + 1) * step);

    it("lets a check that keeps working finish after two minutes", async () => {
      const states: Array<[number, string]> = [
        [0, "executing"],
        [297_000, "completed"],
      ];
      const result = await wait({ ...limits, states, progress: every(68_000, 297_000) });
      expect(result).toEqual({ status: "completed", seconds: 297 });
    });

    it("ends a check that stops making progress", async () => {
      const result = await wait({ ...limits, states: [[0, "executing"]], progress: [40_000] });
      expect(result).toEqual({ status: "timeout", seconds: 190, stopReason: stoppedAfter(190) });
    });

    it("ends a check that never stops working at the upper limit", async () => {
      const progress = every(10_000, 3_600_000);
      const result = await wait({ ...limits, states: [[0, "executing"]], progress });
      // The child is seen running on the first look, and the wait looks once a second.
      expect(result).toEqual({ status: "timeout", seconds: 601, stopReason: stoppedAfter(601) });
    });

    it("does not count time in the queue against the check", async () => {
      const states: Array<[number, string]> = [
        [0, "queued"],
        [500_000, "executing"],
        [900_000, "completed"],
      ];
      const result = await wait({ ...limits, states, progress: every(100_000, 900_000) });
      expect(result).toEqual({ status: "completed", seconds: 900 });
    });

    it("ends the wait for a check that never leaves the queue", async () => {
      const result = await wait({ ...limits, states: [[0, "queued"]] });
      expect(result).toEqual({ status: "timeout", seconds: 600, stopReason: stoppedAfter(600) });
    });

    it("does not take a question to the person for a stuck check", async () => {
      const states: Array<[number, string]> = [
        [0, "executing"],
        [420_000, "completed"],
      ];
      const result = await wait({ ...limits, states, asksUntil: 400_000 });
      expect(result).toEqual({ status: "completed", seconds: 420 });
    });

    it("applies a plain limit as given, progress or not", async () => {
      const progress = every(10_000, 3_600_000);
      const result = await wait({ timeoutMs: 120_000, states: [[0, "queued"]], progress });
      expect(result).toEqual({ status: "timeout", seconds: 120, stopReason: stoppedAfter(120) });
    });
  });
});
