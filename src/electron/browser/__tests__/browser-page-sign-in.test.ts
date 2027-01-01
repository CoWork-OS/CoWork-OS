import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { BrowserPageSignIn, type PageSignInOwner } from "../browser-page-sign-in";

const PAGE = "https://staging.example/report";

function setup(options: { owner?: PageSignInOwner | null; canAsk?: boolean } = {}) {
  let now = 1_000;
  let agent = false;
  let shown = "";
  let count = 0;
  const open = new Map<string, (answer: { fields: Record<string, string> } | null) => void>();
  const answer = (id: string, fields: Record<string, string> | null) => {
    open.get(id)?.(fields ? { fields } : null);
    open.delete(id);
  };
  const ask = vi.fn(() => {
    if (options.canAsk === false) return null;
    const id = `prompt-${++count}`;
    return { id, answer: new Promise<Any>((resolve) => open.set(id, resolve)) };
  });
  const cancel = vi.fn((id: string) => answer(id, null));
  const setPopupHidden = vi.fn();
  const signIn = new BrowserPageSignIn(
    {
      findOwner: () =>
        options.owner === undefined
          ? { taskId: "t", sessionId: "default", kind: "tab" }
          : options.owner,
      ask,
      cancel,
      isAgentActing: () => agent,
      setPopupHidden,
    },
    () => now,
  );
  const contents = Object.assign(new EventEmitter(), { id: 7, getURL: () => shown });
  signIn.attach(contents);
  const go = (url: string) =>
    contents.emit("did-start-navigation", { url, isMainFrame: true, isSameDocument: false });
  const request = (url: string, extra: Any = {}, authInfo: Any = { isProxy: false }) => {
    const event = { preventDefault: vi.fn() };
    const callback = vi.fn();
    contents.emit(
      "login",
      event,
      { url, isRequestForNavigation: url === PAGE, firstAuthAttempt: true, ...extra },
      authInfo,
      callback,
    );
    return { event, callback };
  };
  return {
    signIn,
    contents,
    ask,
    cancel,
    answer,
    setPopupHidden,
    go,
    request,
    show: (url: string) => (shown = url),
    setAgent: (value: boolean) => (agent = value),
    wait: (ms: number) => (now += ms),
  };
}
const settled = (callback: Any) => vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));

describe("signing in to a password-protected page", () => {
  it("gives the person's answer to the request and to nothing else", async () => {
    const f = setup();
    f.go(PAGE);
    const { event, callback } = f.request(PAGE);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(f.ask).toHaveBeenCalledWith({
      taskId: "t",
      sessionId: "default",
      origin: "https://staging.example",
      insecure: false,
      retry: false,
    });
    expect(f.signIn.isAsking(7)).toBe(true);
    f.answer("prompt-1", { username: "ada", password: "made-up" });
    await settled(callback);
    expect(callback).toHaveBeenCalledWith("ada", "made-up");
    expect(f.signIn.isAsking(7)).toBe(false);
    expect(f.signIn.outcome(7)).toBeUndefined();
    expect(JSON.stringify([...(f.signIn as Any).states.values()])).not.toContain("made-up");
  });

  it("says when the last answer was refused and when the connection is not encrypted", async () => {
    const f = setup();
    f.go("http://staging.example/");
    f.request("http://staging.example/", { firstAuthAttempt: false });
    expect(f.ask).toHaveBeenLastCalledWith(
      expect.objectContaining({ insecure: true, retry: true }),
    );
    f.go("http://127.0.0.1:3000/");
    f.request("http://127.0.0.1:3000/");
    expect(f.ask).toHaveBeenLastCalledWith(expect.objectContaining({ insecure: false }));
  });

  it("asks once for a page that sends many requests, and not again after a no", async () => {
    const f = setup();
    f.go(PAGE);
    const first = f.request("https://staging.example/a.png");
    const second = f.request("https://staging.example/b.png");
    expect(f.ask).toHaveBeenCalledTimes(1);
    f.answer("prompt-1", null);
    await settled(first.callback);
    await settled(second.callback);
    expect(first.callback).toHaveBeenCalledWith();
    const third = f.request("https://staging.example/c.png");
    await settled(third.callback);
    expect(f.ask).toHaveBeenCalledTimes(1);
    // The page itself was shown, so the agent is not told that it needs a sign-in.
    expect(f.signIn.outcome(7)).toBeUndefined();
  });

  it("does not let a picture of another site ask for a password", async () => {
    const f = setup();
    f.go(PAGE);
    const { callback } = f.request("https://tracker.example/pixel.png");
    await settled(callback);
    expect(callback).toHaveBeenCalledWith();
    expect(f.ask).not.toHaveBeenCalled();
  });

  it("still lets the shown page ask after a download from another site", () => {
    const f = setup();
    f.show(PAGE);
    f.go("https://files.example/archive.zip");
    f.request("https://staging.example/data.json");
    expect(f.ask).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect of the page to another site", () => {
    const f = setup();
    f.go("https://short.example/x");
    f.contents.emit("did-redirect-navigation", { url: PAGE, isMainFrame: true });
    f.request(PAGE);
    expect(f.ask).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "https://staging.example" }),
    );
  });

  it("closes the window when the tab moves on or closes, without counting it as a no", async () => {
    const f = setup();
    f.setAgent(true);
    f.go(PAGE);
    const first = f.request(PAGE);
    f.go(PAGE);
    await settled(first.callback);
    expect(f.cancel).toHaveBeenCalledWith("prompt-1");
    expect(f.signIn.outcome(7)).toBeUndefined();
    const second = f.request(PAGE);
    expect(f.ask).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(f.signIn.isAsking(7)).toBe(true);
    f.contents.emit("destroyed");
    await settled(second.callback);
    expect(f.cancel).toHaveBeenCalledWith("prompt-2");
  });

  it("keeps an agent from repeating a declined question, but not the person", async () => {
    const f = setup();
    f.setAgent(true);
    f.go(PAGE);
    f.request(PAGE);
    f.answer("prompt-1", null);
    await vi.waitFor(() => expect(f.signIn.outcome(7)).toBe("declined"));
    f.go(PAGE);
    await settled(f.request(PAGE).callback);
    expect(f.ask).toHaveBeenCalledTimes(1);
    expect(f.signIn.outcome(7)).toBe("declined");
    f.setAgent(false);
    f.go(PAGE);
    f.request(PAGE);
    expect(f.ask).toHaveBeenCalledTimes(2);
    f.answer("prompt-2", null);
    await vi.waitFor(() => expect(f.signIn.isAsking(7)).toBe(false));
    f.setAgent(true);
    f.wait(5 * 60_000 + 1);
    f.go(PAGE);
    f.request(PAGE);
    expect(f.ask).toHaveBeenCalledTimes(3);
  });

  it("reports that no one could be asked", async () => {
    const f = setup({ canAsk: false });
    f.go(PAGE);
    await settled(f.request(PAGE).callback);
    expect(f.signIn.outcome(7)).toBe("unavailable");
  });

  it("leaves proxies and pages that are not browser tabs to Electron", () => {
    const f = setup();
    f.go(PAGE);
    expect(f.request(PAGE, {}, { isProxy: true }).event.preventDefault).not.toHaveBeenCalled();
    const stranger = setup({ owner: null });
    stranger.go(PAGE);
    expect(stranger.request(PAGE).event.preventDefault).not.toHaveBeenCalled();
    expect(stranger.ask).not.toHaveBeenCalled();
  });

  it("moves a popup out of the way while it asks", async () => {
    const f = setup({ owner: { taskId: "t", sessionId: "default", kind: "popup" } });
    f.go(PAGE);
    const { callback } = f.request(PAGE);
    expect(f.setPopupHidden).toHaveBeenLastCalledWith(f.contents, true);
    f.answer("prompt-1", { username: "ada", password: "made-up" });
    await settled(callback);
    expect(f.setPopupHidden).toHaveBeenLastCalledWith(f.contents, false);
  });
});
