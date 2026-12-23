/**
 * The seam between the live-session controller and the rest of the app.
 *
 * - LivePillBridge is implemented by the floating pill window (audio in and out, state,
 *   buttons, highlight ring) and used by the controller.
 * - LiveSessionHost is implemented by the controller and used by the shortcut, IPC and
 *   settings code.
 */
import type { AgentDaemon } from "../agent/daemon";
import type { TaskRepository, WorkspaceRepository } from "../database/repository-facades";
import type {
  LiveAudioOut,
  LiveEndReason,
  LivePillAction,
  LiveReadiness,
  LiveScreenRect,
  LiveSessionSettings,
  LiveSessionStatus,
  LiveSessionViewState,
} from "../../shared/live-session";

export type Unsubscribe = () => void;

export interface LivePillBridge {
  /** Shows the pill without taking focus from the app in front. */
  show(): Promise<void>;
  /** Hides the pill, stops the microphone and playback, and hides the highlight ring. */
  close(): void;
  setState(state: LiveSessionViewState): void;
  /** Opens the chosen microphone and streams mono PCM16 at this rate through onMicAudio. */
  startMic(sampleRate: number): Promise<void>;
  stopMic(): void;
  onMicAudio(listener: (pcm16: Buffer) => void): Unsubscribe;
  playAudio(chunk: LiveAudioOut): void;
  /** Stops playback at once and drops queued audio (barge-in). */
  flushAudio(): void;
  /** How much of an item was actually heard, for truncating an interrupted reply. */
  onPlayed(listener: (itemId: string, playedMs: number) => void): Unsubscribe;
  /** Button presses only, never free text. */
  onAction(listener: (action: LivePillAction) => void): Unsubscribe;
  /**
   * Rings the element about to be acted on ("act"), or the element a confirmation card waits
   * on ("confirm", amber, "Waiting for you"); null hides the ring.
   */
  showHighlight(rect: LiveScreenRect | null, style?: "act" | "confirm"): void;
  /** Marks the screen point CoWork is about to act at with the person's pointer; null hides it. */
  showCursor(point: { x: number; y: number } | null): void;
}

export interface LiveSessionHostDeps {
  daemon: AgentDaemon;
  taskRepo: TaskRepository;
  workspaceRepo: WorkspaceRepository;
  /** Same rule as voice tasks: the most recent workspace, else the temporary one. */
  resolveWorkspaceId(): Promise<string>;
  loadSettings(): LiveSessionSettings;
  /** TypeSafe key from the encrypted live-session settings; undefined when not set. */
  loadTypesafeApiKey(): string | undefined;
  createPill(): LivePillBridge;
  /** Where the live budget ledger is kept. */
  userDataDir: string;
  /** Whether the session shortcut is registered, for readiness. */
  isShortcutRegistered(): boolean;
  openTaskInMainWindow?(taskId: string): void;
}

export interface LiveSessionHost {
  status(): LiveSessionStatus;
  isActive(): boolean;
  /** Starts a session with the app in front, or ends the running one. */
  toggle(): Promise<void>;
  start(): Promise<void>;
  stop(reason: LiveEndReason): Promise<void>;
  readiness(): Promise<LiveReadiness>;
  onStatus(listener: (status: LiveSessionStatus) => void): Unsubscribe;
  /** Ends any session and releases everything (app quit). */
  dispose(): Promise<void>;
}

export type CreateLiveSessionHost = (deps: LiveSessionHostDeps) => LiveSessionHost;
