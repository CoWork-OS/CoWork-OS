import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackRegistry } from "../pack-registry";

const fetchMock = vi.fn();
const catalog = {
  ok: true,
  json: async () => ({
    packs: [{ id: "ops", name: "ops", displayName: "Ops", description: "", version: "1.0.0" }],
  }),
};

describe("PackRegistry search", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  for (const registryUrl of [
    "https://raw.githubusercontent.com/example/packs/main/registry",
    "https://packs.example.test/api",
  ]) {
    it(`says that ${registryUrl} could not be reached`, async () => {
      fetchMock.mockRejectedValue(new Error("offline"));
      const registry = new PackRegistry({ registryUrl });
      expect(await registry.search("ops")).toMatchObject({ results: [], failed: true });
      // Looking up one pack or the categories still answers without an error.
      expect(await registry.getPackDetails("ops")).toBeNull();
      expect(await registry.getCategories()).toEqual([]);
    });
  }

  it("tells no match and a missing catalog apart from a failure", async () => {
    const registryUrl = "https://raw.githubusercontent.com/example/packs/main/registry";
    fetchMock.mockResolvedValue(catalog);
    const found = await new PackRegistry({ registryUrl }).search("nothing");
    expect(found.results).toEqual([]);
    expect(found.failed).toBeUndefined();

    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    expect((await new PackRegistry({ registryUrl }).search("ops")).failed).toBeUndefined();
  });

  it("searches the earlier copy when the catalog can't be loaded again", async () => {
    vi.useFakeTimers({ now: 0 });
    const registry = new PackRegistry({
      registryUrl: "https://raw.githubusercontent.com/example/packs/main/registry",
    });
    fetchMock.mockResolvedValueOnce(catalog);
    await registry.search("ops");
    vi.setSystemTime(7 * 24 * 60 * 60 * 1000);
    fetchMock.mockRejectedValue(new Error("offline"));
    const again = await registry.search("ops");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(again.results).toHaveLength(1);
    expect(again.failed).toBeUndefined();
  });
});
