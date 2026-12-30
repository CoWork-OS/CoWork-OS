import { describe, expect, it } from "vitest";
import {
  isSequence,
  mainSequence,
  parseFrameName,
  sequenceOfJob,
  SequenceCollector,
  sequenceOfShot,
  sequenceRange,
} from "../frame-names";

function collect(names: string[]) {
  const collector = new SequenceCollector();
  for (const name of names) collector.add(name);
  return collector.all();
}

describe("parseFrameName", () => {
  it.each([
    ["0001.exr", "", 1, "", "exr"],
    ["prefix_0001.png", "prefix_", 1, "", "png"],
    ["s1_0012.png", "s1_", 12, "", "png"],
    ["shot.0001.exr", "shot.", 1, "", "exr"],
    ["00001234.dpx", "", 1234, "", "dpx"],
    ["7.JPG", "", 7, "", "jpg"],
    ["0204_y.exr", "", 204, "_y", "exr"],
    ["kare 0003.tif", "kare ", 3, "", "tif"],
  ])("reads %s", (name, prefix, number, suffix, extension) => {
    expect(parseFrameName(name)).toMatchObject({ prefix, number, suffix, extension });
  });

  it.each([
    ["s1_beauty_0101_depth.exr", "s1_beauty_", 101, "_depth"],
    ["0101_CryptoObject00.exr", "", 101, "_CryptoObject00"],
    ["s1_0101.crypto_01.exr", "s1_", 101, ".crypto_01"],
    ["0101_mask1.exr", "", 101, "_mask1"],
    ["s1_0204_y.exr", "s1_", 204, "_y"],
    ["sc0010_beauty_0101_depth.exr", "sc0010_beauty_", 101, "_depth"],
    ["sh_010_beauty_0101_depth.exr", "sh_010_beauty_", 101, "_depth"],
    ["0101_light1_mask.exr", "", 101, "_light1_mask"],
    ["Image0101_light1_mask.exr", "Image", 101, "_light1_mask"],
    ["s1_beauty_0101_mask1.exr", "s1_beauty_", 101, "_mask1"],
    ["0101_v003_depth.exr", "", 101, "_v003_depth"],
    ["0101_spp1024_depth.exr", "", 101, "_spp1024_depth"],
    ["20261229_depth.exr", "", 20261229, "_depth"],
    ["Image0101_beauty_1080_final.exr", "Image", 101, "_beauty_1080_final"],
    ["12_beauty_1080_final.exr", "", 12, "_beauty_1080_final"],
    ["0001_spp1024_beauty.exr", "", 1, "_spp1024_beauty"],
    ["01_giris_0101_depth.exr", "01_giris_", 101, "_depth"],
    // Versions, settings and dates count no frames.
    ["101_v003_beauty.exr", "", 101, "_v003_beauty"],
    ["Image0101_spp1024_beauty.exr", "Image", 101, "_spp1024_beauty"],
    ["0101_beauty_1080_final.exr", "", 101, "_beauty_1080_final"],
    ["0101_beauty_20261229_final.exr", "", 101, "_beauty_20261229_final"],
    ["s1_20261229_beauty_0101_depth.exr", "s1_20261229_beauty_", 101, "_depth"],
    ["20261229_beauty.exr", "", 20261229, "_beauty"],
    // Here the number at the end is the frame's.
    ["s1_crypto_11.exr", "s1_crypto_", 11, ""],
    ["sh010_depth12.exr", "sh010_depth", 12, ""],
    ["s0101_mask_12.exr", "s0101_mask_", 12, ""],
    ["s0101_depth_0005.exr", "s0101_depth_", 5, ""],
    ["1453_kare7.png", "1453_kare", 7, ""],
  ])("tells the frame from the shot and the layer in %s", (name, prefix, number, suffix) => {
    expect(parseFrameName(name)).toMatchObject({ prefix, number, suffix });
  });

  it.each([
    "0001.json",
    "0001.exr.tmp",
    "0001.exr.part",
    "0001.tmp.exr",
    "0001.part.exr",
    "_0001.exr",
    "_0001_y.exr",
    "._0001.exr",
    ".0001.png",
    "cover.png",
    "0001 (1).png",
    // A date with a time is not a frame number.
    "20261229184210.png",
  ])("leaves out %s", (name) => {
    expect(parseFrameName(name)).toBeNull();
  });
});

describe("sequences", () => {
  it("counts a frame once when it has a second pass, and prefers the picture itself", () => {
    const [main] = collect(["0002_y.exr", "0002.exr", "0001.exr", "0001_y.exr", "0001.json"]);
    expect([...main.frames.values()].map((frame) => frame.name).sort()).toEqual([
      "0001.exr",
      "0002.exr",
    ]);
  });

  it("counts a frame that was only drawn in its second look, but not one that has only depth", () => {
    const [main] = collect(["0001.exr", "0002_y.exr", "0003_depth.exr", "0004_Z.exr"]);
    expect([...main.frames.keys()]).toEqual([1, 2]);
  });

  it("takes the picture and not its data pass when both have as many files", () => {
    const names = [1, 2, 3].flatMap((n) => [`depth_000${n}.exr`, `beauty_000${n}.exr`]);
    expect(collect(names)[0].prefix).toBe("beauty_");
  });

  it("chooses the sequence that lies in the range of the shot", () => {
    const old = Array.from({ length: 20 }, (_, i) => `test_${String(i + 500)}.png`);
    const shot = Array.from({ length: 6 }, (_, i) => `000${i}.exr`);
    const sequences = collect([...old, ...shot]);
    expect(mainSequence(sequences)?.prefix).toBe("test_");
    expect(mainSequence(sequences, { start: 0, end: 47 })?.prefix).toBe("");
    expect(mainSequence(sequences, { start: 900, end: 910 })).toBeNull();
  });

  it("lets files that only claim a frame decide between equals and no more", () => {
    const sequences = collect(["0001.png", "0002.png", "0001.exr", "0002.exr", "0003.exr"]);
    const range = { start: 1, end: 9 };
    const main = (...finished: string[]) =>
      mainSequence(sequences, range, ({ name }) => finished.includes(name))?.extension;
    expect(main("0001.png", "0002.png", "0001.exr")).toBe("png");
    expect(main("0001.png", "0001.exr")).toBe("exr");
    expect(main()).toBe("exr");
  });

  describe("of one name in two file types", () => {
    const range = { start: 1, end: 144 };
    interface Drawn {
      name: string;
      at?: number;
    }
    /** Frames 1 to `count`, one a second from `from` on. */
    const drawn = (extension: string, count: number, from: number, prefix = ""): Drawn[] =>
      Array.from({ length: count }, (_, index) => ({
        name: `${prefix}${String(index + 1).padStart(4, "0")}.${extension}`,
        at: from + index,
      }));
    const clock = (files: Drawn[]) => {
      const at = new Map(files.map((file) => [file.name, file.at]));
      return ({ name }: { name: string }) => at.get(name);
    };
    /** What a job from second `since` to `until` drew, as "exr 100". */
    const job = (since: number, until: number, ...files: Drawn[]) => {
      const sequences = collect(files.map(({ name }) => name));
      const found = sequenceOfJob(sequences, range, { from: since, until }, clock(files));
      return `${found?.extension} ${found?.frames.size}`;
    };
    const note = (...files: Drawn[]) => {
      const sequences = collect(files.map(({ name }) => name));
      const { uncounted } = sequenceOfShot(sequences, range, clock(files));
      return uncounted && `${uncounted.extension} ${uncounted.frames}`;
    };
    const shown = (...files: Drawn[]) => {
      const sequences = collect(files.map(({ name }) => name));
      return sequenceOfShot(sequences, range, clock(files)).sequence?.extension;
    };
    const old = drawn("png", 144, 0);

    it("counts for a job what it drew, although the old render has more frames", () => {
      expect(job(900, 2_000, ...old, ...drawn("exr", 100, 1_000))).toBe("exr 100");
      expect(job(900, 2_000, ...old, ...drawn("exr", 1, 1_000))).toBe("exr 1");
      expect(job(900, 2_000, ...drawn("exr", 144, 0), ...drawn("jpg", 20, 1_000))).toBe("jpg 20");
      // It drew nothing, because its workers skip what is there.
      expect(job(900, 2_000, ...old)).toBe("png 144");
    });

    it("leaves the frames of a job alone when a later one draws another type", () => {
      expect(job(0, 160, ...old, ...drawn("exr", 144, 1_000))).toBe("png 144");
      // Also while the two overlap.
      expect(job(0, 160, ...old, ...drawn("exr", 100, 100))).toBe("png 144");
      expect(job(100, 400, ...old, ...drawn("exr", 100, 100))).toBe("exr 100");
    });

    it("counts a render and not the previews that were written with it", () => {
      const both = [...drawn("exr", 100, 1_000), ...drawn("jpg", 100, 1_000.5)];
      expect(job(900, 2_000, ...old, ...both)).toBe("exr 100");
      expect(job(900, 2_000, ...old, ...both, { name: "0101.jpg", at: 1_101 })).toBe("exr 100");
      // Previews of frames that were there before.
      const most = [...drawn("exr", 144, 0), ...drawn("jpg", 144, 1_000)];
      expect(job(140, 2_000, ...most)).toBe("exr 144");
      // Previews that go over an old draft of their own type.
      const draft = drawn("jpg", 144, 0).map((file, index) =>
        index < 100 ? { ...file, at: 1_000.5 + index } : file,
      );
      expect(job(900, 2_000, ...draft, ...drawn("exr", 100, 1_000))).toBe("exr 100");
    });

    it("does not take an old render for the work of a job that wrote nothing", () => {
      // Run again after a crash at frame 100, and it failed before its first frame.
      const crashed = [...old, ...drawn("exr", 100, 1_000)];
      expect(job(3_000, 3_010, ...crashed)).toBe("exr 100");
      // The command only started workers, which draw after it is over.
      expect(job(900, 902, ...crashed)).toBe("exr 100");
    });

    it("takes the files a job claimed for its work when it finished none", () => {
      const claimed = drawn("exr", 4, 1_000);
      const sequences = collect([...old, ...claimed].map(({ name }) => name));
      const target = (from: number, until: number) =>
        sequenceOfJob(
          sequences,
          range,
          { from, until, lateUntil: until + 15 },
          clock(old),
          clock(claimed),
        )?.extension;
      expect(target(900, 1_200)).toBe("exr");
      // Workers claimed them that its command left behind.
      expect(target(900, 902)).toBe("exr");
      // A job before it claimed them, and it only passed them over.
      expect(target(3_000, 3_010)).toBe("exr");
      // They say nothing about the job that drew the old ones.
      expect(target(0, 160)).toBe("png");
    });

    it("keeps what a job drew when the next one draws another type seconds later", () => {
      const next = drawn("exr", 4, 8);
      const target = (from: number, until: number, ...files: Drawn[]) =>
        sequenceOfJob(
          collect(files.map(({ name }) => name)),
          range,
          { from, until, lateUntil: until + 15 },
          clock(files),
        )?.extension;
      expect(target(0, 4, ...drawn("png", 4, 0), ...next)).toBe("png");
      // A first frame that comes a moment after the end is still its own.
      expect(target(5, 6, ...drawn("png", 4, -1_000), ...next)).toBe("exr");
    });

    it("leaves to the next job what was written once that one began", () => {
      const target = (files: Drawn[], claimed: Drawn[], next?: number) =>
        sequenceOfJob(
          collect([...files, ...claimed].map(({ name }) => name)),
          range,
          { from: 900, until: 902, lateUntil: 917, next },
          clock(files),
          clock(claimed),
        )?.extension;
      // This job passed over the old frames and wrote nothing.
      expect(target(old, drawn("exr", 4, 1_000), 990)).toBe("png");
      expect(target([...old, ...drawn("exr", 144, 1_000)], [], 990)).toBe("png");
      expect(target([...old, ...drawn("exr", 144, 910)], [], 905)).toBe("png");
      // Without a next job, or before it began, its own workers wrote them.
      expect(target(old, drawn("exr", 4, 1_000))).toBe("exr");
      expect(target([...old, ...drawn("exr", 100, 910)], [], 950)).toBe("exr");
    });

    it("is not put off by a trial frame from before or an old frame drawn again", () => {
      const again = drawn("exr", 100, 1_000);
      again[0].at = again[71].at = -500;
      const repaired = old.map((file, index) => (index === 9 ? { ...file, at: 1_050 } : file));
      expect(job(900, 2_000, ...repaired, ...again)).toBe("exr 100");
      expect(note(...repaired, ...again)).toBe("exr 100");
    });

    it("names newer frames that the count of a folder leaves out", () => {
      expect(note(...old, ...drawn("exr", 100, 1_000))).toBe("exr 100");
      expect(note(...old, ...drawn("exr", 1, 1_000))).toBe("exr 1");
      // Not finished yet, or whole and therefore counted.
      expect(note(...old, { name: "0001.exr" })).toBeUndefined();
      expect(note(...old, ...drawn("exr", 144, 1_000))).toBeUndefined();
      expect(shown(...old, ...drawn("exr", 143, 1_000))).toBe("png");
      // Older ones, and copies that all have the same date.
      expect(note(...drawn("png", 144, 1_000), ...drawn("exr", 100, 0))).toBeUndefined();
      const copies = [...old, ...drawn("exr", 100, 0)].map(({ name }) => ({ name, at: 5 }));
      expect(note(...copies)).toBeUndefined();
    });

    it("goes over to the newer render once it has as many frames", () => {
      expect(shown(...old, ...drawn("exr", 144, 1_000))).toBe("exr");
      // Whatever the alphabet says, and although the old one has frames outside the shot.
      expect(shown(...drawn("jpg", 144, 0), ...drawn("png", 144, 1_000))).toBe("png");
      expect(shown(...old, ...drawn("tif", 144, 1_000))).toBe("tif");
      expect(shown(...old, { name: "0000.png", at: 0 }, ...drawn("exr", 144, 1_000))).toBe("exr");
      // Not to previews, nor back to an older render.
      expect(shown(...drawn("exr", 144, 0), ...drawn("png", 144, 1_000))).toBe("exr");
      expect(shown(...drawn("exr", 144, 1_000), ...drawn("dpx", 144, 0))).toBe("exr");
    });

    it("says nothing about previews and pictures written along with each frame", () => {
      const exr = drawn("exr", 144, 0);
      expect(note(...exr, ...drawn("jpg", 15, 1_000))).toBeUndefined();
      expect(note(...exr, ...drawn("png", 143, 1_000))).toBeUndefined();
      expect(note(...exr, ...drawn("tif", 20, 1_000, "small_"))).toBeUndefined();
      expect(note(...old, ...drawn("exr", 143, 0.5))).toBeUndefined();
    });
  });

  it("never fills a missing picture with a data pass named before or after its number", () => {
    const passes = ["depth_0001.exr", "depth_0002.exr", "s1.MASK.0002.exr", "0002_Z.exr"];
    expect(mainSequence(collect(passes))).toBeNull();
    const main = mainSequence(collect([...passes, "beauty_0001.exr"]), { start: 1, end: 2 });
    expect([...main!.frames.keys()]).toEqual([1]);
    expect(mainSequence(collect(["masked_0001.exr"]))?.prefix).toBe("masked_");
  });

  it("accepts an explicit picture label in a shot whose title contains a layer name", () => {
    const pictures = collect([
      "shadow_road.beauty_0001.exr",
      "shadow_road.beauty_0002_depth.exr",
      "shadow_road.beauty_mask_0003.exr",
    ]);
    expect(pictures).toHaveLength(1);
    expect([...pictures[0].frames.keys()]).toEqual([1]);
    expect(collect(["mist.COMBINED.0001.exr", "motion-rgba-0002.png"])).toHaveLength(2);
  });

  it("does not take a few numbered stills for a shot", () => {
    const stills = collect(["v1.jpg", "v2.jpg", "v3.jpg", "v4.jpg", "v5.jpg"]);
    expect(isSequence(stills[0])).toBe(false);
    expect(isSequence(collect(["001.png", "002.png", "003.png", "004.png"])[0])).toBe(false);
    const unpadded = collect(Array.from({ length: 24 }, (_, i) => `${i + 1}.png`));
    expect(isSequence(unpadded[0])).toBe(true);
    expect(sequenceRange(unpadded[0])).toEqual({ first: 1, last: 24 });
  });
});
