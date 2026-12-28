import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { getAccessProfileLabel } from "../../shared/access-profiles";
import { SessionHandoffManifestSchema } from "../../shared/managed-session-schemas";
import type {
  DesktopHandoffReceipt,
  DesktopHandoffReview,
  HandoffInbox,
  ReceiveHandoffRequest,
  ReceiveHandoffResult,
} from "../../shared/session-handoff-receive";
import type {
  ManagedAgent,
  ManagedEnvironment,
  ManagedSessionEvent,
  SessionHandoffImportResult,
  SessionHandoffReceipt,
  SessionHandoffReview,
  Workspace,
} from "../../shared/types";
import { containsSecret } from "../memory/sensitive-content";
import { HANDOFF_PACKAGE_DIR, renderHandoffImportMessage } from "./session-handoff";
import { containedPath, readHandoffPackage } from "./session-handoff-io";

type Selection = Extract<ReceiveHandoffRequest, { action: "review" }>;
type ImportRequest = {
  environmentId: string;
  agentId: string;
  manifestPath: string;
  dryRun?: boolean;
  expectedReviewDigest?: string;
  applyCheckout?: string;
};
type Host = {
  destination: (
    environmentId: string,
  ) => Promise<{ environment: ManagedEnvironment; workspace: Workspace }>;
  agent: (agentId: string) => Promise<ManagedAgent | undefined>;
  event: (id: string) => Promise<ManagedSessionEvent | undefined>;
  receipts: (workspaceId: string) => Promise<ManagedSessionEvent[]>;
  taskReceipt: (
    taskId: string,
  ) => Promise<{ event: ManagedSessionEvent; workspaceId: string } | undefined>;
  transfer: (request: ImportRequest) => Promise<SessionHandoffImportResult>;
};

export function handoffReceiptKey(
  workspaceId: string,
  checksum: string,
  checkout: boolean,
): string {
  // Retain the original key so CLI and desktop detect each other's checkout imports.
  return (
    (checkout ? "checkout-" : "handoff-desktop-") +
    createHash("sha256")
      .update(JSON.stringify([workspaceId, checksum]))
      .digest("hex")
  );
}

function inbox(workspace: Workspace): HandoffInbox {
  const root = fs.realpathSync.native(workspace.path);
  const folder = containedPath(workspace, root, HANDOFF_PACKAGE_DIR, "read", "handoff inbox");
  const result: HandoffInbox = {
    state: "inbox",
    path: folder,
    packages: [],
    receipts: [],
    truncated: false,
  };
  if (!fs.existsSync(folder)) return result;
  const dir = fs.opendirSync(folder);
  try {
    let entry: fs.Dirent | null;
    let count = 0;
    while ((entry = dir.readSync())) {
      if (++count > 1000 || result.packages.length >= 100) {
        result.truncated = true;
        break;
      }
      if (
        entry.isDirectory() &&
        SessionHandoffManifestSchema.shape.packageId.safeParse(entry.name).success
      )
        result.packages.push(entry.name);
    }
  } finally {
    dir.closeSync();
  }
  result.packages.sort();
  return result;
}

function previousReceipt(
  event: ManagedSessionEvent,
  workspaceId: string,
  packageId: string,
  checksum: string,
): DesktopHandoffReceipt {
  const { receipt, review, skipped } = event.payload as {
    receipt?: SessionHandoffReceipt;
    review?: SessionHandoffReview;
    skipped?: string[];
  };
  if (
    event.type !== "handoff.imported" ||
    event.payload.packageId !== packageId ||
    !receipt ||
    !review ||
    receipt.sessionId !== event.sessionId ||
    review.destination?.workspaceId !== workspaceId ||
    receipt.reviewDigest !== review.reviewDigest ||
    receipt.manifestChecksum !== checksum ||
    review.manifestChecksum !== checksum ||
    !Array.isArray(skipped)
  )
    throw new Error("This handoff was already received, but its recorded receipt is incomplete.");
  return { state: "received", previous: true, packageId, receipt, review, skipped };
}

function storedReceipt(
  event: ManagedSessionEvent,
  workspaceId: string,
): DesktopHandoffReceipt | undefined {
  const { packageId, receipt } = event.payload;
  if (
    typeof packageId !== "string" ||
    !receipt ||
    typeof receipt !== "object" ||
    !("manifestChecksum" in receipt) ||
    typeof receipt.manifestChecksum !== "string"
  )
    return;
  try {
    return previousReceipt(event, workspaceId, packageId, receipt.manifestChecksum);
  } catch {
    // Older events may not have a complete receipt.
    return;
  }
}

export type ReceiptConfirmation = Pick<
  DesktopHandoffReview,
  "packageId" | "workspacePath" | "agentName" | "environmentName" | "accessLabel" | "review"
>;

interface Ticket {
  reviewId: string;
  expiresAt: number;
  selection: Selection;
  confirmation: ReceiptConfirmation;
}

/** One short-lived review per owner window. The ticket contains no transcript or file contents. */
export class DesktopHandoffReceiver {
  private readonly tickets = new Map<number, Ticket>();
  private readonly importing = new Set<string>();

  constructor(private readonly host: Host) {}

  async receive(
    sender: number,
    request: ReceiveHandoffRequest,
    confirm: (selection: ReceiptConfirmation) => Promise<boolean>,
  ): Promise<ReceiveHandoffResult> {
    for (const [id, ticket] of this.tickets)
      if (ticket.expiresAt <= Date.now()) this.tickets.delete(id);
    if (request.action === "receipt") {
      const row = await this.host.taskReceipt(request.taskId);
      const receipt = row && storedReceipt(row.event, row.workspaceId);
      if (receipt?.receipt.taskId !== request.taskId)
        throw new Error("No matching handoff receipt for this task.");
      return receipt;
    }
    if (request.action === "accept") {
      const ticket = this.tickets.get(sender);
      if (
        !ticket ||
        !request.approved ||
        ticket.reviewId !== request.reviewId ||
        ticket.confirmation.review.reviewDigest !== request.reviewDigest
      )
        throw new Error("This review is no longer available. Review the package again.");
      this.tickets.delete(sender);
      if (!(await confirm(ticket.confirmation))) return { state: "canceled" };
      if (ticket.expiresAt <= Date.now())
        throw new Error("Review expired. Review the package again.");
      const { selection, confirmation } = ticket;
      const { workspace } = await this.host.destination(selection.environmentId);
      if (
        workspace.id !== confirmation.review.destination.workspaceId ||
        fs.realpathSync.native(workspace.path) !== confirmation.workspacePath
      )
        throw new Error("The workspace changed. Review the package again.");
      if (this.importing.has(workspace.id))
        throw new Error("A handoff is already in progress here.");
      this.importing.add(workspace.id);
      try {
        const result = await this.host.transfer({
          manifestPath: path.join(HANDOFF_PACKAGE_DIR, selection.packageId),
          environmentId: selection.environmentId,
          agentId: selection.agentId,
          expectedReviewDigest: confirmation.review.reviewDigest,
          applyCheckout: confirmation.review.checkout?.targetBranch,
        });
        if (!result.receipt)
          throw new Error("No receipt was returned. Check the destination before retrying.");
        return {
          state: "received",
          previous: false,
          packageId: result.packageId,
          review: result.review,
          receipt: result.receipt,
          skipped: result.skipped,
        };
      } finally {
        this.importing.delete(workspace.id);
      }
    }

    this.tickets.delete(sender);
    const { environment, workspace } = await this.host.destination(request.environmentId);
    if (request.action === "inbox") {
      const current = inbox(workspace);
      for (const event of await this.host.receipts(workspace.id)) {
        const receipt = storedReceipt(event, workspace.id);
        if (receipt) current.receipts.push(receipt);
      }
      return current;
    }
    const { agentId, environmentId } = request;
    const packageId = SessionHandoffManifestSchema.shape.packageId.parse(request.packageId);
    const manifestPath = path.join(HANDOFF_PACKAGE_DIR, packageId);
    const { manifest } = readHandoffPackage(workspace, manifestPath);
    if (manifest.packageId !== packageId)
      throw new Error(
        "The package ID does not match the folder name. Copy the original folder again.",
      );
    if (containsSecret(JSON.stringify(manifest)))
      throw new Error(
        "The package may contain credentials. Review and export it again on the source.",
      );
    // Look up an existing receipt before checking for a clean branch. Applying the edits made it dirty.
    const event = await this.host.event(
      handoffReceiptKey(workspace.id, manifest.checksum, !!manifest.checkout),
    );
    if (event) return previousReceipt(event, workspace.id, packageId, manifest.checksum);
    const agent = await this.host.agent(agentId);
    if (!agent) throw new Error("Choose an existing agent on this computer.");
    const result = await this.host.transfer({ environmentId, agentId, manifestPath, dryRun: true });
    const { review } = result;
    if (
      review.manifestChecksum !== manifest.checksum ||
      review.destination.workspaceId !== workspace.id ||
      review.destination.environmentRevision !== environment.revision ||
      review.destination.agentVersion !== agent.currentVersion
    )
      throw new Error("The package or destination changed. Review it again.");
    const confirmation = {
      packageId,
      review,
      workspacePath: fs.realpathSync.native(workspace.path),
      accessLabel: environment.config.accessProfileId
        ? getAccessProfileLabel(environment.config.accessProfileId)
        : environment.config.enableShell
          ? "Existing environment with shell access"
          : "Existing environment policy",
      environmentName: environment.name,
      agentName: agent.name,
    };
    const reviewId = randomUUID();
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const context = renderHandoffImportMessage(manifest, {
      now: Date.now(),
      restoredPaths: result.restoredPaths,
      skipped: result.skipped,
    });
    this.tickets.set(sender, { reviewId, expiresAt, selection: request, confirmation });
    return {
      state: "review",
      ...confirmation,
      reviewId,
      expiresAt,
      sourceTitle: manifest.source.title,
      sourceTimestamp: manifest.exportedAt,
      context,
      checkoutDiff: result.checkoutDiff,
      skipped: result.skipped,
    };
  }
}
