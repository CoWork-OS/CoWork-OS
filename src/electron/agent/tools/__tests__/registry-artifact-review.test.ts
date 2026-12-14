import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/cowork-fixture", isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));
import { ToolRegistry } from "../registry";

function registry() {
  const instance = Object.create(ToolRegistry.prototype) as Any;
  const root = path.resolve("/tmp/cowork-review-authority");
  Object.assign(instance, {
    taskId: "task",
    workspace: {
      id: "local",
      path: root,
      permissions: { read: true, write: true, shell: false, network: false },
    },
    isTaskComputerSelected: vi.fn(() => false),
    isToolAllowed: vi.fn(() => true),
    isDeniedByTaskRestrictions: vi.fn(() => false),
    assertApplicationRecoveryBoundary: vi.fn(),
    assertResponsibilityPolicy: vi.fn(),
    getApprovalTypeForTool: vi.fn(() => null),
    fileTools: { authorizeApplicationPath: vi.fn(async (name: string) => path.join(root, name)) },
    daemon: {
      evaluateToolPermission: vi.fn(async () => ({
        decision: "allow",
        reason: { summary: "allowed", type: "default" },
      })),
      requestApproval: vi.fn(),
    },
  });
  return instance;
}

describe("non-interactive artifact inspection authority", () => {
  it("uses both read policies and the full project path check", async () => {
    const r = registry();
    expect(await r.canReviewLocalArtifact("exports/review.pdf")).toBe(true);
    expect(
      r.daemon.evaluateToolPermission.mock.calls.map((call: Any[]) => call[1].toolName),
    ).toEqual(["read_file", "get_file_info"]);
    expect(r.daemon.evaluateToolPermission.mock.calls[1][1]).toMatchObject({
      details: { params: { path: "exports/review.pdf", inspectArtifact: true } },
      allowPersistence: false,
    });
    expect(r.fileTools.authorizeApplicationPath).toHaveBeenCalledWith("exports/review.pdf", "read");
    expect(r.daemon.requestApproval).not.toHaveBeenCalled();
  });

  it.each([
    "guest",
    "unreadable",
    "allowlist",
    "task",
    "policy",
    "approval",
    "ask",
    "deny",
    "unavailable",
    "recovery",
    "responsibility",
    "traversal",
    "absolute",
    "changed guest",
  ])("stops before examining the path under %s", async (mode) => {
    const r = registry();
    if (mode === "guest") r.isTaskComputerSelected.mockReturnValue(true);
    if (mode === "changed guest")
      r.isTaskComputerSelected.mockReturnValueOnce(false).mockReturnValue(true);
    if (mode === "unreadable") r.workspace.permissions.read = false;
    if (mode === "allowlist")
      r.isToolAllowed.mockImplementation((name: string) => name === "read_file");
    if (mode === "task")
      r.isDeniedByTaskRestrictions.mockImplementation((name: string) => name === "get_file_info");
    if (mode === "approval") r.getApprovalTypeForTool.mockReturnValue("external_file_access");
    if (mode === "policy")
      r.daemon.evaluateToolPermission.mockRejectedValue(new Error("not available"));
    if (mode === "recovery")
      r.assertApplicationRecoveryBoundary.mockRejectedValue(new Error("outside boundary"));
    if (mode === "responsibility")
      r.assertResponsibilityPolicy.mockRejectedValue(new Error("blocked"));
    if (mode === "unavailable") r.daemon.evaluateToolPermission = undefined;
    if (mode === "deny" || mode === "ask")
      r.daemon.evaluateToolPermission.mockResolvedValue({
        decision: mode,
        reason: { type: "rule", summary: "outside policy" },
      });
    const file =
      mode === "traversal"
        ? "../review.pdf"
        : mode === "absolute"
          ? path.resolve("/tmp/review.pdf")
          : "review.pdf";
    expect(await r.canReviewLocalArtifact(file)).toBe(false);
    expect(r.fileTools.authorizeApplicationPath).not.toHaveBeenCalled();
    expect(r.daemon.requestApproval).not.toHaveBeenCalled();
  });

  it("refuses a project denial or redirection", async () => {
    const r = registry();
    r.fileTools.authorizeApplicationPath
      .mockRejectedValueOnce(new Error("project boundary"))
      .mockResolvedValueOnce(path.resolve("/tmp/other.pdf"));
    expect(await r.canReviewLocalArtifact("review.pdf")).toBe(false);
    expect(await r.canReviewLocalArtifact("review.pdf")).toBe(false);
    expect(r.daemon.requestApproval).not.toHaveBeenCalled();
  });
});
