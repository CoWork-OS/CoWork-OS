import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureBrowserPageSignIn } from "../browser-page-sign-in";
import { BrowserSessionManager } from "../browser-session-manager";
import { BrowserWorkbenchService } from "../browser-workbench-service";

const URL = "https://staging.example/report";

function setup(canAsk = true) {
  let answer: (value: { fields: Record<string, string> } | null) => void = () => undefined;
  const signIn = configureBrowserPageSignIn({
    findOwner: () => ({ taskId: "t", sessionId: "default", kind: "tab" }),
    ask: () =>
      canAsk ? { id: "prompt", answer: new Promise((resolve) => (answer = resolve)) } : null,
    cancel: () => answer(null),
    isAgentActing: () => true,
  });
  const contents = Object.assign(new EventEmitter(), {
    id: 7,
    getURL: () => URL,
    getTitle: () => "Report",
    executeJavaScript: async () => false,
    // The server asks first; an unanswered request ends without a page.
    loadURL: (url: string) =>
      new Promise<void>((resolve, reject) => {
        contents.emit("did-start-navigation", { url, isMainFrame: true });
        contents.emit(
          "login",
          { preventDefault: () => undefined },
          { url, isRequestForNavigation: true, firstAuthAttempt: true },
          { isProxy: false },
          (username?: string) => {
            contents.emit(username === undefined ? "did-fail-load" : "did-finish-load");
            if (username === undefined) reject(new Error("ERR_INVALID_AUTH_CREDENTIALS"));
            else resolve();
          },
        );
      }),
  });
  signIn.attach(contents);
  const manager = new BrowserSessionManager();
  manager.assertUrlAllowed = () => undefined as never;
  const service = new BrowserWorkbenchService(manager);
  (service as Any).getWebContents = async () => contents;
  const signInRequired = vi.spyOn(service, "emitSignInRequired");
  service.registerSession({ taskId: "t", sessionId: "default", webContentsId: 7 });
  return {
    signIn,
    signInRequired,
    navigate: () => service.navigate({ taskId: "t", url: URL }),
    answer: (fields: Record<string, string> | null) => answer(fields ? { fields } : null),
  };
}

afterEach(() => vi.useRealTimers());

describe("an agent's navigation to a password-protected page", () => {
  it("waits for the person and then reports the page, without the password", async () => {
    const f = setup();
    const result = f.navigate();
    await vi.waitFor(() => expect(f.signIn.isAsking(7)).toBe(true));
    f.answer({ username: "ada", password: "made-up" });
    expect(await result).toMatchObject({ success: true, title: "Report" });
    expect(await result).not.toHaveProperty("needs_user_sign_in");
    expect(JSON.stringify(await result)).not.toContain("made-up");
  });

  it("returns while the window is still open instead of running out of time", async () => {
    vi.useFakeTimers();
    const f = setup();
    const result = f.navigate();
    await vi.advanceTimersByTimeAsync(86_000);
    expect(await result).toMatchObject({ needs_user_sign_in: true, page_sign_in: "waiting" });
    expect(f.signIn.isAsking(7)).toBe(true);
    expect(f.signInRequired).toHaveBeenCalledWith("t", undefined, URL);
  });

  it("says that the person declined, also when the server sends no page", async () => {
    const f = setup();
    const result = f.navigate();
    await vi.waitFor(() => expect(f.signIn.isAsking(7)).toBe(true));
    f.answer(null);
    expect(await result).toMatchObject({ needs_user_sign_in: true, page_sign_in: "declined" });
    expect(f.signInRequired).not.toHaveBeenCalled();
  });

  it("says when no one could be asked", async () => {
    const f = setup(false);
    expect(await f.navigate()).toMatchObject({ page_sign_in: "unavailable" });
    expect(f.signInRequired).toHaveBeenCalled();
  });
});
