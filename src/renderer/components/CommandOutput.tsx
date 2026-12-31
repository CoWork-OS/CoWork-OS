import { useRef, useEffect, useState, useCallback, useMemo } from "react";
import { Check, ChevronDown, ChevronRight, Copy, SquareTerminal, X } from "lucide-react";
import type { CommandOutputStyle } from "../../shared/types";
import { commandStepLabel } from "./MainContent/step-run-fold";

const DIR_NAME_MAX_LEN = 12;
const DEFAULT_VISIBLE_OUTPUT_LINES = 300;
/** How long the copy buttons show their "Copied" confirmation. */
const COPY_CONFIRM_MS = 1500;

function getDirName(cwd: string): string {
  const parts = cwd.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}

function truncateDirName(name: string): string {
  if (name.length <= DIR_NAME_MAX_LEN) return name;
  return name.slice(0, DIR_NAME_MAX_LEN) + "...";
}

export function isSameDirectory(a: string, b: string | undefined): boolean {
  const normalize = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");
  return Boolean(b) && normalize(a) === normalize(b as string);
}

/**
 * Drops the echo that opens a command's stream ("$ dir % <command>"), which can
 * run over many lines. The open card already shows the command above its output.
 */
export function stripCommandEcho(output: string, command: string): string {
  const text = output.replace(/\n+$/, "");
  const echoed = command.trim();
  if (!echoed || !text.startsWith("$ ")) return text;
  const firstBreak = text.indexOf("\n");
  const firstLineEnd = firstBreak === -1 ? text.length : firstBreak;
  // The prompt can hold the same text as the command, such as a folder called "app".
  for (let at = text.indexOf(echoed); at !== -1; at = text.indexOf(echoed, at + 1)) {
    if (at >= firstLineEnd) break;
    const rest = /^[^\S\n]*(?:\n|$)/.exec(text.slice(at + echoed.length));
    if (rest) return text.slice(at + echoed.length + rest[0].length);
  }
  return text;
}

/** Icon button that copies text, with a tooltip naming what it copies. */
export function CopyTextButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPY_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      className={`command-shell-copy${copied ? " copied" : ""}`}
      aria-label={label}
      data-tooltip={copied ? "Copied" : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          // Clipboard access can be refused; the button simply stays as it was.
        }
      }}
    >
      {copied ? (
        <Check size={13} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
      )}
    </button>
  );
}

interface CommandOutputProps {
  command: string;
  /** What the agent said the command is for; it names the line in place of the command. */
  description?: string;
  output: string;
  isRunning: boolean;
  exitCode?: number | null;
  /** It was cut off before it finished. */
  stopped?: boolean;
  cwd?: string;
  /** The task's own folder. A command that ran there doesn't name it. */
  workspacePath?: string;
  taskId?: string;
  /** Names one of several commands that an external runtime runs. */
  commandId?: string;
  /** False for a command that takes no typed input. */
  acceptsInput?: boolean;
  /** False for a command that can only end with the whole task. */
  canStop?: boolean;
  onClose?: () => void;
  /** The person opened or folded the command. */
  onOpenChange?: (open: boolean) => void;
  /** What a click opens: "terminal" (default) the classic window, "minimal" a compact shell card. */
  variant?: CommandOutputStyle;
  /** Starts open, for a command shown inside a row the user has already opened. */
  defaultOpen?: boolean;
}

export function CommandOutput({
  command,
  description,
  output,
  isRunning,
  exitCode,
  stopped = false,
  cwd,
  workspacePath,
  taskId,
  commandId,
  acceptsInput = true,
  canStop = true,
  onClose,
  onOpenChange,
  variant = "terminal",
  defaultOpen = false,
}: CommandOutputProps) {
  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [stdinInput, setStdinInput] = useState("");
  const [stopClicked, setStopClicked] = useState(false);
  const [shellScroll, setShellScroll] = useState({ overflowing: false, atBottom: true });
  // Running or finished, a command is one line until the user opens it.
  const [collapsed, setCollapsed] = useState(!defaultOpen);
  const isMinimal = variant === "minimal";

  // The shell card fades its bottom edge while more output sits below.
  const updateShellScroll = useCallback(() => {
    const el = outputRef.current;
    if (!el) return;
    const overflowing = el.scrollHeight > el.clientHeight + 1;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    setShellScroll((prev) =>
      prev.overflowing === overflowing && prev.atBottom === atBottom
        ? prev
        : { overflowing, atBottom },
    );
  }, []);

  // Auto-scroll to bottom when new output arrives. A finished command in the
  // shell card opens at the top of its output, like a transcript.
  useEffect(() => {
    if (autoScroll && outputRef.current && (!isMinimal || isRunning)) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
    if (isMinimal) updateShellScroll();
  }, [output, autoScroll, collapsed, isMinimal, isRunning, updateShellScroll]);

  // Detect manual scrolling
  const handleScroll = () => {
    if (!outputRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = outputRef.current;
    // If user is near the bottom (within 50px), enable auto-scroll
    const nearBottom = scrollHeight - scrollTop - clientHeight < 50;
    setAutoScroll(nearBottom);
    if (isMinimal) updateShellScroll();
  };

  // Send stdin input to the running command
  const sendInput = useCallback(async () => {
    if (!taskId || !stdinInput || !isRunning) return;

    try {
      // Append newline to simulate pressing Enter
      const inputWithNewline = stdinInput + "\n";
      await window.electronAPI.sendStdin(taskId, inputWithNewline);
      setStdinInput("");
    } catch (error) {
      console.error("Failed to send stdin:", error);
    }
  }, [taskId, stdinInput, isRunning]);

  // Kill the running command (Ctrl+C) - graceful stop
  const killCommand = useCallback(async () => {
    if (!taskId || !isRunning) return;

    try {
      setStopClicked(true);
      await window.electronAPI.killCommand(taskId, false, commandId);
    } catch (error) {
      console.error("Failed to kill command:", error);
    }
  }, [taskId, commandId, isRunning]);

  // Force kill the running command (SIGKILL) - immediate termination
  const forceKillCommand = useCallback(async () => {
    if (!taskId || !isRunning) return;

    try {
      await window.electronAPI.killCommand(taskId, true, commandId);
    } catch (error) {
      console.error("Failed to force kill command:", error);
    }
  }, [taskId, commandId, isRunning]);

  // Reset stopClicked when command finishes
  useEffect(() => {
    if (!isRunning) {
      setStopClicked(false);
    }
  }, [isRunning]);

  // Handle Enter key in input field
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendInput();
    }
  };

  // Determine status indicator
  const dirName = cwd ? truncateDirName(getDirName(cwd)) : "";
  const fullDirName = cwd ? getDirName(cwd) : "";

  // Ensure first line shows folder prefix (e.g. "$ todo-app % ") when cwd is known
  const displayOutput = (() => {
    if (!fullDirName || !output) return output;
    const prefix = `$ ${fullDirName} % `;
    if (output.startsWith("$ ") && !output.startsWith(prefix)) {
      return prefix + output.slice(2);
    }
    return output;
  })();
  const visibleOutput = (() => {
    const lines = displayOutput.split("\n");
    if (isRunning || lines.length <= DEFAULT_VISIBLE_OUTPUT_LINES) return displayOutput;
    const omitted = lines.length - DEFAULT_VISIBLE_OUTPUT_LINES;
    return [
      `[... ${omitted} earlier line${omitted === 1 ? "" : "s"} hidden ...]`,
      ...lines.slice(-DEFAULT_VISIBLE_OUTPUT_LINES),
    ].join("\n");
  })();

  // The shell card shows the raw command output (no shell prompt chrome) in
  // full; its body scrolls under the pinned command.
  const shellText = useMemo(() => stripCommandEcho(output, command), [output, command]);

  const getStatusIndicator = () => {
    if (isRunning) {
      return <span className="command-status running">Running...</span>;
    }
    if (stopped) {
      return <span className="command-status error">Stopped</span>;
    }
    if (exitCode === 0) {
      return <span className="command-status success">Exit: 0</span>;
    }
    if (exitCode !== null && exitCode !== undefined) {
      return <span className="command-status error">Exit: {exitCode}</span>;
    }
    return null;
  };

  // What the agent ran, in the timeline's words; it opens and folds the command.
  const summary = (
    <button
      type="button"
      className="command-shell-summary"
      onClick={() => {
        // Opening a running command shows its newest output.
        setAutoScroll(true);
        setCollapsed(!collapsed);
        onOpenChange?.(collapsed);
      }}
      aria-expanded={!collapsed}
      title={command}
    >
      <SquareTerminal size={15} strokeWidth={1.8} aria-hidden="true" />
      <span className={`command-shell-summary-text${isRunning ? " work-sweep" : ""}`}>
        {/* The open command is shown whole below, so the line doesn't repeat it. */}
        {commandStepLabel({
          command: collapsed ? command : "a command",
          description,
          isRunning,
          stopped,
          // Open, the card below says how it ended.
          exitCode: collapsed ? exitCode : undefined,
        })}
      </span>
      {collapsed ? (
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
      ) : (
        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
      )}
    </button>
  );

  if (isMinimal) {
    const failed =
      !isRunning && (stopped || (exitCode !== null && exitCode !== undefined && exitCode !== 0));
    const succeeded = !isRunning && !stopped && exitCode === 0;
    const statusClass = isRunning ? "running" : failed ? "error" : "success";
    const hasOutput = shellText.length > 0;

    return (
      <div className={`command-output-minimal command-shell ${statusClass}`}>
        {summary}

        {!collapsed && (
          <div className="command-shell-card">
            <div className="command-shell-header">
              <span className="command-shell-label">Shell</span>
              {cwd && !isSameDirectory(cwd, workspacePath) && (
                <span className="command-shell-cwd" title={cwd}>
                  {fullDirName}
                </span>
              )}
              <div className="command-shell-actions">
                {isRunning && taskId && canStop && !stopClicked && (
                  <button
                    type="button"
                    className="command-shell-action"
                    onClick={killCommand}
                    title="Stop command (Ctrl+C)"
                  >
                    Stop
                  </button>
                )}
                {isRunning && taskId && canStop && stopClicked && (
                  <button
                    type="button"
                    className="command-shell-action"
                    onClick={forceKillCommand}
                    title="Force kill (SIGKILL) - immediate termination"
                  >
                    Force kill
                  </button>
                )}
                {!isRunning && onClose && (
                  <button
                    type="button"
                    className="command-shell-action command-shell-close"
                    onClick={onClose}
                    title="Close output"
                    aria-label="Close output"
                  >
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* The command stays put; only the output below it scrolls. */}
            <div className="command-shell-command">
              <pre>
                <span className="command-shell-prompt" aria-hidden="true">
                  ${" "}
                </span>
                {command}
              </pre>
              <CopyTextButton text={command} label="Copy command" />
            </div>

            {(hasOutput || isRunning) && (
              <div className="command-shell-output">
                <div
                  ref={outputRef}
                  className={`command-shell-scroll${shellScroll.overflowing && !shellScroll.atBottom ? " has-more" : ""}`}
                  onScroll={handleScroll}
                >
                  <pre>{hasOutput ? shellText : "Waiting for output…"}</pre>
                </div>
                {hasOutput && <CopyTextButton text={shellText} label="Copy output" />}
              </div>
            )}

            {(isRunning || failed || succeeded) && (
              <div className={`command-shell-status ${statusClass}`}>
                {isRunning ? (
                  <>
                    <span className="command-shell-status-dot" aria-hidden="true" />
                    Running
                  </>
                ) : failed ? (
                  <>
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                    {stopped ? "Stopped" : `Exit ${exitCode}`}
                  </>
                ) : (
                  <>
                    <Check size={13} strokeWidth={2} aria-hidden="true" />
                    Success
                  </>
                )}
              </div>
            )}

            {isRunning && taskId && acceptsInput && (
              <div className="command-shell-stdin">
                <span className="command-shell-stdin-prompt" aria-hidden="true">
                  &gt;
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  className="command-shell-stdin-input"
                  placeholder="Type input and press Enter..."
                  value={stdinInput}
                  onChange={(e) => setStdinInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="command-output-minimal command-output-terminal">
      {summary}
      {!collapsed && (
        <div className="command-output-container">
          <div className="command-output-header">
            <div className="command-output-title">
              <div className="command-window-controls" aria-hidden="true">
                <span className="command-window-dot close" />
                <span className="command-window-dot minimize" />
                <span className="command-window-dot zoom" />
              </div>
              <span className="command-prompt-glyph" aria-hidden="true">
                &gt;_
              </span>
              <span className="command-text" title={command}>
                {command}
              </span>
              {cwd && (
                <span className="command-cwd" title={cwd}>
                  {dirName}
                </span>
              )}
            </div>
            <div className="command-output-actions">
              {isRunning && taskId && canStop && !stopClicked && (
                <button
                  className="command-stop-btn"
                  onClick={killCommand}
                  title="Stop command (Ctrl+C)"
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                  </svg>
                  Stop
                </button>
              )}
              {isRunning && taskId && canStop && stopClicked && (
                <>
                  <span className="command-stopping">Stopping...</span>
                  <button
                    className="command-force-kill-btn"
                    onClick={forceKillCommand}
                    title="Force kill (SIGKILL) - immediate termination"
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                    Force Kill
                  </button>
                </>
              )}
              {getStatusIndicator()}
              {/* Close button - only show when not running */}
              {!isRunning && onClose && (
                <button className="command-close-btn" onClick={onClose} title="Close output">
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                  Close output
                </button>
              )}
            </div>
          </div>
          <div ref={outputRef} className="command-output-content" onScroll={handleScroll}>
            <pre>
              {isRunning
                ? visibleOutput || "Waiting for output..."
                : (visibleOutput || "") +
                  (visibleOutput.endsWith("\n") ? "" : "\n") +
                  `$ ${dirName ? dirName + " " : ""}%`}
            </pre>
          </div>
          {!autoScroll && isRunning && (
            <button
              className="command-scroll-to-bottom"
              onClick={() => {
                setAutoScroll(true);
                if (outputRef.current) {
                  outputRef.current.scrollTop = outputRef.current.scrollHeight;
                }
              }}
            >
              Scroll to bottom
            </button>
          )}
          {/* Input field for interactive commands */}
          {isRunning && taskId && acceptsInput && (
            <div className="command-stdin-container">
              <span className="command-stdin-prompt">&gt;</span>
              <input
                ref={inputRef}
                type="text"
                className="command-stdin-input"
                placeholder="Type input and press Enter..."
                value={stdinInput}
                onChange={(e) => setStdinInput(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                className="command-stdin-send"
                onClick={sendInput}
                disabled={!stdinInput}
                title="Send input (Enter)"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
                </svg>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
