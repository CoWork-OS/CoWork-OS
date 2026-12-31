import type { SessionHandoffReceipt, SessionHandoffReview } from "./types";

/** Local owner desktop only. No path, URL, command, credentials or message in any request. */
export const SESSION_HANDOFF_RECEIVE = "sessionHandoff:receive";

export type ReceiveHandoffRequest =
  | { action: "receipt"; taskId: string }
  | { action: "inbox"; environmentId: string }
  | { action: "review"; environmentId: string; agentId: string; packageId: string }
  | { action: "accept"; reviewId: string; reviewDigest: string; approved: true };

export interface HandoffInbox {
  state: "inbox";
  path: string;
  packages: string[];
  receipts: DesktopHandoffReceipt[];
  truncated: boolean;
}

export interface DesktopHandoffReview {
  state: "review";
  packageId: string;
  reviewId: string;
  expiresAt: number;
  review: SessionHandoffReview;
  sourceTitle: string;
  sourceTimestamp: number;
  workspacePath: string;
  environmentName: string;
  accessLabel: string;
  agentName: string;
  context: string;
  checkoutDiff?: string;
  skipped: string[];
}

export interface DesktopHandoffReceipt {
  state: "received";
  packageId: string;
  receipt: SessionHandoffReceipt;
  review: SessionHandoffReview;
  skipped: string[];
  previous: boolean;
}

export type ReceiveHandoffResult =
  | HandoffInbox
  | DesktopHandoffReview
  | DesktopHandoffReceipt
  | { state: "canceled" };
