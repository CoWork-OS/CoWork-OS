import { describe, expect, it } from "vitest";
import { repositoryFacadeUnitNames } from "../repository-facades";
import { STORAGE_UNITS } from "../storage-units";

describe("repository facades", () => {
  it("have a storage unit for every method they expose", () => {
    const names = repositoryFacadeUnitNames();
    const missing = names.filter((name) => !Object.hasOwn(STORAGE_UNITS, name));

    expect(names.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
