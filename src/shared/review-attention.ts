export interface ReviewAttention {
  taskId: string;
  kind: "changed" | "ready" | "opinion" | "release" | "remote";
  section?: "remote" | "exports" | "note" | "limited";
  /** The review session whose outstanding points this entry represents. */
  reviewId?: string;
  summary: string;
  action: string;
  at: number;
}
