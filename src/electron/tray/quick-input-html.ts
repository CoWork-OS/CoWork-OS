import type { SupportedLanguage } from "../i18n/language";
import type { QuickInputCopy } from "./quick-input-copy";

/**
 * The quick input window's HTML, built from the localized copy. The document
 * is loaded from a `data:` URL and receives agent-derived text via innerHTML,
 * so it keeps its own CSP (see the comment in the markup). Catalog strings are
 * trusted app copy and are interpolated directly; user data never flows
 * through here.
 */
export function buildQuickInputHtml(copy: QuickInputCopy, language: SupportedLanguage): string {
  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <!-- This document is loaded from a data: URL and receives agent-derived text
       via innerHTML, so it needs its own CSP: the renderer's policy does not
       apply here. 'unsafe-inline' for script is required by the page's own
       inline <script> below; the value of the CSP is blocking injected
       img/frame/connect sinks and any external script. -->
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none';" />
  <title>${copy.windowTitle}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { height: 100%; background: transparent; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; overflow: hidden; }
    #root { height: 100%; display: flex; flex-direction: column; }

    .main-container {
      flex: 1; display: flex; flex-direction: column;
      background: rgba(40, 40, 45, 0.35); border-radius: 14px;
      border: 0.5px solid rgba(255, 255, 255, 0.12);
      backdrop-filter: blur(80px) saturate(200%); -webkit-backdrop-filter: blur(80px) saturate(200%);
      box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.4), 0 0 0 0.5px rgba(255, 255, 255, 0.08) inset;
      overflow: hidden;
    }

    /* Draggable navbar - only visible when expanded */
    .navbar {
      height: 0; overflow: hidden; display: flex; align-items: center; justify-content: space-between;
      padding: 0 10px; -webkit-app-region: drag; cursor: grab;
      opacity: 0; transition: opacity 0.15s ease, height 0.15s ease;
      border-bottom: 0.5px solid transparent;
    }
    .main-container.expanded .navbar { height: 34px; }
    .main-container.expanded:hover .navbar { opacity: 1; border-bottom-color: rgba(255, 255, 255, 0.06); }
    .navbar-btn {
      width: 22px; height: 22px; display: flex; align-items: center; justify-content: center;
      background: transparent; border: none; border-radius: 5px; cursor: pointer;
      color: rgba(255, 255, 255, 0.45); transition: all 0.12s ease; -webkit-app-region: no-drag;
    }
    .navbar-btn:hover { background: rgba(255, 255, 255, 0.12); color: rgba(255, 255, 255, 0.85); }
    .navbar-btn svg { width: 12px; height: 12px; }
    .navbar-left, .navbar-right { display: flex; gap: 6px; }
    .navbar-btn.close:hover { background: rgba(255, 59, 48, 0.7); color: #fff; }
    .navbar-btn.copied { background: rgba(52, 199, 89, 0.7); color: #fff; }
    .navbar-btn:disabled { opacity: 0.25; cursor: not-allowed; pointer-events: none; }

    /* Response area - hidden by default */
    .response-container {
      display: none; flex-direction: column; flex: 1;
      padding: 14px 18px 0 18px; overflow: hidden;
    }
    .response-area {
      flex: 1; overflow-y: auto; color: rgba(255, 255, 255, 0.88);
      font-size: 14px; line-height: 1.65; letter-spacing: -0.01em;
      padding-right: 8px; padding-bottom: 10px;
    }
    .response-area::-webkit-scrollbar { width: 5px; }
    .response-area::-webkit-scrollbar-track { background: transparent; }
    .response-area::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 3px; }
    .response-area::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.25); }

    /* Loading indicator */
    .loading-indicator {
      display: none; align-items: center; gap: 6px;
      padding: 10px 0; color: rgba(255, 255, 255, 0.4); font-size: 12px;
    }
    .loading-dot { width: 5px; height: 5px; background: rgba(0, 122, 255, 0.7); border-radius: 50%; animation: pulse 1.4s ease-in-out infinite; }
    .loading-dot:nth-child(2) { animation-delay: 0.2s; }
    .loading-dot:nth-child(3) { animation-delay: 0.4s; }
    @keyframes pulse { 0%, 80%, 100% { opacity: 0.25; transform: scale(0.85); } 40% { opacity: 1; transform: scale(1); } }
    .thinking-ellipsis span { opacity: 0.35; animation: thinkDot 1.2s ease-in-out infinite; }
    .thinking-ellipsis span:nth-child(1) { animation-delay: 0s; }
    .thinking-ellipsis span:nth-child(2) { animation-delay: 0.15s; }
    .thinking-ellipsis span:nth-child(3) { animation-delay: 0.3s; }
    @keyframes thinkDot { 0%, 70%, 100% { opacity: 0.35; } 35% { opacity: 1; } }

    /* Input area */
    .input-container {
      padding: 14px 16px; display: flex; align-items: center;
      border-top: 0.5px solid transparent;
    }
    .main-container.expanded .input-container { border-top-color: rgba(255, 255, 255, 0.08); }
    .input-icon { width: 26px; height: 26px; margin-right: 12px; display: flex; align-items: center; justify-content: center; color: rgba(0, 122, 255, 0.7); }
    .input-icon svg { width: 18px; height: 18px; }
    .input-field { flex: 1; background: transparent; border: none; outline: none; color: rgba(255, 255, 255, 0.95); font-size: 15px; font-weight: 400; caret-color: #007AFF; transition: opacity 0.2s; }
    .input-field::placeholder { color: rgba(255, 255, 255, 0.3); }
    .input-field:disabled { opacity: 0.4; cursor: not-allowed; }
    .input-submit { width: 30px; height: 30px; margin-left: 10px; display: flex; align-items: center; justify-content: center; background: rgba(0, 122, 255, 0.85); border: none; border-radius: 50%; cursor: pointer; transition: all 0.15s ease; }
    .input-submit:hover { background: rgba(0, 122, 255, 1); transform: scale(1.08); }
    .input-submit:active { transform: scale(0.92); }
    .input-submit svg { width: 14px; height: 14px; color: #fff; }
    .input-submit.submitting { background: rgba(128, 128, 128, 0.4); pointer-events: none; }
    .input-submit.submitting svg { animation: pulse 1s ease-in-out infinite; }

    /* User question display */
    .user-question { padding: 10px 14px; margin-bottom: 14px; background: rgba(0, 122, 255, 0.12); border-radius: 10px; font-size: 13px; color: rgba(255,255,255,0.85); }
    .user-question strong { color: rgba(0, 122, 255, 0.9); font-weight: 500; }

    /* Error display */
    .error-message { padding: 10px 14px; margin: 8px 0; background: rgba(255, 59, 48, 0.12); border-radius: 10px; color: rgba(255, 100, 100, 0.95); font-size: 13px; }

    /* Markdown-like styling for response */
    .response-area strong { color: rgba(255, 255, 255, 0.95); font-weight: 600; }
    .response-area code { background: rgba(255,255,255,0.08); padding: 2px 6px; border-radius: 5px; font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace; font-size: 12px; color: rgba(255,255,255,0.85); }
    .response-area pre { background: rgba(0,0,0,0.2); padding: 12px 14px; border-radius: 10px; overflow-x: auto; margin: 10px 0; border: 0.5px solid rgba(255,255,255,0.06); }
    .response-area pre code { background: none; padding: 0; font-size: 12px; }
    .response-area ul, .response-area ol { margin: 8px 0 8px 18px; }
    .response-area li { margin: 4px 0; color: rgba(255, 255, 255, 0.8); }
    .response-area p { margin: 8px 0; }
    .response-area h1, .response-area h2, .response-area h3 { color: rgba(255, 255, 255, 0.95); margin: 14px 0 8px 0; font-weight: 600; }
  </style>
</head>
<body>
  <div id="root">
    <div class="main-container">
      <!-- Draggable navbar with action buttons -->
      <div class="navbar">
        <div class="navbar-left">
          <button class="navbar-btn close" id="closeBtn" title="${copy.close}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="navbar-right">
          <button class="navbar-btn" id="copyBtn" title="${copy.copyResponse}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
          </button>
          <button class="navbar-btn" id="openMainBtn" title="${copy.openInMain}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M9 9h12M9 15h12"/></svg>
          </button>
          <button class="navbar-btn" id="newWindowBtn" title="${copy.newTask}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
          </button>
        </div>
      </div>
      <div class="response-container" id="responseContainer">
        <div class="response-area" id="responseArea"></div>
        <div class="loading-indicator" id="loadingIndicator">
          <div class="loading-dot"></div>
          <div class="loading-dot"></div>
          <div class="loading-dot"></div>
          <span>${copy.thinking}<span class="thinking-ellipsis"><span>.</span><span>.</span><span>.</span></span></span>
        </div>
      </div>
      <div class="input-container">
        <div class="input-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v8M8 12h8"/></svg>
        </div>
        <input type="text" class="input-field" placeholder="${copy.placeholder}" autofocus id="taskInput" />
        <button class="input-submit" id="submitBtn" title="${copy.send}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
        </button>
      </div>
    </div>
  </div>
  <script>
    document.getElementById('taskInput').focus();
  </script>
</body>
</html>`;
}
