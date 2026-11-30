import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MeetingArtifactStore, artifactIdFor } from "../artifact-store";

let root: string;
let store: MeetingArtifactStore;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "meeting-store-"));
  store = new MeetingArtifactStore(root);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function save(provider: "local" | "teams", key: string) {
  return store.write(
    {
      id: artifactIdFor(provider, key),
      provider,
      title: `Meeting ${key}`,
      startTime: "2026-11-30T14:05:00.000Z",
      retrievedAt: "2026-11-30T15:00:00.000Z",
      cueCount: 1,
      recordings: [],
      sourceRef: {},
    },
    `# Meeting ${key}\n`,
  );
}

describe("meeting artifact store: local recordings", () => {
  it("lists recorded meetings with the rest", () => {
    save("local", "a");
    save("teams", "b");
    expect(
      store
        .list()
        .map((artifact) => artifact.provider)
        .sort(),
    ).toEqual(["local", "teams"]);
    expect(store.list({ provider: "local" })).toHaveLength(1);
  });

  it("deletes a transcript and its sidecar", () => {
    const saved = save("local", "a");
    expect(store.delete(saved.id)).toBe(true);
    expect(fs.existsSync(saved.markdownPath)).toBe(false);
    expect(store.get(saved.id)).toBeNull();
    expect(store.delete(saved.id)).toBe(false);
  });

  it("never reads a file a tampered sidecar names", () => {
    const saved = save("local", "a");
    const secret = path.join(root, "secret.txt");
    fs.writeFileSync(secret, "secret");
    store.update(saved.id, { markdownPath: secret });
    expect(store.readMarkdown(saved.id)).toBeNull();
    expect(store.markdownPathFor(saved.id)).toBeNull();
  });

  it("ignores a sidecar whose provider or id doesn't match its place", () => {
    const teams = save("teams", "b");
    const meta = path.join(root, "teams", ".meta", `${teams.id.split(":")[1]}.json`);
    fs.writeFileSync(meta, JSON.stringify({ ...teams, provider: "local" }));
    expect(store.get(teams.id)).toBeNull();
    expect(store.delete(teams.id)).toBe(false);
  });

  it("never deletes a file outside the provider's folder named by a tampered sidecar", () => {
    const saved = save("local", "a");
    const outside = path.join(root, "keep.md");
    fs.writeFileSync(outside, "keep");
    store.update(saved.id, { markdownPath: outside });
    store.delete(saved.id);
    expect(fs.existsSync(outside)).toBe(true);
  });
});
