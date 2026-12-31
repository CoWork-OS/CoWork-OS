/**
 * Plays a cut and stops at any frame, alone or beside another cut in step. Stills are shown the
 * same way without the transport.
 *
 * Keys, for everything around the player as well (ReviewTab passes them on):
 *   ← →  one frame      Shift+← →  one second      Home End  first and last frame
 *   J K L  backward, stop, forward; again for 2× and 4×      Space  play or pause
 *   M  sound      N  write a note      F  full screen
 * Holding a key down repeats only the steps.
 */
import { memo, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Maximize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { formatFrameTime, type StudioCut, type StudioFilm } from "../../../shared/studio";
import { isStill, useFrame, type FrameClock, type PlayerCommand } from "./cut-playback";
import { cutLabel, formatNumber } from "./format";
import { Button, IconButton, InlineError, Menu } from "./primitives";
import { useCutMedia, usePlayback, type CutMediaState, type Playback } from "./use-cut-player";

export interface CutPlayerHandle {
  /** Stops at a frame. */
  show: (frame: number) => void;
  pause: () => void;
  run: (command: PlayerCommand) => void;
}

export interface CutMarker {
  id: string;
  frame: number;
  text: string;
  done: boolean;
}

export interface CutPlayerProps {
  cut: StudioCut;
  /** Its file, read by the tab: a decision has to wait until a new version is open. */
  media: CutMediaState;
  film: Pick<StudioFilm, "fps" | "width" | "height">;
  workspacePath: string;
  /** Carries the frame on screen to the notes. */
  clock: FrameClock;
  markers: readonly CutMarker[];
  /** Cuts it can be laid beside. */
  others: readonly StudioCut[];
  ref?: Ref<CutPlayerHandle>;
}

export function CutPlayer({
  cut,
  media,
  film,
  workspacePath,
  clock,
  markers,
  others,
  ref,
}: CutPlayerProps) {
  const [besideId, setBesideId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const beside = others.find((other) => other.id === besideId && !other.missing) ?? null;
  const besideMedia = useCutMedia(beside?.path ?? null, workspacePath, beside?.fileVersion);
  const playback = usePlayback(film.fps, clock);

  const run = (command: PlayerCommand) => {
    if (command.kind === "mute") setMuted((current) => !current);
    else if (command.kind === "fullscreen") toggleFullScreen(rootRef.current);
    else playback.run(command);
  };
  const latest = useRef(run);
  latest.current = run;
  const { show, pause } = playback;
  useImperativeHandle(ref, () => ({ show, pause, run: (command) => latest.current(command) }), [
    pause,
    show,
  ]);

  // Its controls are there from the start, so that nothing moves when the video is ready.
  const isVideo =
    !cut.missing &&
    !media.problem &&
    (media.media ? media.media.kind === "video" : !isStill(cut.path));
  return (
    <div className="fs-cut-player" ref={rootRef}>
      <div className="fs-cut-stages" data-compare={beside ? true : undefined}>
        <CutStage
          cut={cut}
          film={film}
          media={media}
          playback={playback}
          muted={muted}
          named={beside !== null}
          workspacePath={workspacePath}
        />
        {beside && (
          <CutStage
            second
            muted
            named
            cut={beside}
            film={film}
            media={besideMedia}
            playback={playback}
            workspacePath={workspacePath}
          />
        )}
      </div>
      <div className="fs-cut-transport">
        {isVideo && (
          <>
            <FrameSlider clock={clock} playback={playback} markers={markers} fps={film.fps} />
            <div className="fs-cut-keys">
              <IconButton
                icon={ChevronLeft}
                label="One frame back (←)"
                onClick={() => run({ kind: "step", frames: -1 })}
              />
              <IconButton
                icon={playback.speed === 0 ? Play : Pause}
                label={playback.speed === 0 ? "Play (Space)" : "Pause (Space)"}
                onClick={() => run({ kind: "toggle" })}
              />
              <IconButton
                icon={ChevronRight}
                label="One frame on (→)"
                onClick={() => run({ kind: "step", frames: 1 })}
              />
            </div>
            <FrameTime clock={clock} total={playback.total} fps={film.fps} speed={playback.speed} />
          </>
        )}
        <div className="fs-cut-tools">
          {beside ? (
            <Button size="sm" variant="plain" icon={X} onClick={() => setBesideId(null)}>
              End comparison
            </Button>
          ) : (
            others.length > 0 && (
              <Menu
                label="Compare with"
                title="Shows another cut beside this one, in step"
                triggerClassName="fs-button plain sm"
                items={others.map((other) => ({
                  id: other.id,
                  label: other.label,
                  hint: cutLabel(other).label,
                  disabled: other.missing,
                  onSelect: () => setBesideId(other.id),
                }))}
              >
                <Columns2 size={14} aria-hidden="true" />
                Compare
              </Menu>
            )
          )}
          {isVideo && (
            <IconButton
              icon={muted ? VolumeX : Volume2}
              label={muted ? "Sound on (M)" : "Sound off (M)"}
              onClick={() => run({ kind: "mute" })}
            />
          )}
          {(isVideo || media.media) && (
            <IconButton
              icon={Maximize2}
              label="Full screen (F)"
              onClick={() => run({ kind: "fullscreen" })}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function toggleFullScreen(root: HTMLElement | null): void {
  // Refused only when the window can't do it; the player stays as it is.
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void root?.requestFullscreen().catch(() => undefined);
}

// ---- The picture -----------------------------------------------------------------------------

function CutStage({
  cut,
  film,
  media: { media, problem, reload, renew },
  playback,
  second = false,
  muted,
  named,
  workspacePath,
}: {
  cut: StudioCut;
  film: CutPlayerProps["film"];
  media: CutMediaState;
  playback: Playback;
  /** The one that is compared with; it follows the first and is silent. */
  second?: boolean;
  muted: boolean;
  named: boolean;
  workspacePath: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const unplayable = media !== null && broken === media.url;
  const trouble = cut.missing
    ? "The file is not there any more."
    : (problem ?? (unplayable ? "This video can't be played here." : null));
  const openOutside = async () => {
    try {
      // Answers with a message when it could not be opened.
      setOpenError((await window.electronAPI.openFile(cut.path, workspacePath)) || null);
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <figure className="fs-cut-stage">
      {/* Keys work without it; the click is the usual shortcut for the play button. */}
      <div
        className="fs-cut-picture"
        style={{ aspectRatio: `${Math.max(1, film.width)} / ${Math.max(1, film.height)}` }}
        onClick={() => {
          if (media?.kind === "video" && !trouble) playback.run({ kind: "toggle" });
        }}
      >
        {media?.kind === "video" && !trouble && (
          <video
            ref={second ? playback.second : playback.primary}
            src={media.url}
            muted={muted}
            playsInline
            preload="auto"
            aria-label={cut.label}
            onLoadedMetadata={(event) => playback.onLoaded(event.currentTarget)}
            onSeeked={(event) => playback.onSeeked(event.currentTarget)}
            onPause={(event) => playback.onPaused(event.currentTarget)}
            onEnded={(event) => playback.onEnded(event.currentTarget)}
            onSeeking={renew}
            onWaiting={renew}
            onError={() => {
              if (!renew()) setBroken(media.url);
            }}
          />
        )}
        {media?.kind === "image" && <img src={media.url} alt={cut.label} />}
        {!media && !trouble && (
          <span className="fs-frame-note loading-note" role="status">
            Opening…
          </span>
        )}
        {trouble && (
          <div className="fs-cut-trouble">
            <p>{trouble}</p>
            {!cut.missing && (
              <div className="fs-row">
                <Button size="sm" onClick={reload}>
                  Try again
                </Button>
                <Button size="sm" onClick={() => void openOutside()}>
                  Open in another app
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      {named && (
        <figcaption className="fs-truncate">
          {cut.label} <span className="fs-quiet">{cutLabel(cut).label}</span>
        </figcaption>
      )}
      {openError && <InlineError>{openError}</InlineError>}
    </figure>
  );
}

// ---- Time ------------------------------------------------------------------------------------

function FrameTime({
  clock,
  total,
  fps,
  speed,
}: {
  clock: FrameClock;
  total: number | null;
  fps: number;
  speed: number;
}) {
  const frame = useFrame(clock);
  const quick = speed !== 0 && speed !== 1;
  return (
    <p className="fs-cut-time fs-num">
      <strong>{formatFrameTime(frame, fps)}</strong>
      <span className="fs-quiet">
        {" "}
        / {total === null ? "–" : formatFrameTime(total, fps)}
        <span className="fs-cut-frame"> · Frame {frame}</span>
      </span>
      {quick && (
        <span className="fs-quiet">
          {" "}
          · {speed < 0 ? "backward " : ""}
          {Math.abs(speed)}×
        </span>
      )}
    </p>
  );
}

function FrameSlider({
  clock,
  playback,
  markers,
  fps,
}: {
  clock: FrameClock;
  playback: Playback;
  markers: readonly CutMarker[];
  fps: number;
}) {
  const frame = useFrame(clock);
  const last = Math.max(0, (playback.total ?? 1) - 1);
  return (
    <div className="fs-cut-slider" style={at(frame, last)}>
      <input
        type="range"
        min={0}
        max={last}
        step={1}
        value={frame}
        disabled={last === 0}
        aria-label="Frame"
        aria-valuetext={`${formatFrameTime(frame, fps)}, frame ${formatNumber(frame)}`}
        onChange={(event) => playback.show(Number(event.target.value))}
      />
      {last > 0 && <Markers markers={markers} last={last} fps={fps} onShow={playback.show} />}
    </div>
  );
}

/** The notes list has the same places for the keyboard. */
const Markers = memo(function Markers({
  markers,
  last,
  fps,
  onShow,
}: {
  markers: readonly CutMarker[];
  last: number;
  fps: number;
  onShow: (frame: number) => void;
}) {
  return (
    <div className="fs-cut-markers" aria-hidden="true">
      {markers.map((marker) => (
        <button
          key={marker.id}
          type="button"
          tabIndex={-1}
          data-done={marker.done || undefined}
          style={at(Math.min(marker.frame, last), last)}
          title={`${formatFrameTime(marker.frame, fps)} ${marker.text}`}
          onClick={() => onShow(marker.frame)}
        />
      ))}
    </div>
  );
});

const at = (frame: number, last: number) =>
  ({ "--fs-at": last > 0 ? frame / last : 0 }) as CSSProperties;
