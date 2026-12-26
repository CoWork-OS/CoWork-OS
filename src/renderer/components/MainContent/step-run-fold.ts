import type { CommandOutputSession } from "../../utils/task-event-derived";
import type { TaskFeedRow } from "./task-feed-logic";

/** What one feed row adds to a run of steps. */
export interface StepRunPart {
  /** Lines the row draws. A row that draws nothing neither fills nor ends a run. */
  lines: number;
  /** Actions the row stands for, for the count. */
  steps: number;
  /** The newest action, as it reads on the folded line. */
  label: string;
  isRunning: boolean;
  /** The person has something in the row open, so folding it away would close it on them. */
  isOpen?: boolean;
}

export interface StepRun {
  id: string;
  label: string;
  isRunning: boolean;
  steps: number;
  expanded: boolean;
  /** Open until the person closes it, because a step in it was open already. */
  opensByDefault: boolean;
}

/** One command as a line: "Ran git status". */
export function commandStepLabel(
  session: Pick<CommandOutputSession, "command" | "isRunning" | "stopped">,
): string {
  const firstLine = session.command.trim().split("\n")[0] ?? "";
  const verb = session.isRunning ? "Running" : session.stopped ? "Stopped" : "Ran";
  return `${verb} ${firstLine}`.trim();
}

/**
 * Folds the steps between two messages into one line that names the newest step. Opening the
 * line lists all of them below it. A single line is left as it is: folding it would save nothing.
 */
export function foldStepRuns(
  rows: readonly TaskFeedRow[],
  options: {
    /**
     * What the row adds to a run, or null when it is not a step and so ends the run. A "status"
     * row says what goes on now: it neither ends the run nor folds, and is drawn below it.
     */
    describe: (row: TaskFeedRow) => StepRunPart | "status" | null;
    isExpanded: (runId: string, opensByDefault: boolean) => boolean;
    /** A row that must be in view, such as a search match. */
    revealRowKey?: string | null;
  },
): TaskFeedRow[] {
  const folded: TaskFeedRow[] = [];
  let run: Array<{ row: TaskFeedRow; part: StepRunPart }> = [];
  let status: TaskFeedRow[] = [];
  const endRun = () => {
    const drawn = run.filter(({ part }) => part.lines > 0);
    const lines = drawn.reduce((sum, { part }) => sum + part.lines, 0);
    if (lines <= 1) {
      folded.push(...run.map(({ row }) => row));
    } else {
      const newest = drawn[drawn.length - 1].part;
      // Steps are added at the end, so the first row names the run for as long as it grows.
      const id = `step-run:${drawn[0].row.key}`;
      const opensByDefault = run.some(({ part }) => part.isOpen);
      const stepRun: StepRun = {
        id,
        label: newest.label,
        isRunning: newest.isRunning,
        steps: drawn.reduce((sum, { part }) => sum + part.steps, 0),
        opensByDefault,
        expanded:
          options.isExpanded(id, opensByDefault) ||
          (Boolean(options.revealRowKey) &&
            run.some(({ row }) => row.key === options.revealRowKey)),
      };
      folded.push({
        kind: "step-run",
        key: id,
        run: stepRun,
        estimatedHeight: 32,
        revision: [
          stepRun.label,
          stepRun.isRunning,
          stepRun.steps,
          stepRun.expanded,
          opensByDefault,
        ].join(":"),
        visiblePerfEventId: null,
      });
      if (stepRun.expanded) {
        for (const { row } of run) {
          folded.push(row.kind === "timeline" ? { ...row, inOpenStepRun: true } : row);
        }
      }
    }
    folded.push(...status);
    run = [];
    status = [];
  };
  for (const row of rows) {
    const part = options.describe(row);
    if (part === "status") {
      status.push(row);
      continue;
    }
    if (part) {
      run.push({ row, part });
      continue;
    }
    endRun();
    folded.push(row);
  }
  endRun();
  return folded;
}

/**
 * The commands of a block that ran after an event which draws no row. Entry N goes above the
 * block's drawn row N, and the entry past the last row below it. Empty when there are none.
 */
export function collectStrandedCommandOutputs(
  eventIndices: readonly number[],
  drawnEventIndices: readonly number[],
  sessionsByEventIndex: ReadonlyMap<number, CommandOutputSession[]>,
): CommandOutputSession[][] {
  const drawn = new Set(drawnEventIndices);
  const stranded: CommandOutputSession[][] = drawnEventIndices.map(() => []);
  stranded.push([]);
  let found = false;
  let position = 0;
  for (const eventIndex of eventIndices) {
    if (drawn.has(eventIndex)) {
      position += 1;
      continue;
    }
    const sessions = sessionsByEventIndex.get(eventIndex);
    if (!sessions?.length) continue;
    stranded[position].push(...sessions);
    found = true;
  }
  return found ? stranded : [];
}
