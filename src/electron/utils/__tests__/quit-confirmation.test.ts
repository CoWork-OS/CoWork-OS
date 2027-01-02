import { describe, expect, it, vi } from "vitest";
import { createQuitConfirmation, quitConfirmationText, quitDialog } from "../quit-confirmation";

function setup(overrides: Partial<Parameters<typeof createQuitConfirmation>[0]> = {}) {
  const ask = vi.fn(() => true);
  let time = 0;
  const confirmation = createQuitConfirmation(
    {
      isEnabled: () => true,
      workingTaskCount: () => 2,
      isUnattended: () => false,
      ask,
      ...overrides,
    },
    () => time,
  );
  return { confirmation, ask, advance: (ms: number) => (time += ms) };
}

describe("quit confirmation", () => {
  it("asks once when tasks are working and remembers a yes for the rest of the quit", () => {
    const { confirmation, ask } = setup();
    expect(confirmation.confirmQuit()).toBe(true);
    expect(confirmation.confirmQuit()).toBe(true);
    expect(confirmation.confirmClose()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
    expect(ask).toHaveBeenCalledWith(2);
  });

  it("cancels the quit on a no and asks again next time", () => {
    const ask = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { confirmation } = setup({ ask });
    expect(confirmation.confirmQuit()).toBe(false);
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["nothing is working", { workingTaskCount: () => 0 }],
    ["the setting is off", { isEnabled: () => false }],
    ["nobody can answer", { isUnattended: () => true }],
  ])("does not ask when %s", (_label, overrides) => {
    const { confirmation, ask } = setup(overrides);
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks about a rented machine even with nothing running and the setting off", () => {
    const rented = { machines: 1, hourlyUsd: 4.36 };
    const { confirmation, ask } = setup({ isEnabled: () => false, rentedMachines: () => rented });
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).toHaveBeenCalledWith(0, rented);
    const text = quitConfirmationText(0, rented);
    expect(text.detail).toContain("$4.36 an hour after you quit");
    expect(text.detail).not.toContain("task");
    expect(text.detail).not.toContain("budget");
    expect(quitConfirmationText(0, { ...rented, budgetNeedsApp: true }).detail).toContain(
      "The budget you agreed to can't end it while CoWork OS is closed.",
    );
    expect(quitConfirmationText(0, { ...rented, endNeedsApp: true }).detail).toContain(
      "CoWork OS has to be open to end it at its planned end.",
    );
    expect(quitConfirmationText(2, { machines: 3, hourlyUsd: 10 }).detail).toMatch(
      /All 3 .*\$10\.00 an hour.* 2 tasks are still running/,
    );
  });

  it("does not ask about rented machines when none is open", () => {
    const { confirmation, ask } = setup({ workingTaskCount: () => 0, rentedMachines: () => null });
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("warns about the cost of a recovered rental even before its rate is known", () => {
    const text = quitConfirmationText(0, { machines: 1, hourlyUsd: 0, priceUnknown: true });
    expect(text.detail).toContain("unknown amount");
    expect(text.detail).not.toContain("$0.00");
  });

  it("never blocks quitting when a check throws", () => {
    const { confirmation, ask } = setup({
      workingTaskCount: () => {
        throw new Error("daemon gone");
      },
    });
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("does not ask twice when closing the last window leads to the quit", () => {
    const { confirmation, ask, advance } = setup();
    expect(confirmation.confirmClose()).toBe(true);
    advance(200);
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
  });

  it("asks again when a confirmed close did not end in a quit", () => {
    const { confirmation, ask, advance } = setup();
    expect(confirmation.confirmClose()).toBe(true);
    advance(60_000);
    expect(confirmation.confirmQuit()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("keeps the window when the close is declined", () => {
    const ask = vi.fn(() => false);
    const { confirmation } = setup({ ask });
    expect(confirmation.confirmClose()).toBe(false);
    expect(confirmation.confirmClose()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("lets Return keep the app open while a rented machine costs money", () => {
    const { buttons, defaultId, cancelId } = quitDialog(0, { machines: 1, hourlyUsd: 4.36 });
    expect(buttons[defaultId]).toBe("Cancel");
    expect(cancelId).toBe(1);
    const tasks = quitDialog(2);
    expect(tasks.buttons[tasks.defaultId]).toBe("Quit");
  });

  it("asks when nobody knows whether a machine is open", () => {
    const { confirmation, ask } = setup({
      workingTaskCount: () => 0,
      rentedMachines: () => {
        throw new Error("database is locked");
      },
    });
    confirmation.confirmQuit();
    expect(ask).toHaveBeenCalledWith(0, expect.objectContaining({ unknown: true }));
    const text = quitConfirmationText(0, { machines: 0, hourlyUsd: 0, unknown: true });
    expect(text.detail).toContain("can't read its list");
  });

  it("words the question for one task and for several", () => {
    expect(quitConfirmationText(1).detail).toContain("1 task is still running");
    expect(quitConfirmationText(3).detail).toContain("3 tasks are still running");
  });
});
