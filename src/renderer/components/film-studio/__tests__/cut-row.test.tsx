/** The picture beside a version in the lists of Shots and Review. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { StudioCut } from "../../../../shared/studio";
import { CutRow } from "../ReviewTab";
import { filmSnapshot } from "./fixtures";

const asked = vi.hoisted(() => [] as Array<string | undefined>);
vi.mock("../FramePicture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../FramePicture")>()),
  FramePicture: ({ cut }: { cut?: StudioCut }) => {
    asked.push(cut?.id);
    return null;
  },
}));

const picturesOf = (...cuts: StudioCut[]) => {
  asked.length = 0;
  const snapshot = { ...filmSnapshot(), cuts };
  for (const cut of cuts) {
    renderToStaticMarkup(
      <CutRow cut={cut} snapshot={snapshot} selected={false} onChoose={() => undefined} />,
    );
  }
  return asked;
};

it("shows each version's own picture, also for a shot without frames", () => {
  const snapshot = filmSnapshot();
  const [cut] = snapshot.cuts;
  const version = (id: string, shotId: string | null): StudioCut => ({
    ...cut,
    id,
    shotId,
    path: `renders/${id}.mp4`,
    missing: false,
  });
  const drawn = snapshot.shots[0].id;
  expect(picturesOf(version("v1", drawn), version("v2", drawn), version("v3", null))).toEqual([
    "v1",
    "v2",
    "v3",
  ]);
  expect(picturesOf({ ...version("gone", drawn), missing: true })).toEqual([]);
});
