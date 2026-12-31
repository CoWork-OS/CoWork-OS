import * as os from "os";
import { WallClockJumpDetector } from "../agent/watchdog/wall-clock-jump-detector";

const TICK_MS = 5_000;
/** The clock moved this much further than the timer: this computer slept. */
const SLEEP_THRESHOLD_MS = 20_000;

export interface ConnectivityWatchOptions {
  /** This computer has a network address it did not have before, a VPN's included. */
  onNetwork: () => void;
  onWake: () => void;
  listAddresses?: () => string[];
}

function listNetworkAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => !address.internal)
    .map((address) => address.address);
}

/**
 * Notices that a computer which was out of reach may be reachable again. It looks at this
 * computer's own addresses and clock, so it works the same in the desktop app and in the
 * headless daemon and sends nothing over the network. Runs only while a computer is wanted.
 */
export class ConnectivityWatch {
  private addresses = new Set<string>();
  private running = false;
  private readonly listAddresses: () => string[];
  private readonly clock: WallClockJumpDetector;

  constructor(private readonly options: ConnectivityWatchOptions) {
    this.listAddresses = options.listAddresses ?? listNetworkAddresses;
    this.clock = new WallClockJumpDetector({
      tickMs: TICK_MS,
      thresholdMs: SLEEP_THRESHOLD_MS,
      onJump: () => {
        this.takeAddresses();
        this.options.onWake();
      },
      onTick: () => {
        if (this.takeAddresses()) this.options.onNetwork();
      },
    });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.takeAddresses();
    this.clock.start();
  }

  stop(): void {
    this.running = false;
    this.clock.stop();
  }

  /** Remember the current addresses; true when one of them is new. */
  private takeAddresses(): boolean {
    const next = new Set(this.listAddresses());
    const isNew = [...next].some((address) => !this.addresses.has(address));
    this.addresses = next;
    return isNew;
  }
}
