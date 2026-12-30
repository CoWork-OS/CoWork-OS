import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STAR_REQUEST_IDLE_MS,
  STAR_REQUEST_MIN_FINISHED_TASKS,
  STAR_REQUEST_STORAGE_KEY,
  starRequestToast,
  watchForStarRequest,
} from "../useStarRequest";

function fakeWindow() {
  const events = new EventTarget();
  const stored = new Map<string, string>();
  const page = {
    focused: true,
    activeTag: "BODY",
    dialogs: [] as Array<{ checkVisibility: () => boolean }>,
  };
  const win = {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
    document: {
      hasFocus: () => page.focused,
      get activeElement() {
        return { tagName: page.activeTag };
      },
      querySelectorAll: () => page.dialogs,
    },
  };
  return {
    win: win as unknown as Parameters<typeof watchForStarRequest>[0]["win"],
    page,
    stored,
    act: (name: string) => events.dispatchEvent(new Event(name)),
  };
}

function setUp(finished = STAR_REQUEST_MIN_FINISHED_TASKS) {
  const fake = fakeWindow();
  const state = { finished, busy: false };
  const show = vi.fn();
  const getFinishedTasks = vi.fn(async () => state.finished);
  const start = () =>
    watchForStarRequest({ win: fake.win, getFinishedTasks, isBusy: () => state.busy, show });
  return { ...fake, state, show, getFinishedTasks, start };
}

const idle = (ms = STAR_REQUEST_IDLE_MS) => vi.advanceTimersByTimeAsync(ms);

describe("the star request", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is shown after a full pause, and never again", async () => {
    const t = setUp();
    t.start();
    await idle(STAR_REQUEST_IDLE_MS - 1);
    expect(t.show).not.toHaveBeenCalled();
    await idle(1);
    expect(t.show).toHaveBeenCalledTimes(1);
    expect(t.stored.has(STAR_REQUEST_STORAGE_KEY)).toBe(true);

    t.act("keydown");
    await idle();
    t.start();
    await idle();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerdown", "keydown", "wheel", "focus"])(
    "starts the wait over on %s",
    async (name) => {
      const t = setUp();
      t.start();
      await idle(STAR_REQUEST_IDLE_MS - 1);
      t.act(name);
      await idle(STAR_REQUEST_IDLE_MS - 1);
      expect(t.show).not.toHaveBeenCalled();
      await idle(1);
      expect(t.show).toHaveBeenCalledTimes(1);
    },
  );

  it("waits for enough finished tasks, and counts again in a later pause", async () => {
    const t = setUp(STAR_REQUEST_MIN_FINISHED_TASKS - 1);
    t.start();
    await idle(STAR_REQUEST_IDLE_MS * 5);
    expect(t.show).not.toHaveBeenCalled();
    // Reading the count costs a call to the main process, so once per pause is enough.
    expect(t.getFinishedTasks).toHaveBeenCalledTimes(1);

    t.state.finished += 1;
    t.act("pointerdown");
    await idle();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it("stays away while an approval, a toast or a dialog is open", async () => {
    const t = setUp();
    t.state.busy = true;
    t.start();
    await idle(STAR_REQUEST_IDLE_MS * 2);
    t.state.busy = false;
    t.page.dialogs = [{ checkVisibility: () => true }];
    await idle(STAR_REQUEST_IDLE_MS * 2);
    expect(t.show).not.toHaveBeenCalled();

    t.page.dialogs = [{ checkVisibility: () => false }];
    await idle();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the window is in the background", { focused: false, activeTag: "BODY" }],
    ["an embedded page has the focus", { focused: true, activeTag: "WEBVIEW" }],
    ["a frame has the focus", { focused: true, activeTag: "IFRAME" }],
  ])("is not shown while %s", async (_when, page) => {
    const t = setUp();
    Object.assign(t.page, page);
    t.start();
    await idle(STAR_REQUEST_IDLE_MS * 3);
    expect(t.show).not.toHaveBeenCalled();

    Object.assign(t.page, { focused: true, activeTag: "BODY" });
    t.act("focus");
    await idle();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it("is dropped when the person comes back while the count is being read", async () => {
    const t = setUp();
    let answer: (count: number) => void = () => undefined;
    t.getFinishedTasks.mockImplementationOnce(
      () => new Promise<number>((resolve) => (answer = resolve)),
    );
    t.start();
    await idle();
    t.act("keydown");
    answer(STAR_REQUEST_MIN_FINISHED_TASKS);
    await idle(1);
    expect(t.show).not.toHaveBeenCalled();
    expect(t.stored.size).toBe(0);
  });

  it("is not shown when it cannot be remembered, or the count cannot be read", async () => {
    const full = setUp();
    full.win.localStorage.setItem = () => {
      throw new Error("storage is full");
    };
    full.start();
    const failing = setUp();
    failing.getFinishedTasks.mockRejectedValue(new Error("no such handler"));
    failing.start();
    await idle();
    expect(full.show).not.toHaveBeenCalled();
    expect(failing.show).not.toHaveBeenCalled();
  });

  it("stops when its window goes away", async () => {
    const t = setUp();
    t.start()();
    t.act("keydown");
    await idle();
    expect(t.show).not.toHaveBeenCalled();
  });

  it("opens the repository only from its own button, and stays until answered", () => {
    const open = vi.fn();
    const toast = starRequestToast(open);
    expect(toast.persistent).toBe(true);
    const [star, dismiss] = toast.actions ?? [];
    dismiss.callback();
    expect(open).not.toHaveBeenCalled();
    star.callback();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
