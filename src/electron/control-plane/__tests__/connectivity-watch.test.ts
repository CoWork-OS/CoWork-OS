import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectivityWatch } from "../connectivity-watch";

let addresses: string[];
const onNetwork = vi.fn();
const onWake = vi.fn();
let watch: ConnectivityWatch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  addresses = ["192.0.2.10"];
  watch = new ConnectivityWatch({ onNetwork, onWake, listAddresses: () => addresses });
  watch.start();
});
afterEach(() => {
  watch.stop();
  vi.useRealTimers();
});

it("reports a network address that was not there before, once", () => {
  vi.advanceTimersByTime(60_000);
  expect(onNetwork).not.toHaveBeenCalled();
  addresses = [];
  vi.advanceTimersByTime(10_000);
  expect(onNetwork).not.toHaveBeenCalled();
  addresses = ["198.51.100.7"];
  vi.advanceTimersByTime(60_000);
  expect(onNetwork).toHaveBeenCalledTimes(1);
  expect(onWake).not.toHaveBeenCalled();
});

it("reports waking from sleep once, also when the address changed meanwhile", () => {
  vi.advanceTimersByTime(10_000);
  vi.setSystemTime(Date.now() + 60 * 60_000);
  addresses = ["198.51.100.7"];
  vi.advanceTimersByTime(20_000);
  expect(onWake).toHaveBeenCalledTimes(1);
  expect(onNetwork).not.toHaveBeenCalled();
});

it("does nothing after stop", () => {
  watch.stop();
  addresses = ["198.51.100.7"];
  vi.advanceTimersByTime(60_000);
  expect(onNetwork).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
