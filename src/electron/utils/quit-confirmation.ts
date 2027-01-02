/** Machines the person rents. They go on running, and costing, after the app quits. */
export interface RentedMachinesCost {
  machines: number;
  hourlyUsd: number;
  /** The list of rentals could not be read, so there may be machines nobody can name. */
  unknown?: boolean;
  /** One or more open machines have no known hourly price. */
  priceUnknown?: boolean;
  /** A session's budget ends one of them, which only works while the app runs. */
  budgetNeedsApp?: boolean;
  /** The same for a planned end at which CoWork OS was to end a machine. */
  endNeedsApp?: boolean;
}

export interface QuitConfirmationDeps {
  /** The setting for running tasks. Rented machines are asked about in any case. */
  isEnabled: () => boolean;
  /** Tasks that would stop if the app quit now. */
  workingTaskCount: () => number;
  /** Null when no rented machine is open. An error counts as "not known". */
  rentedMachines?: () => RentedMachinesCost | null;
  /** Ask the person. True means quit anyway. */
  ask: (workingTaskCount: number, rented?: RentedMachinesCost) => boolean;
  /** Quits nobody can answer: headless runs, test harness launches, a system shutdown. */
  isUnattended: () => boolean;
}

export interface QuitConfirmation {
  /** For the app's quit request. Once it passes, the rest of that quit is not asked again. */
  confirmQuit(): boolean;
  /**
   * For closing the last window where that quits the app. A pass is remembered briefly so
   * the quit request that follows does not ask a second time.
   */
  confirmClose(): boolean;
}

const CLOSE_PASS_TTL_MS = 5_000;

/**
 * Asks before a quit would stop running tasks, or leave a rented machine costing money. With
 * neither, or nobody there to answer, it passes without asking.
 */
export function createQuitConfirmation(
  deps: QuitConfirmationDeps,
  now: () => number = Date.now,
): QuitConfirmation {
  let quitPassed = false;
  let closePassedAt: number | null = null;

  const rentedMachines = (): RentedMachinesCost | null => {
    try {
      return deps.rentedMachines?.() ?? null;
    } catch {
      return { machines: 0, hourlyUsd: 0, unknown: true };
    }
  };

  const decide = (): boolean => {
    try {
      if (deps.isUnattended()) return true;
      const count = deps.isEnabled() ? Math.max(0, deps.workingTaskCount()) : 0;
      const rented = rentedMachines();
      if (rented) return deps.ask(count, rented);
      return count === 0 || deps.ask(count);
    } catch {
      // A broken check must never make the app impossible to quit.
      return true;
    }
  };

  return {
    confirmQuit() {
      if (quitPassed) return true;
      if (closePassedAt !== null && now() - closePassedAt < CLOSE_PASS_TTL_MS) {
        quitPassed = true;
        return true;
      }
      quitPassed = decide();
      return quitPassed;
    },
    confirmClose() {
      if (quitPassed) return true;
      const passed = decide();
      closePassedAt = passed ? now() : null;
      return passed;
    },
  };
}

/**
 * The question as the system's dialog takes it. With a rented machine open the key that is pressed
 * without reading, Return, keeps the app: quitting would leave the machine costing money.
 */
export function quitDialog(workingTaskCount: number, rented?: RentedMachinesCost) {
  return {
    type: "question" as const,
    buttons: [rented ? "Quit anyway" : "Quit", "Cancel"],
    defaultId: rented ? 1 : 0,
    cancelId: 1,
    ...quitConfirmationText(workingTaskCount, rented),
  };
}

/** Wording for the question, shared by the dialog and its tests. */
export function quitConfirmationText(
  workingTaskCount: number,
  rented?: RentedMachinesCost,
): {
  message: string;
  detail: string;
} {
  const tasks =
    workingTaskCount === 1
      ? "1 task is still running and will stop."
      : `${workingTaskCount} tasks are still running and will stop.`;
  if (rented?.unknown) {
    return {
      message: "Quit without knowing whether a rented machine is open?",
      detail:
        "CoWork OS can't read its list of rented machines. One that is still open goes on costing money after you quit; your provider's page shows it." +
        (workingTaskCount > 0 ? ` ${tasks}` : ""),
    };
  }
  if (rented) {
    const one = rented.machines === 1;
    const price = rented.priceUnknown ? "an unknown amount" : `$${rented.hourlyUsd.toFixed(2)}`;
    return {
      message: `Quit while ${one ? "a rented machine is" : "rented machines are"} open?`,
      detail:
        `${one ? "It keeps" : `All ${rented.machines} keep`} running and costing ${price} an hour after you quit, until you end ${one ? "it" : "them"} in the Studio.` +
        (rented.budgetNeedsApp
          ? ` The budget you agreed to can't end ${one ? "it" : "every machine"} while CoWork OS is closed.`
          : "") +
        (rented.endNeedsApp
          ? ` CoWork OS has to be open to end ${one ? "it" : "a machine"} at its planned end.`
          : "") +
        (workingTaskCount > 0 ? ` ${tasks}` : ""),
    };
  }
  return {
    message: "Quit CoWork OS while it is working?",
    detail: `${tasks} You can turn this question off in Settings > System & Security.`,
  };
}
