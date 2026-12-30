import { afterEach, beforeEach, expect, it, vi } from "vitest";

const available = vi.fn<() => Promise<boolean>>();

beforeEach(() => {
  vi.resetModules();
  available.mockReset();
  vi.stubGlobal("window", { electronAPI: { phoneScreen: { available } } });
});
afterEach(() => vi.unstubAllGlobals());

const ask = async () => (await import("../open-phone-screen")).phoneScreenAvailable();

it("is offered where the tools are, and asks only once", async () => {
  available.mockResolvedValue(true);
  expect(await ask()).toBe(true);
  expect(await ask()).toBe(true);
  expect(available).toHaveBeenCalledTimes(1);
});

it("asks again after a no, because the tools can be installed meanwhile", async () => {
  available.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("gone"));
  available.mockResolvedValue(true);
  expect(await ask()).toBe(false);
  expect(await ask()).toBe(false);
  expect(await ask()).toBe(true);
});

it("is not offered in the browser version, which never asks", async () => {
  window.coworkBrowserHost = true;
  available.mockResolvedValue(true);
  expect(await ask()).toBe(false);
  expect(available).not.toHaveBeenCalled();
});
