import {
  normalizeDraftModel,
  normalizeDraftProgram,
  sameDraftModel,
  sameDraftProgram,
  type DraftModel,
  type DraftProgram,
} from "./draft-model";

/** A proposed launch, never authority to run a command or change folders on restore. */
export interface DraftCheckout {
  mode: "local" | "worktree" | "compare";
  branch?: string;
  check?: string;
  alternative?: DraftModel;
  /** Exactly one explicit choice for approach B. Never stores commands or permissions. */
  alternativeProgram?: DraftProgram;
  // Personal app builds can request a third variation or an ephemeral computer.
  variants?: 2 | 3;
  computer?: "bot-desktop" | "cua";
  inputPaths?: string;
  outputPaths?: string;
}

export function sameDraftCheckout(left?: DraftCheckout, right?: DraftCheckout): boolean {
  return (
    left?.mode === right?.mode &&
    left?.branch === right?.branch &&
    left?.check === right?.check &&
    sameDraftModel(left?.alternative, right?.alternative) &&
    sameDraftProgram(left?.alternativeProgram, right?.alternativeProgram) &&
    left?.variants === right?.variants &&
    left?.computer === right?.computer &&
    left?.inputPaths === right?.inputPaths &&
    left?.outputPaths === right?.outputPaths
  );
}

export function normalizeDraftCheckout(
  input: DraftCheckout,
  build: boolean,
): DraftCheckout | undefined {
  if (!input || !["local", "worktree", "compare"].includes(input.mode)) return undefined;
  const checkout: DraftCheckout = { mode: input.mode };
  if (input.branch !== undefined) {
    if (
      typeof input.branch !== "string" ||
      input.branch.length > 1024 ||
      /[\r\n\0]/.test(input.branch)
    )
      return undefined;
    checkout.branch = input.branch;
  }
  if (input.check !== undefined) {
    if (typeof input.check !== "string" || input.check.length > 500 || /[\r\n\0]/.test(input.check))
      return undefined;
    checkout.check = input.check;
  }
  if (input.alternative !== undefined) {
    checkout.alternative = normalizeDraftModel(input.alternative);
    if (!checkout.alternative) return undefined;
  }
  if (input.alternativeProgram !== undefined) {
    if (input.alternative !== undefined) return undefined;
    checkout.alternativeProgram = normalizeDraftProgram(input.alternativeProgram);
    if (!checkout.alternativeProgram) return undefined;
  }
  if (input.variants !== undefined) {
    if (!build || (input.variants !== 2 && input.variants !== 3)) return undefined;
    checkout.variants = input.variants;
  }
  if (input.computer !== undefined) {
    if (!build || input.mode === "compare" || !["bot-desktop", "cua"].includes(input.computer))
      return undefined;
    checkout.computer = input.computer;
  }
  for (const field of ["inputPaths", "outputPaths"] as const) {
    const value = input[field];
    if (value === undefined) continue;
    if (!build || typeof value !== "string" || value.length > 32768 || value.includes("\0"))
      return undefined;
    checkout[field] = value;
  }
  return checkout;
}
