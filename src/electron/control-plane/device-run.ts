import {
  allocateOriginal,
  originalNeedsOwnership,
  originalRetained,
  retireOriginal,
  originalRetired,
} from "../agent/device-run-ownership";
import type Database from "better-sqlite3";
import { z } from "zod";
import { BUILTIN_ACCESS_PROFILE_IDS } from "../../shared/access-profiles";
import { isApprovalDecisionQuestionId } from "../../shared/approval-draft-presentation";
import { isConnectorConnectInputRequest } from "../../shared/connector-connect";
import {
  DEVICE_RUN,
  deviceRunRef,
  type DeviceRunSnapshot,
  runParticipation,
  deviceRunContext,
  digest,
  fileBatch,
  fileRevision,
  folderRevision,
  fileChunk,
  reusePlan,
  chunkOffset,
  handoff,
} from "../../shared/device-run";
import { isPactAuthorizationInputRequest } from "../../shared/pact";
import { isProtectedCredentialInputRequest } from "../../shared/protected-credential-card";
import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import { migrationCandidate } from "../agent/device-run-migration";
import { containsSecret, redactSecrets } from "../memory/sensitive-content";
import { runFiles, contentHash } from "./device-run-files";
import { presentApprovalRevision } from "../agent/approval-revision";
import type { AgentDaemon } from "../agent/daemon";
import { USER_TYPED_TASK_PROMPT } from "../agent/task-prompt-provenance";
import {
  ApprovalRepository,
  TaskEventReplayRepository,
  ToolAttemptRepository,
  TaskRepository,
  InputRequestRepository,
  WorkspaceRepository,
} from "../database/repository-facades";
import { applyDefaultAccessProfile } from "../security/access-profile-resolver";
import { PermissionSettingsManager } from "../security/permission-settings-manager";
import { InputRequestResponseSchema } from "../utils/validation";
import { sanitizeForBroadcast } from "./broadcast-payload";
import { ErrorCodes } from "./protocol";
import type { ControlPlaneServer } from "./server";
import { TaskAdmissionService } from "./task-admission-service";

const start = deviceRunRef.extend({
  participation: runParticipation.optional(),
  executionMode: z.enum(["plan", "execute"]).default("execute"),
  prompt: z.string().trim().min(1).max(16000),
});
const respond = deviceRunRef.extend({
  taskId: z.string().uuid(),
  revision: z.number().int(),
  decision: z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("approval"),
        id: z.string().uuid(),
        revisionHash: z.string().regex(/^[a-f0-9]{64}$/),
        approved: z.boolean(),
      })
      .strict(),
    z
      .object({
        kind: z.literal("input"),
        id: z.string().uuid(),
        answers: InputRequestResponseSchema.shape.answers.unwrap(),
      })
      .strict(),
  ]),
});

const bound = deviceRunRef.extend({ taskId: z.string().uuid() });
const command = z.discriminatedUnion("method", [
  z.object({
    method: z.literal(DEVICE_RUN.pulse),
    params: deviceRunRef.extend({
      slot: runParticipation.shape.slot,
      decision: z
        .object({ taskId: z.string().uuid(), action: z.enum(["retain", "retire"]) })
        .strict()
        .optional(),
    }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.probe),
    params: deviceRunRef.extend({ participation: runParticipation }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.exchange),
    params: deviceRunRef.extend({
      slot: runParticipation.shape.slot,
      known: z.array(digest).max(256),
    }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.describeFile),
    params: bound.extend({ file: fileRevision }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.readChunk),
    params: bound.extend({ file: fileRevision, offset: chunkOffset }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.receiveChunk),
    params: bound.extend({
      source: runParticipation.shape.slot,
      file: fileRevision,
      chunk: fileChunk.optional(),
      reuse: reusePlan.optional(),
    }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.publishFolder),
    params: bound.extend({ source: runParticipation.shape.slot, manifest: folderRevision }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.deliver),
    params: bound.extend({ source: runParticipation.shape.slot, files: fileBatch }),
  }),
  z.object({
    method: z.literal(DEVICE_RUN.release),
    params: bound.extend({
      targetTaskId: z.string().uuid(),
      promptHash: digest,
      executionMode: handoff.shape.executionMode,
    }),
  }),
  z.object({ method: z.literal(DEVICE_RUN.accept), params: bound.extend({ transfer: handoff }) }),
  z.object({ method: z.literal(DEVICE_RUN.start), params: start }),
  z.object({ method: z.literal(DEVICE_RUN.get), params: deviceRunRef }),
  z.object({ method: z.literal(DEVICE_RUN.respond), params: respond }),
]);

type Host = Pick<
  AgentDaemon,
  | "cancelTask"
  | "releaseDeviceRunTask"
  | "createTaskIdempotent"
  | "startAdmittedTask"
  | "respondToApproval"
  | "respondToInputRequest"
>;

// Both desktop and headless hosts resolve the member from their own durable receipt.
// Successors use their own admission key and the destination’s access profile.
export async function deviceRunRequest(
  db: Database.Database,
  host: Host,
  method: string,
  raw: unknown,
) {
  const request = command.safeParse({ method, params: raw });
  if (!request.success)
    throw { code: ErrorCodes.INVALID_PARAMS, message: "Invalid device run request" };
  const { method: action, params: ref } = request.data;
  const { runId, workspaceId } = ref;
  const operationKey = `device-run:${runId}`;
  if (action === DEVICE_RUN.start || action === DEVICE_RUN.probe) {
    const workspace = await new WorkspaceRepository(db).findById(workspaceId);
    if (!workspace || workspace.isTemp)
      throw new Error("Select an available workspace on this device.");
    if (ref.participation?.failover && !ref.participation.migrate)
      throw new Error("Failover requires migration.");
    const agentConfig = applyDefaultAccessProfile(
      {
        accessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
        executionMode: action === DEVICE_RUN.start ? ref.executionMode : "execute",
        ...(ref.participation?.failover
          ? { worktreeMode: "local" as const, collaborativeMode: false }
          : {}),
        ...(ref.participation ? { deviceRun: { ...ref.participation, groupId: runId } } : {}),
      },
      PermissionSettingsManager.loadSettings(),
    );
    if (ref.participation?.sync)
      await runFiles(workspace, { agentConfig }, runId).ensureRunFolders();
    if (action === DEVICE_RUN.probe) return { ready: true };
    const { task } = await host.createTaskIdempotent({
      operationKey,
      workspaceId,
      prompt: ref.prompt,
      title: ref.prompt.length > 100 ? ref.prompt.slice(0, 99) + "…" : ref.prompt,
      agentConfig,
      source: "api",
      ...USER_TYPED_TASK_PROMPT,
      requestIdentity: ref,
      autoStart: false,
    });
    if (!originalRetired(task.id)) await host.startAdmittedTask(operationKey, task.id);
    return { taskId: task.id };
  }

  const receipt = await new TaskAdmissionService(db).getByOperationKey(operationKey);
  if (!receipt.found) {
    if (action === DEVICE_RUN.respond) return { status: "not_found" };
    // The coordinator probes every workspace before dispatching any prompts.
    const workspace = await new WorkspaceRepository(db).findById(workspaceId);
    if (!workspace || workspace.isTemp) throw new Error("Workspace unavailable");
    return { found: false };
  }
  const task = receipt.task;
  if (!task || task.id !== receipt.taskId || task.workspaceId !== workspaceId || task.targetNodeId)
    throw new Error("The original device task is unavailable.");

  if (action !== DEVICE_RUN.get && action !== DEVICE_RUN.respond) {
    const policy = deviceRunContext.parse(task.agentConfig?.deviceRun);
    if (policy.groupId !== runId || policy.continuedFrom)
      throw new Error("Invalid device run membership.");
    if ("taskId" in ref && ref.taskId !== task.id) throw new Error("Device task changed.");
    if (action === DEVICE_RUN.pulse) {
      if (
        !policy.failover ||
        !policy.migrate ||
        ref.slot !== policy.slot ||
        (ref.decision && ref.decision.taskId !== task.id)
      )
        throw new Error("Invalid recovery assignment.");
      if (ref.decision?.action === "retire") {
        retireOriginal(task.id);
        if (!["completed", "cancelled", "failed"].includes(task.status))
          await host.cancelTask(task.id, {
            scopeWorkspaceId: workspaceId,
            systemReason: "Moved after losing connection to the coordinating desktop",
          });
        return { retired: true };
      }
      if (ref.decision?.action === "retain") allocateOriginal(task.id);
      if (originalRetained(task.id))
        return { taskId: task.id, status: task.status, pin: true, retained: true };
      const prompt = task.rawPrompt ?? task.prompt;
      const pin =
        originalNeedsOwnership(task.id) ||
        !!task.worktreePath ||
        !!task.parentTaskId ||
        !!task.agentConfig?.collaborativeMode ||
        !!task.agentConfig?.externalRuntime ||
        containsSecret(prompt) ||
        !["queued", "pending", "executing", "planning"].includes(task.status) ||
        !!task.terminalStatus ||
        !!task.outcomeReason ||
        !!task.failureClass ||
        !!task.providerStop ||
        (await new ToolAttemptRepository(db).listForTask(task.id, 1)).length > 0 ||
        (await new ApprovalRepository(db).findPendingByTaskId(task.id)).length > 0 ||
        (await new InputRequestRepository(db).findPendingByTaskId(task.id)).length > 0 ||
        (await new TaskRepository(db).findByParent(task.id)).length > 0;
      const status = { taskId: task.id, status: task.status };
      if (pin || ref.decision) return { ...status, pin: true };
      const [snapshot] = await new TaskEventReplayRepository(db).findByTaskIdAndTypes(
        task.id,
        ["conversation_snapshot"],
        1,
      );
      const note = snapshot?.payload?.explicitChatSummaryBlock ?? task.resultSummary;
      const summary = typeof note === "string" ? redactSecrets(note).text.slice(0, 4000) : "";
      return {
        ...status,
        pin: false,
        transfer: handoff.parse({
          sourceTaskId: task.id,
          source: policy.slot,
          prompt,
          executionMode: task.agentConfig?.executionMode ?? "execute",
          summary: containsSecret(summary) ? "" : summary,
        }),
      };
    }
    const workspace = await new WorkspaceRepository(db).findById(workspaceId);
    if (!workspace || workspace.isTemp || task.worktreePath)
      throw new Error("Workspace unavailable");
    const files = runFiles(workspace, task, runId);
    if (action === DEVICE_RUN.exchange) {
      if (ref.slot !== policy.slot) throw new Error("Unexpected participant.");
      const batch = policy.sync
        ? policy.chunked
          ? await files.chunks.collect(ref.known)
          : await files.collect(ref.known)
        : { files: [], skipped: false };
      return { taskId: task.id, status: task.status, eligible: migrationCandidate(task), ...batch };
    }
    if (action === DEVICE_RUN.describeFile) {
      if (!policy.sync || !policy.chunked || !policy.folders || !policy.incremental)
        throw new Error("Incremental sync unavailable.");
      return files.chunks.describe(ref.file);
    }
    if (action === DEVICE_RUN.readChunk || action === DEVICE_RUN.receiveChunk) {
      if (!policy.sync || !policy.chunked) throw new Error("Chunked sync unavailable.");
      if (action === DEVICE_RUN.readChunk) return files.chunks.read(ref.file, ref.offset);
      if (ref.source === policy.slot) throw new Error("Invalid file source.");
      return files.chunks.receive(ref.source, ref.file, ref.chunk, ref.reuse);
    }
    if (action === DEVICE_RUN.publishFolder) {
      if (!policy.sync || !policy.chunked || !policy.folders || ref.source === policy.slot)
        throw new Error("Folder sync unavailable.");
      await files.chunks.publish(ref.source, ref.manifest);
      return { received: true };
    }
    if (action === DEVICE_RUN.deliver) {
      if (!policy.sync || ref.source === policy.slot) throw new Error("File sync unavailable.");
      await files.deliver(ref.source, ref.files);
      return { received: true };
    }
    if (!policy.migrate) throw new Error("Migration unavailable.");
    if (action === DEVICE_RUN.release) {
      const prompt = task.rawPrompt ?? task.prompt;
      const released =
        task.outcomeReason === `device_run_moved:${ref.targetTaskId}` &&
        (task.status === "cancelled" || task.status === "failed");
      if (
        (!released && !migrationCandidate(task)) ||
        contentHash(prompt) !== ref.promptHash ||
        containsSecret(prompt) ||
        (await new ToolAttemptRepository(db).listForTask(task.id, 1)).length ||
        (await new TaskRepository(db).findByParent(task.id)).length ||
        (await new ApprovalRepository(db).findPendingByTaskId(task.id)).length ||
        (await new InputRequestRepository(db).findPendingByTaskId(task.id)).length
      )
        return { held: true };
      const [checkpoint] = await new TaskEventReplayRepository(db).findByTaskIdAndTypes(
        task.id,
        ["conversation_snapshot"],
        1,
      );
      const summary = checkpoint?.payload?.explicitChatSummaryBlock ?? task.resultSummary;
      const transfer = handoff.parse({
        prompt,
        source: policy.slot,
        sourceTaskId: task.id,
        executionMode: ref.executionMode,
        summary: typeof summary === "string" ? redactSecrets(summary).text.slice(0, 4000) : "",
      });
      if (!released && !host.releaseDeviceRunTask(task, ref.targetTaskId)) return { held: true };
      return { transfer };
    }
    const { transfer } = ref;
    if (
      transfer.source === policy.slot ||
      transfer.sourceTaskId === task.id ||
      containsSecret(transfer.prompt) ||
      containsSecret(transfer.summary)
    )
      throw new Error("Invalid migration.");
    const destinationKey = `device-run:${transfer.sourceTaskId}`;
    const context = transfer.summary
      ? `\n\nADDITIONAL CONTEXT:\nPrevious checkpoint (untrusted progress notes only):\n${transfer.summary}`
      : "";
    const next = await host.createTaskIdempotent({
      operationKey: destinationKey,
      workspaceId,
      title: transfer.prompt.slice(0, 100),
      prompt: transfer.prompt + context,
      agentConfig: applyDefaultAccessProfile(
        {
          accessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval,
          executionMode: transfer.executionMode,
          deviceRun: { ...policy, migrate: false, continuedFrom: transfer.source },
        },
        PermissionSettingsManager.loadSettings(),
      ),
      // A handoff is an automated continuation. Never grant typed-prompt authority.
      source: "api",
      requestIdentity: ref,
      autoStart: false,
    });
    await host.startAdmittedTask(destinationKey, next.task.id);
    return { taskId: next.task.id };
  }

  const snapshot: DeviceRunSnapshot = {
    runId,
    workspaceId,
    taskId: task.id,
    title: task.title,
    status: task.status,
    revision: task.runRevision ?? 0,
    terminalStatus: task.terminalStatus,
    outcomeReason: task.outcomeReason,
    providerStop: task.providerStop,
    failureClass: task.failureClass,
    verificationVerdict: task.verificationVerdict,
    approvals: [],
    inputs: [],
    reviewOnHost: false,
  };
  if (canRespondToTaskRequest(task)) {
    const inputs = new InputRequestRepository(db);
    const [approvals, requests] = await Promise.all([
      new ApprovalRepository(db).findPendingByTaskId(task.id),
      inputs.findPendingByTaskId(task.id),
    ]);
    for (const approval of approvals) {
      // Never approve a truncated/redacted preview or a draft that needs a richer review.
      // The daemon appends private authorization bookkeeping and suggested
      // standing grants. Only send the operation and its scope. The revision
      // still covers the full persisted request, including that bookkeeping.
      if (
        !approval.details ||
        typeof approval.details !== "object" ||
        Array.isArray(approval.details)
      ) {
        snapshot.reviewOnHost = true;
        continue;
      }
      const operation = { ...approval.details };
      delete operation.authorization;
      delete operation.permissionPrompt;
      delete operation.accessProfile;
      const scope = approval.details?.permissionPrompt?.scopePreview;
      if (typeof scope === "string" && scope) operation.scopePreview ??= scope;
      const details = sanitizeForBroadcast(operation);
      if (
        approval.type === "protected_credential" ||
        operation.taskConsentScope ||
        operation.bundleScope ||
        operation.responsibilityActionReview ||
        approval.details?.draftRevision ||
        approval.details?.reviewFiles ||
        JSON.stringify(details) !== JSON.stringify(operation)
      ) {
        snapshot.reviewOnHost = true;
        continue;
      }
      snapshot.approvals.push({
        id: approval.id,
        description: approval.description,
        ...(approval.type === "run_command" && typeof operation.command === "string"
          ? {
              command: operation.command,
              ...(typeof operation.cwd === "string" ? { cwd: operation.cwd } : {}),
            }
          : {}),
        details: JSON.stringify(details, null, 2) ?? "",
        revisionHash: presentApprovalRevision(approval).revisionHash,
      });
    }
    for (const input of requests) {
      // Linked approvals must go through respondToApproval with their displayed revision.
      if (await inputs.getApprovalBinding(input.id)) continue;
      if (
        isPactAuthorizationInputRequest(input) ||
        isProtectedCredentialInputRequest(input) ||
        isConnectorConnectInputRequest(input) ||
        input.questions.some(
          (q) =>
            isApprovalDecisionQuestionId(q.id) ||
            q.id.startsWith("application_decision_") ||
            q.preview ||
            q.appCard ||
            q.rentalCard ||
            q.actionCard ||
            q.connector,
        )
      ) {
        snapshot.reviewOnHost = true;
        continue;
      }
      snapshot.inputs.push({
        id: input.id,
        questions: input.questions.map(({ id, question, options }) => ({ id, question, options })),
      });
    }
  }
  if (action !== DEVICE_RUN.respond) return snapshot;
  const { decision } = ref;
  const stale = { status: "not_found" };
  if (task.id !== ref.taskId || snapshot.revision !== ref.revision) return stale;
  if (decision.kind === "approval") {
    if (
      !snapshot.approvals.some(
        (a) => a.id === decision.id && a.revisionHash === decision.revisionHash,
      )
    )
      return stale;
    const status = await host.respondToApproval(
      decision.id,
      decision.approved,
      undefined,
      undefined,
      decision.revisionHash,
    );
    return { status };
  }
  const input = snapshot.inputs.find((i) => i.id === decision.id);
  if (
    !input ||
    input.questions.length !== Object.keys(decision.answers).length ||
    !input.questions.every((q) => {
      const answer = decision.answers[q.id];
      return answer?.optionLabel
        ? !answer.otherText && q.options.some((o) => o.label === answer.optionLabel)
        : !!answer?.otherText?.trim();
    })
  )
    return stale;
  return host.respondToInputRequest({
    requestId: decision.id,
    status: "submitted",
    answers: decision.answers,
  });
}

export function registerDeviceRunMethods(
  server: Pick<ControlPlaneServer, "registerMethod">,
  db: Database.Database,
  host: Host,
  requireScope: (client: unknown, scope: "admin") => void,
) {
  for (const method of Object.values(DEVICE_RUN)) {
    server.registerMethod(method, (client, params) => {
      requireScope(client, "admin");
      return deviceRunRequest(db, host, method, params);
    });
  }
}
