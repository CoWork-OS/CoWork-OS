import { LOCAL_MANAGED_DEVICE_ID } from "../../../shared/types";
import { z } from "zod";
import {
  DEVICE_RUN,
  DEVICE_RUN_COORDINATOR,
  runOptions,
  type RunOptions,
  deviceRunSnapshot,
  type DeviceRunDecision,
  type DeviceRunSnapshot,
} from "../../../shared/device-run";
import { AWAITING_EVENT_REASON, classifyRunOutcome } from "../../../shared/run-outcome";

const member = z.object({ deviceId: z.string().min(1), workspaceId: z.string().uuid() });
const manifest = z.object({
  runId: z.string().uuid(),
  startedAt: z.number().int(),
  options: runOptions.optional(),
  protectedRun: z.literal(true).optional(),
  watching: z.boolean().optional(),
  members: z.array(member).min(2).max(12),
});
export type Manifest = z.infer<typeof manifest>;
export type Member = z.infer<typeof member>;
export type Assignment = Member & { prompt: string; executionMode: "plan" | "execute" };

const storageKey = "cowork.deviceRuns.v1";
const registering = new Set<string>();
let catalogVersion = 0;

export function readRuns(): Manifest[] {
  return z.array(manifest).parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
}

export async function deviceRequest(deviceId: string, method: string, params?: unknown) {
  const response = await window.electronAPI.deviceProxyRequest({ deviceId, method, params });
  if (!response?.ok) throw new Error(response?.error || "Device unavailable");
  return response.payload;
}

export async function refreshProtectedRuns() {
  const version = ++catalogVersion;
  const raw = await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.catalog, {});
  const existing = readRuns();
  // An older reply must not undo registration, removal or a newer role change.
  if (version !== catalogVersion) return existing;
  const catalog = z.array(manifest).parse(raw);
  const ids = new Set(catalog.map((r) => r.runId));
  const history = [
    ...catalog.map((r) => ({ ...r, protectedRun: true as const })),
    ...existing.filter((r) => !ids.has(r.runId) && (!r.protectedRun || registering.has(r.runId))),
  ].sort((a, b) => b.startedAt - a.startedAt);
  if (JSON.stringify(existing) !== JSON.stringify(history))
    localStorage.setItem(storageKey, JSON.stringify(history));
  return history;
}

export async function startRun(
  assignments: Assignment[],
  options?: RunOptions,
  hours = 24,
  bucket?: string,
  continuity?: { standby: string | string[]; coordinationBucket: string },
) {
  if (bucket && !options?.sync) throw new Error("Enable file sync first.");
  const enabled = options?.sync
    ? { ...options, chunked: true as const, folders: true as const, incremental: true as const }
    : options?.migrate
      ? options
      : undefined;
  if (continuity && !enabled) throw new Error("Enable migration or synchronization.");
  const run = manifest.parse({
    runId: crypto.randomUUID(),
    startedAt: Date.now(),
    options: enabled,
    ...(continuity ? { protectedRun: true } : {}),
    members: assignments.map(({ deviceId, workspaceId }) => ({ deviceId, workspaceId })),
  });
  if (
    new Set(run.members.map((m) => m.deviceId)).size !== assignments.length ||
    assignments.some((a) => !a.prompt.trim() || a.prompt.length > 16000)
  )
    throw new Error("Choose separate devices and give each one a task.");

  // Check admin access and protocol support before starting any members.
  await Promise.all(
    run.members.map(async ({ deviceId, workspaceId }, i) => {
      if (enabled) {
        z.object({ ready: z.literal(true) }).parse(
          await deviceRequest(deviceId, DEVICE_RUN.probe, {
            runId: run.runId,
            workspaceId,
            participation: { ...enabled, slot: i + 1 },
          }),
        );
      }
      const response = await deviceRequest(deviceId, DEVICE_RUN.get, {
        runId: run.runId,
        workspaceId,
      });
      z.object({ found: z.literal(false) }).parse(response);
    }),
  );
  // Record the group before dispatch. Reloads and lost replies trigger reads only.
  const history = [run, ...readRuns()];
  localStorage.setItem(storageKey, JSON.stringify(history));
  if (enabled) {
    if (continuity) registering.add(run.runId);
    try {
      await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.watch, {
        runId: run.runId,
        members: assignments,
        hours,
        ...(bucket ? { bucket } : {}),
        ...continuity,
        ...enabled,
      });
    } catch (error) {
      forgetRun(run.runId);
      throw error;
    } finally {
      if (registering.delete(run.runId)) catalogVersion++;
    }
  }
  await Promise.allSettled(
    assignments.map(({ deviceId, workspaceId, prompt, executionMode }, i) =>
      deviceRequest(deviceId, DEVICE_RUN.start, {
        runId: run.runId,
        workspaceId,
        ...(enabled ? { participation: { ...enabled, slot: i + 1 } } : {}),
        prompt,
        executionMode,
      }),
    ),
  );
  // A slow worker can finish after the catalog observed a takeover or removal.
  return readRuns();
}

export function forgetRun(runId: string) {
  catalogVersion++;
  const next = readRuns().filter((r) => r.runId !== runId);
  localStorage.setItem(storageKey, JSON.stringify(next));
  return next;
}

export async function readMember(runId: string, { deviceId, workspaceId }: Member) {
  const raw = await deviceRequest(deviceId, DEVICE_RUN.get, { runId, workspaceId });
  if (z.object({ found: z.literal(false) }).safeParse(raw).success) return null;
  const snapshot = deviceRunSnapshot.parse(raw);
  if (snapshot.runId !== runId || snapshot.workspaceId !== workspaceId)
    throw new Error("The device returned a different assignment.");
  return snapshot;
}

export async function decide(
  deviceId: string,
  snapshot: DeviceRunSnapshot,
  decision: DeviceRunDecision,
) {
  const { runId, workspaceId, taskId, revision } = snapshot;
  const response = await deviceRequest(deviceId, DEVICE_RUN.respond, {
    runId,
    workspaceId,
    taskId,
    revision,
    decision,
  });
  return z.object({ status: z.literal("handled") }).safeParse(response).success;
}

export function memberLabel(snapshot: DeviceRunSnapshot) {
  if (snapshot.outcomeReason?.startsWith("device_run_moved:")) return "Released for migration";
  if (snapshot.approvals.length) return "Approval needed";
  if (snapshot.inputs.length) return "Answer needed";
  if (snapshot.reviewOnHost) return "Review on device";
  if (snapshot.status === "paused" && snapshot.outcomeReason === AWAITING_EVENT_REASON)
    return "Waiting for an external event";
  return classifyRunOutcome(snapshot).label;
}
