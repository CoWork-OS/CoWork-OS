import * as fs from "fs";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stillTheSame, syncFrames, type SyncProgress } from "../frame-sync";
import { HashLedger } from "../hash-ledger";
import { listRemoteFrames } from "../remote-frames";
import { LocalMachine, machine } from "./local-machine";

const FOLDER = "cowork/film/s1";
let box: LocalMachine;

beforeEach(() => {
  box = new LocalMachine();
});
afterEach(() => box.remove());

const name = (frame: number) => `${String(frame).padStart(4, "0")}.exr`;
const there = (frame: number, content = `frame ${frame}`) =>
  box.write(`home/${FOLDER}/${name(frame)}`, content, 100);
const here = (frame: number, content = `frame ${frame}`) =>
  box.write(`here/s1/${name(frame)}`, content, 100);

async function sync(
  replace = false,
  onProgress: (progress: SyncProgress) => void = () => undefined,
) {
  const place = { workFolder: "cowork/film", remoteDir: "s1", start: 1, end: 100 };
  const { frames } = await listRemoteFrames(box.run, machine, place);
  return syncFrames({
    run: box.run,
    machine,
    remoteFolder: FOLDER,
    targetRoot: path.join(box.here, "s1"),
    oldFolder: path.join(box.here, "s1_old-1"),
    frames,
    replace,
    ledgerDir: path.join(box.root, "sums"),
    signal: new AbortController().signal,
    onProgress,
  });
}

describe("syncFrames", () => {
  it("keeps a same-size edit made during a transfer out of the verified frames after restart", async () => {
    there(1);
    there(2);
    let edited = false;
    const result = await sync(true, ({ same }) => {
      if (edited || same !== 1) return;
      edited = true;
      here(1, "frame X");
    });
    expect(edited).toBe(true);
    expect(box.read(`here/s1/${name(1)}`)).toBe("frame X");
    const { frames } = await listRemoteFrames(box.run, machine, {
      workFolder: "cowork/film",
      remoteDir: "s1",
      start: 1,
      end: 2,
    });
    const safe = await stillTheSame({
      machine,
      frames,
      remoteFolder: FOLDER,
      targetRoot: path.join(box.here, "s1"),
      ledgerDir: path.join(box.root, "sums"),
    });
    expect([...safe]).toEqual([name(2)]);
    expect(result).toEqual({ same: 1, conflicts: [name(1)] });
    expect(await sync()).toEqual(result);
  });

  it.each([true, false])(
    "rechecks an existing frame while other frames transfer (cached: %s)",
    async (cached) => {
      there(1);
      here(1);
      if (cached) expect(await sync()).toEqual({ same: 1, conflicts: [] });
      there(2);
      let edited = false;
      const result = await sync(true, ({ same }) => {
        if (edited || same !== 1) return;
        edited = true;
        here(1, "frame X");
      });
      expect(edited).toBe(true);
      expect(result).toEqual({ same: 1, conflicts: [name(1)] });
      expect(box.read("here/s1/" + name(1))).toBe("frame X");
      expect(await sync()).toEqual(result);
    },
  );

  it("does not move a newer local edit aside to resolve an older conflict", async () => {
    there(1, "copy");
    here(1, "mine");
    there(2);
    let edited = false;
    const result = await sync(true, ({ conflicts }) => {
      if (edited || conflicts.length !== 1) return;
      edited = true;
      here(1, "edit");
    });
    expect(edited).toBe(true);
    expect(box.read("here/s1/" + name(1))).toBe("edit");
    expect(result).toEqual({ same: 1, conflicts: [name(1)] });
    expect(box.exists("here/s1_old-1/" + name(1))).toBe(false);
  });

  it("notices a replacement with the same size and timestamp as a previously verified frame", async () => {
    there(1);
    const file = here(1);
    const time = new Date("2026-01-02T03:04:05.000Z");
    fs.utimesSync(file, time, time);
    expect(await sync()).toEqual({ same: 1, conflicts: [] });
    const changed = here(2, "frame X");
    fs.utimesSync(changed, time, time);
    fs.renameSync(changed, file);
    expect(await sync()).toEqual({ same: 0, conflicts: [name(1)] });
  });

  it("refreshes the remote checksum when an equally sized frame is replaced with its mtime intact", async () => {
    const file = there(1);
    const time = new Date("2026-01-02T03:04:05.000Z");
    fs.utimesSync(file, time, time);
    expect(await sync()).toEqual({ same: 1, conflicts: [] });
    const newFrame = box.write("replacement", "frame X");
    fs.utimesSync(newFrame, time, time);
    fs.renameSync(newFrame, file);
    expect(await sync()).toEqual({ same: 0, conflicts: [name(1)] });
  });

  it("invalidates a cached sum after a local in-place edit that restores the mtime", async () => {
    there(1);
    const file = here(1);
    const time = new Date("2026-01-02T03:04:05.000Z");
    fs.utimesSync(file, time, time);
    expect(await sync()).toEqual({ same: 1, conflicts: [] });
    fs.writeFileSync(file, "frame X");
    fs.utimesSync(file, time, time);
    expect(await sync()).toEqual({ same: 0, conflicts: [name(1)] });
  });

  it("fetches what is missing and compares what is there", async () => {
    for (let frame = 1; frame <= 70; frame++) there(frame);
    here(1);
    here(2, "frame X"); // the same size, other contents
    here(3, "longer than there");
    here(4, "");
    expect(await sync()).toEqual({ same: 67, conflicts: [name(2), name(3), name(4)] });
    expect(box.read(`here/s1/${name(70)}`)).toBe("frame 70");
    expect(box.read(`here/s1/${name(2)}`)).toBe("frame X");
  });

  it("reads no file twice while nothing changes, and notices when one does", async () => {
    for (let frame = 1; frame <= 5; frame++) there(frame);
    await sync();
    box.calls = 0;
    expect(await sync()).toEqual({ same: 5, conflicts: [] });
    expect(box.calls).toBe(1); // only the list of names
    box.write(`here/s1/${name(2)}`, "changed", 0);
    there(3, "drawn anew");
    expect(await sync()).toEqual({ same: 3, conflicts: [name(2), name(3)] });
  });

  it("moves frames in the way aside before it replaces them", async () => {
    there(1, "new 1");
    there(2, "new 2");
    here(1, "old 1");
    here(9, "not of this job");
    expect(await sync(true)).toEqual({ same: 2, conflicts: [] });
    expect(box.read(`here/s1/${name(1)}`)).toBe("new 1");
    expect(box.read(`here/s1_old-1/${name(1)}`)).toBe("old 1");
    expect(box.read(`here/s1/${name(9)}`)).toBe("not of this job");
    expect(fs.readdirSync(path.join(box.here, "s1_old-1"))).toEqual([name(1)]);
  });

  it("puts an old frame back when its new copy does not arrive", async () => {
    there(1, "new 1");
    here(1, "old 1 and longer");
    const run = box.run;
    const place = { workFolder: "cowork/film", remoteDir: "s1", start: 1, end: 1 };
    const { frames } = await listRemoteFrames(run, machine, place);
    await expect(
      syncFrames({
        run: (target, command, options) =>
          command.includes("tar --format=pax")
            ? Promise.reject(new Error("The connection broke."))
            : run(target, command, options),
        machine,
        remoteFolder: FOLDER,
        targetRoot: path.join(box.here, "s1"),
        oldFolder: path.join(box.here, "s1_old-1"),
        frames,
        replace: true,
        ledgerDir: path.join(box.root, "sums"),
        signal: new AbortController().signal,
        onProgress: () => undefined,
      }),
    ).rejects.toThrow("broke");
    expect(box.read(`here/s1/${name(1)}`)).toBe("old 1 and longer");
    expect(box.exists("here/s1_old-1")).toBe(false);
  });
});

describe("HashLedger", () => {
  it("keeps sums over a restart and ignores a damaged file", async () => {
    const directory = path.join(box.root, "sums");
    const sha256 = "a".repeat(64);
    const ledger = await HashLedger.open(directory, ["m1", "a"]);
    ledger.set("there", "0001.exr", { bytes: 5, stamp: "10.5", sha256 });
    await ledger.save();
    const again = await HashLedger.open(directory, ["m1", "a"]);
    expect(again.get("there", "0001.exr", 5, "10.5")).toBe(sha256);
    expect(again.get("there", "0001.exr", 5, "11")).toBeUndefined();
    expect(again.get("here", "0001.exr", 5, "10.5")).toBeUndefined();
    const [file] = fs.readdirSync(directory);
    fs.writeFileSync(path.join(directory, file), '{"here": 1}');
    const damaged = await HashLedger.open(directory, ["m1", "a"]);
    expect(damaged.get("there", "0001.exr", 5, "10.5")).toBeUndefined();
  });
});
