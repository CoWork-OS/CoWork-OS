/**
 * QuickInputWindow - Floating task input window with response display
 *
 * A mini chat interface for quickly creating and viewing task responses.
 * - Positioned at bottom of screen
 * - Shows streaming responses inline
 * - Follows user across screens
 * - Frameless, minimal design
 */

import { BrowserWindow, screen, ipcMain, clipboard } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "../i18n/language";
import { quickInputCopy } from "./quick-input-copy";
import { buildQuickInputHtml } from "./quick-input-html";

export class QuickInputWindow {
  private window: BrowserWindow | null = null;
  private onSubmit: ((task: string, workspaceId?: string) => void) | null = null;
  private onOpenMain: (() => void) | null = null;
  private isExpanded: boolean = false;
  private isProcessing: boolean = false;
  private hasResponse: boolean = false; // Track if there's a response to preserve
  private currentQuestion: string = ""; // Store the user's question
  private language: SupportedLanguage;

  constructor(language: SupportedLanguage = DEFAULT_LANGUAGE) {
    this.language = language;
    this.setupIpcHandlers();
  }

  /**
   * Set the callback for when a task is submitted
   */
  setOnSubmit(callback: (task: string, workspaceId?: string) => void): void {
    this.onSubmit = callback;
  }

  /**
   * Set the callback for when "Open in Main App" is clicked
   */
  setOnOpenMain(callback: () => void): void {
    this.onOpenMain = callback;
  }

  /**
   * Follow the desktop UI language. A live window gets its visible strings
   * updated in place; the next created window is built in the new language.
   */
  setLanguage(language: SupportedLanguage): void {
    if (language === this.language) return;
    this.language = language;
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    const copy = quickInputCopy(language);
    win.webContents
      .executeJavaScript(`
      (function() {
        document.title = ${JSON.stringify(copy.windowTitle)};
        document.documentElement.lang = ${JSON.stringify(language)};
        const taskInput = document.getElementById('taskInput');
        if (taskInput) {
          taskInput.placeholder = taskInput.disabled
            ? ${JSON.stringify(copy.processing)}
            : ${JSON.stringify(copy.placeholder)};
        }
        const titles = {
          closeBtn: ${JSON.stringify(copy.close)},
          copyBtn: ${JSON.stringify(copy.copyResponse)},
          openMainBtn: ${JSON.stringify(copy.openInMain)},
          newWindowBtn: ${JSON.stringify(copy.newTask)},
          submitBtn: ${JSON.stringify(copy.send)},
        };
        for (const [id, title] of Object.entries(titles)) {
          const btn = document.getElementById(id);
          if (btn) btn.title = title;
        }
        const thinking = document.querySelector('#loadingIndicator > span');
        if (thinking && thinking.firstChild) thinking.firstChild.nodeValue = ${JSON.stringify(copy.thinking)};
      })();
    `)
      .catch(() => {});
  }

  /**
   * Update the response display in the window
   */
  updateResponse(text: string, isComplete: boolean = false): void {
    if (!this.window || this.window.isDestroyed()) return;

    // Mark as no longer processing when complete, but preserve response
    if (isComplete) {
      this.isProcessing = false;
      this.hasResponse = true; // Keep window visible for viewing response
    }

    // Expand window if not already expanded
    if (!this.isExpanded) {
      this.expandWindow();
    }

    const copy = quickInputCopy(this.language);

    // Escape text for JavaScript string
    const escapedText = text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$/g, "\\$");

    this.window.webContents
      .executeJavaScript(`
      (function() {
        const responseArea = document.getElementById('responseArea');
        const loadingIndicator = document.getElementById('loadingIndicator');
        const taskInput = document.getElementById('taskInput');
        const copyBtn = document.getElementById('copyBtn');
        if (responseArea) {
          responseArea.innerHTML = \`${escapedText}\`;
          responseArea.scrollTop = responseArea.scrollHeight;
        }
        if (loadingIndicator) {
          loadingIndicator.style.display = ${isComplete ? "'none'" : "'flex'"};
        }
        ${
          isComplete
            ? `
        if (taskInput) { taskInput.disabled = false; taskInput.placeholder = ${JSON.stringify(copy.placeholder)}; taskInput.focus(); }
        if (copyBtn) copyBtn.disabled = false;
        `
            : ""
        }
      })();
    `)
      .catch(() => {});
  }

  /**
   * Show loading state
   */
  showLoading(): void {
    if (!this.window || this.window.isDestroyed()) return;

    this.isProcessing = true;
    this.hasResponse = false;

    if (!this.isExpanded) {
      this.expandWindow();
    }

    // Show loading and the user's question
    const escapedQuestion = this.currentQuestion
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    const copy = quickInputCopy(this.language);
    const questionHtml = escapedQuestion
      ? `<div class="user-question"><strong>${copy.you}</strong> ${escapedQuestion}</div>`
      : "";

    this.window.webContents
      .executeJavaScript(`
      (function() {
        const responseArea = document.getElementById('responseArea');
        const loadingIndicator = document.getElementById('loadingIndicator');
        const submitBtn = document.getElementById('submitBtn');
        const taskInput = document.getElementById('taskInput');
        const copyBtn = document.getElementById('copyBtn');
        if (submitBtn) submitBtn.classList.remove('submitting');
        if (taskInput) { taskInput.disabled = true; taskInput.placeholder = ${JSON.stringify(copy.processing)}; }
        if (copyBtn) copyBtn.disabled = true;
        if (responseArea) {
          responseArea.innerHTML = ${JSON.stringify(questionHtml)};
        }
        if (loadingIndicator) loadingIndicator.style.display = 'flex';
      })();
    `)
      .catch(() => {});
  }

  /**
   * Get the current question
   */
  getCurrentQuestion(): string {
    return this.currentQuestion;
  }

  /**
   * Expand window to show response area
   */
  private expandWindow(): void {
    if (!this.window || this.window.isDestroyed() || this.isExpanded) return;

    const expandedHeight = 400;
    const bounds = this.window.getBounds();

    // Move window up and expand downward
    this.window.setBounds({
      x: bounds.x,
      y: bounds.y - (expandedHeight - bounds.height),
      width: bounds.width,
      height: expandedHeight,
    });

    // Show response container and add expanded class
    this.window.webContents
      .executeJavaScript(`
      document.querySelector('.main-container').classList.add('expanded');
      document.getElementById('responseContainer').style.display = 'flex';
    `)
      .catch(() => {});

    this.isExpanded = true;
  }

  /**
   * Collapse window back to input only
   */
  private collapseWindow(): void {
    if (!this.window || this.window.isDestroyed() || !this.isExpanded) return;

    const collapsedHeight = 80;
    const bounds = this.window.getBounds();

    // Move window down and collapse
    this.window.setBounds({
      x: bounds.x,
      y: bounds.y + (bounds.height - collapsedHeight),
      width: bounds.width,
      height: collapsedHeight,
    });

    // Hide response container and remove expanded class
    this.window.webContents
      .executeJavaScript(`
      document.querySelector('.main-container').classList.remove('expanded');
      document.getElementById('responseContainer').style.display = 'none';
      document.getElementById('responseArea').innerHTML = '';
    `)
      .catch(() => {});

    this.isExpanded = false;
  }

  /**
   * Show the quick input window
   */
  show(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.show();
      this.window.focus();
      // Focus the input field
      this.window.webContents
        .executeJavaScript(`
        document.getElementById('taskInput').focus();
      `)
        .catch(() => {});
      return;
    }

    this.createWindow();
  }

  /**
   * Hide the quick input window
   */
  hide(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.hide();
      // Reset state for next time
      this.isProcessing = false;
      this.hasResponse = false;
      this.currentQuestion = "";
      // Collapse the window back
      if (this.isExpanded) {
        this.collapseWindow();
      }
    }
  }

  /**
   * Toggle the quick input window
   */
  toggle(): void {
    if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
      this.hide();
    } else {
      this.show();
    }
  }

  /**
   * Create the quick input window
   */
  private createWindow(): void {
    // Get cursor position to show window on current display
    const cursorPoint = screen.getCursorScreenPoint();
    const currentDisplay = screen.getDisplayNearestPoint(cursorPoint);

    // Window dimensions
    const width = 700;
    const height = 80; // Start collapsed

    // Center horizontally on the current display, position at bottom
    const x = Math.round(currentDisplay.bounds.x + (currentDisplay.bounds.width - width) / 2);
    const y = Math.round(currentDisplay.bounds.y + currentDisplay.bounds.height - height - 100); // 100px from bottom

    // Reset expanded state
    this.isExpanded = false;

    const isMac = process.platform === "darwin";

    this.window = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: isMac,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      closable: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: true,
      ...(isMac
        ? {
            vibrancy: "under-window" as const,
            visualEffectState: "active" as const,
            backgroundColor: "#00000000",
          }
        : {
            backgroundColor: "#1a1a1c",
          }),
      show: false,
      fullscreenable: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        // Note: preload scripts don't work with data URLs, we use executeJavaScript instead
      },
    });

    // Follow user across all macOS Spaces/desktops
    if (isMac) {
      this.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }

    // Load the quick input HTML using inline data URL
    // Note: We handle key events via before-input-event since data URLs don't load preload scripts
    const htmlContent = buildQuickInputHtml(quickInputCopy(this.language), this.language);

    this.window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`);

    // Show when ready
    this.window.once("ready-to-show", () => {
      this.window?.show();
      this.window?.focus();
    });

    // Hide on blur (clicking outside) - but not while processing or viewing response
    this.window.on("blur", () => {
      // Small delay to allow for click events to process
      setTimeout(() => {
        // Don't auto-hide if processing, viewing a response, or already focused back
        if (
          this.window &&
          !this.window.isDestroyed() &&
          !this.window.isFocused() &&
          !this.isProcessing &&
          !this.hasResponse
        ) {
          this.hide();
        }
      }, 100);
    });

    // Handle keyboard events since data URLs don't load preload scripts
    this.window.webContents.on("before-input-event", (event, input) => {
      if (input.key === "Escape") {
        this.hide();
      } else if (input.key === "Enter" && input.type === "keyDown" && !this.isProcessing) {
        // Get the input value and submit (only if not already processing)
        this.submitFromWindow();
      }
    });

    // Handle click on buttons via console message (since we can't use IPC with data URLs)
    this.window.webContents.on("console-message", ({ message }) => {
      if (message === "__QUICK_INPUT_SUBMIT__") {
        this.submitFromWindow();
      } else if (message === "__QUICK_INPUT_CLOSE__") {
        this.hide();
      } else if (message === "__QUICK_INPUT_COPY__") {
        this.copyResponse();
      } else if (message === "__QUICK_INPUT_OPEN_MAIN__") {
        if (this.onOpenMain) this.onOpenMain();
      } else if (message === "__QUICK_INPUT_NEW_WINDOW__") {
        // Reset the window for a new task
        this.resetForNewTask();
      }
    });

    // Inject click handlers for all buttons
    this.window.webContents.on("did-finish-load", () => {
      this.window?.webContents
        .executeJavaScript(`
        document.getElementById('submitBtn').addEventListener('click', () => {
          console.log('__QUICK_INPUT_SUBMIT__');
        });
        document.getElementById('closeBtn').addEventListener('click', () => {
          console.log('__QUICK_INPUT_CLOSE__');
        });
        document.getElementById('copyBtn').addEventListener('click', () => {
          console.log('__QUICK_INPUT_COPY__');
        });
        document.getElementById('openMainBtn').addEventListener('click', () => {
          console.log('__QUICK_INPUT_OPEN_MAIN__');
        });
        document.getElementById('newWindowBtn').addEventListener('click', () => {
          console.log('__QUICK_INPUT_NEW_WINDOW__');
        });
      `)
        .catch(() => {});
    });
  }

  /**
   * Reset the window for a new task
   */
  private resetForNewTask(): void {
    if (!this.window || this.window.isDestroyed()) return;

    // Reset state
    this.hasResponse = false;
    this.currentQuestion = "";

    // Collapse if expanded
    if (this.isExpanded) {
      this.collapseWindow();
    }

    // Clear the input and response, reset states
    const copy = quickInputCopy(this.language);
    this.window.webContents
      .executeJavaScript(`
      const taskInput = document.getElementById('taskInput');
      const copyBtn = document.getElementById('copyBtn');
      if (taskInput) { taskInput.value = ''; taskInput.disabled = false; taskInput.placeholder = ${JSON.stringify(copy.placeholder)}; taskInput.focus(); }
      if (copyBtn) copyBtn.disabled = true;
    `)
      .catch(() => {});
  }

  /**
   * Copy the response text to clipboard
   */
  private async copyResponse(): Promise<void> {
    if (!this.window || this.window.isDestroyed()) return;

    try {
      // Get the text content from the response area
      const text = await this.window.webContents.executeJavaScript(
        `document.getElementById('responseArea').innerText`,
      );

      if (text) {
        await clipboard.writeText(text);

        // Show visual feedback
        this.window.webContents
          .executeJavaScript(`
          (function() {
            const btn = document.getElementById('copyBtn');
            btn.classList.add('copied');
            btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>';
            setTimeout(() => {
              btn.classList.remove('copied');
              btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>';
            }, 1500);
          })();
        `)
          .catch(() => {});
      }
    } catch (error) {
      console.error("[QuickInputWindow] Failed to copy response:", error);
    }
  }

  /**
   * Get input value and submit task
   */
  private async submitFromWindow(): Promise<void> {
    if (!this.window || this.window.isDestroyed()) return;
    if (this.isProcessing) return; // Don't allow submit while processing

    try {
      const task = await this.window.webContents.executeJavaScript(
        `document.getElementById('taskInput').value.trim()`,
      );

      if (task && this.onSubmit) {
        // Store the question for display
        this.currentQuestion = task;
        this.hasResponse = false; // Reset for new task

        // Don't hide - keep window visible to show response
        // Clear the input and show submit feedback
        this.window?.webContents
          .executeJavaScript(`
          document.getElementById('taskInput').value = '';
          document.getElementById('submitBtn').classList.add('submitting');
        `)
          .catch(() => {});
        this.onSubmit(task);
      }
    } catch (error) {
      console.error("[QuickInputWindow] Failed to get input value:", error);
    }
  }

  /**
   * Setup IPC handlers for the quick input window
   */
  private setupIpcHandlers(): void {
    ipcMain.handle(
      IPC_CHANNELS.QUICK_INPUT_SUBMIT,
      (_event, task: string, workspaceId?: string) => {
        console.log("[QuickInputWindow] Received submit:", task);
        this.hide();
        if (this.onSubmit && task.trim()) {
          console.log("[QuickInputWindow] Calling onSubmit callback");
          this.onSubmit(task.trim(), workspaceId);
        }
      },
    );

    ipcMain.handle(IPC_CHANNELS.QUICK_INPUT_CLOSE, () => {
      this.hide();
    });
  }

  /**
   * Destroy the window
   */
  destroy(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
      this.window = null;
    }
  }
}
