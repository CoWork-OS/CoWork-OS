import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withSentRecord, type SentSums } from "../sent-record";

const place = {
  filmId: "film",
  machineId: "m1",
  folder: "cowork/film",
  relativeTo: "base",
} as const;
const A = "a".repeat(64);
const B = "b".repeat(64);
const composed = "bölüm.md".normalize("NFC");
const split = composed.normalize("NFD");
let dataDir: string;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-sent-"));
});
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

/** Keeps `sums` as they are and gives what the next copy starts from. */
const reread = async (sums: SentSums) => {
  await withSentRecord(dataDir, place, async (record) => void Object.assign(record, sums));
  return withSentRecord(dataDir, place, async (record) => ({ ...record }));
};

describe.runIf(process.platform === "darwin")("the record of what was sent", () => {
  it("finds a file that an older version kept under its name in Finder", async () => {
    expect(await reread({ [split]: A, "a.md": B })).toEqual({ [composed]: A, "a.md": B });
  });

  it("does not guess between two older entries of one file", async () => {
    expect(await reread({ [split]: A, [composed]: B })).toEqual({});
    expect(await reread({ [split]: A, [composed]: A })).toEqual({ [composed]: A });
  });
});
