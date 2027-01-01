import { isLoopbackHttpUrl } from "./webview-url-policy";

/**
 * Sign-in for pages that a web server itself protects with a name and password (HTTP
 * authentication), such as a staging site. The person answers in the private login window;
 * the answer goes straight to Chromium's request and nowhere else.
 */

export interface PageSignInOwner {
  taskId: string;
  sessionId: string;
  kind: "tab" | "popup";
}

export interface PageSignInRequest {
  taskId: string;
  sessionId: string;
  origin: string;
  /** The name and password would travel unencrypted. */
  insecure: boolean;
  /** The server refused the previous answer. */
  retry: boolean;
}

export interface PageSignInPrompt {
  id: string;
  answer: Promise<{ fields: Record<string, string> } | null>;
}

export interface BrowserPageSignInDeps {
  findOwner(contentsId: number): PageSignInOwner | null;
  /** Opens the private window, or returns null when nobody can answer it now. */
  ask(request: PageSignInRequest): PageSignInPrompt | null;
  cancel(promptId: string): void;
  /** The agent, not the person, caused what the tab is doing. */
  isAgentActing(owner: PageSignInOwner): boolean;
  /** A popup floats above the main window and would cover the private window. */
  setPopupHidden?(contents: PageSignInContents, hidden: boolean): void;
}

export interface PageSignInContents {
  id: number;
  getURL(): string;
  on(event: string, listener: (...args: Any[]) => void): unknown;
}

type Answer = { username: string; password: string } | null;
type LoginCallback = (username?: string, password?: string) => void;
export type PageSignInOutcome = "declined" | "unavailable";

interface ContentsState {
  /** The address of the page being loaded or shown, never of something inside it. */
  pageUrl: string;
  asking: Map<string, { promptId: string; answer: Promise<Answer>; cancelled: boolean }>;
  /** Sites that were not answered for this page: its other requests must not ask again. */
  refused: Set<string>;
  outcome?: PageSignInOutcome;
}

/** After a "no", an agent cannot bring the same question back for this long. */
const DECLINE_MEMORY_MS = 5 * 60_000;

function originOf(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch {
    return "";
  }
}

const withoutHash = (url: string) => url.split("#", 1)[0];

export class BrowserPageSignIn {
  private states = new Map<number, ContentsState>();
  private declined = new Map<string, number>();

  constructor(
    private deps: BrowserPageSignInDeps,
    private now = Date.now,
  ) {}

  attach(contents: PageSignInContents): void {
    const state: ContentsState = { pageUrl: "", asking: new Map(), refused: new Set() };
    this.states.set(contents.id, state);
    contents.on("did-start-navigation", (details: Any) => {
      if (!details?.isMainFrame || details.isSameDocument) return;
      this.cancelAll(state);
      state.pageUrl = String(details.url || "");
      state.refused.clear();
      state.outcome = undefined;
    });
    contents.on("did-redirect-navigation", (details: Any) => {
      if (details?.isMainFrame) state.pageUrl = String(details.url || "");
    });
    contents.on("destroyed", () => {
      this.cancelAll(state);
      this.states.delete(contents.id);
    });
    contents.on("login", (event: Any, details: Any, authInfo: Any, callback: LoginCallback) => {
      // Not answering means Electron cancels the request and the server's own refusal is shown.
      const owner = this.deps.findOwner(contents.id);
      if (!owner || authInfo?.isProxy) return;
      event.preventDefault();
      void this.answer(contents, state, owner, details)
        .catch(() => null)
        .then((answer) => {
          try {
            if (answer) callback(answer.username, answer.password);
            else callback();
          } catch {
            // The page went away while the window was open.
          }
        });
    });
  }

  /** The private window is open for this tab. */
  isAsking(contentsId: number): boolean {
    return (this.states.get(contentsId)?.asking.size ?? 0) > 0;
  }

  /** Why the current page itself was not signed in to, if it asked and got no answer. */
  outcome(contentsId: number): PageSignInOutcome | undefined {
    return this.states.get(contentsId)?.outcome;
  }

  private cancelAll(state: ContentsState): void {
    for (const open of state.asking.values()) {
      open.cancelled = true;
      this.deps.cancel(open.promptId);
    }
    state.asking.clear();
  }

  private async answer(
    contents: PageSignInContents,
    state: ContentsState,
    owner: PageSignInOwner,
    details: Any,
  ): Promise<Answer> {
    const url = String(details?.url || "");
    const origin = originOf(url);
    // A picture or frame of another site must not be able to ask for a password on this page.
    // The page shown counts besides the one loading: a download never replaces it.
    const pages = [originOf(state.pageUrl), originOf(contents.getURL())];
    if (!origin || !pages.includes(origin)) return null;
    if (state.refused.has(origin)) return null;
    // A refused picture or script leaves the page itself readable.
    const refuse = (outcome: PageSignInOutcome): null => {
      state.refused.add(origin);
      if (details?.isRequestForNavigation && withoutHash(url) === withoutHash(state.pageUrl))
        state.outcome = outcome;
      return null;
    };
    // One page can send many requests at once; they share one question.
    const open = state.asking.get(origin);
    if (open) return open.answer;

    const byAgent = this.deps.isAgentActing(owner);
    const key = `${owner.taskId}\0${owner.sessionId}\0${origin}`;
    if (byAgent && (this.declined.get(key) ?? 0) > this.now()) return refuse("declined");
    const prompt = this.deps.ask({
      taskId: owner.taskId,
      sessionId: owner.sessionId,
      origin,
      insecure: origin.startsWith("http:") && !isLoopbackHttpUrl(url),
      retry: details?.firstAuthAttempt === false,
    });
    if (!prompt) return refuse("unavailable");
    if (owner.kind === "popup") this.deps.setPopupHidden?.(contents, true);
    const entry = {
      promptId: prompt.id,
      cancelled: false,
      answer: prompt.answer.then((given): Answer => {
        if (owner.kind === "popup") this.deps.setPopupHidden?.(contents, false);
        // A new page may already be asking for the same site.
        if (entry.cancelled) return null;
        state.asking.delete(origin);
        if (!given) {
          this.declined.set(key, this.now() + DECLINE_MEMORY_MS);
          return refuse("declined");
        }
        this.declined.delete(key);
        return { username: given.fields.username ?? "", password: given.fields.password ?? "" };
      }),
    };
    state.asking.set(origin, entry);
    return entry.answer;
  }
}

let pageSignIn: BrowserPageSignIn | null = null;

export function configureBrowserPageSignIn(deps: BrowserPageSignInDeps): BrowserPageSignIn {
  pageSignIn = new BrowserPageSignIn(deps);
  return pageSignIn;
}

export function getBrowserPageSignIn(): BrowserPageSignIn | null {
  return pageSignIn;
}
