/** A live screen shown outside the desktop app's own windows, such as in the browser app. */
export interface OpenComputerScreen {
  taskId: string;
  /** The screen it shows: see `BotDesktopManager.screenKey`. */
  desktopKey: string;
  /** It can type and click, because the person had taken over when it was opened. */
  interactive: boolean;
  /** Cuts the connection at once, without waiting for the other side. */
  close: () => void;
}

/** The live screens open right now, so a hand-back can cut control and idle stops skip them. */
export class ComputerScreens {
  private readonly open = new Set<OpenComputerScreen>();

  /** Returns a function that forgets the screen again. */
  add(screen: OpenComputerScreen): () => void {
    this.open.add(screen);
    return () => this.open.delete(screen);
  }

  /** The person no longer has control of this task's computer: no screen may still type. */
  revokeControl(taskId: string): void {
    for (const screen of this.open) {
      if (screen.taskId !== taskId || !screen.interactive) continue;
      this.open.delete(screen);
      screen.close();
    }
  }

  /** Whether this screen is shown, or for a whole desktop's key, any of its screens. */
  isOpen(desktopKey: string): boolean {
    return [...this.open].some(
      (screen) =>
        screen.desktopKey === desktopKey || screen.desktopKey.startsWith(`${desktopKey}#`),
    );
  }
}

/** Shared by every listener of this host process. */
export const computerScreens = new ComputerScreens();
