/**
 * A shot that is handed in as videos instead of counted frames, such as the soundtrack: the
 * newest one to play, and all of them to choose from. Deciding about one is done on Review.
 */
import { useState, type KeyboardEvent, useRef } from "react";
import type { StudioCut, StudioShot } from "../../../shared/studio";
import { FrameClock, keyPlace, repeats, resolvePlayerKey } from "./cut-playback";
import { CutPlayer, type CutPlayerHandle } from "./CutPlayer";
import { Button, Section } from "./primitives";
import { CutRow, showOnReview } from "./ReviewTab";
import type { FilmPageContext } from "./studio-page";
import { useCutMedia } from "./use-cut-player";

export function ShotVersions({
  page,
  shot,
  versions,
}: {
  page: FilmPageContext;
  shot: StudioShot;
  /** Newest first, never empty. */
  versions: readonly StudioCut[];
}) {
  // One that comes in later does not replace the one being played.
  const [shownId, setShownId] = useState(versions[0].id);
  const cut = versions.find(({ id }) => id === shownId) ?? versions[0];
  const openReview = () => {
    showOnReview(cut);
    page.openTab("review");
  };
  return (
    <>
      <VersionPlayer
        key={cut.id}
        page={page}
        cut={cut}
        others={versions.filter(({ id }) => id !== cut.id)}
      />
      <Section
        title="Versions"
        note={versions.length}
        actions={
          <Button size="sm" variant="plain" onClick={openReview}>
            Open on Review
          </Button>
        }
      >
        <ul className="fs-cut-list" aria-label={`Versions of ${shot.code}`}>
          {versions.map((version) => (
            <CutRow
              key={version.id}
              cut={version}
              snapshot={page.snapshot}
              selected={version.id === cut.id}
              onChoose={setShownId}
            />
          ))}
        </ul>
      </Section>
    </>
  );
}

function VersionPlayer({
  page: { snapshot },
  cut,
  others,
}: {
  page: FilmPageContext;
  cut: StudioCut;
  others: readonly StudioCut[];
}) {
  const { film, workspacePath } = snapshot;
  const [clock] = useState(() => new FrameClock(0));
  const player = useRef<CutPlayerHandle>(null);
  const media = useCutMedia(cut.missing ? null : cut.path, workspacePath, cut.fileVersion);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const command = resolvePlayerKey(event, keyPlace(event.target));
    // Notes are written on Review.
    if (!command || command.kind === "note") return;
    event.preventDefault();
    if (!event.repeat || repeats(command)) player.current?.run(command);
  };
  return (
    <div role="group" aria-label={cut.label} onKeyDown={onKeyDown}>
      <CutPlayer
        ref={player}
        cut={cut}
        media={media}
        film={film}
        workspacePath={workspacePath}
        clock={clock}
        markers={NO_MARKERS}
        others={others}
      />
    </div>
  );
}

const NO_MARKERS: [] = [];
