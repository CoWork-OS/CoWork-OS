import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Maximize2, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { formatVideoTime } from "./VideoLightbox";
import "./inline-video-player.css";

type InlineVideoPlayerProps = {
  src: string;
  /** Names the player for screen readers. */
  label: string;
  poster?: string;
  muted?: boolean;
  loop?: boolean;
  onExpand?: () => void;
  onLoaded?: () => void;
  /** Asks for a new `src` when this one has expired; false when it still works. */
  renewUrl?: () => boolean;
  onError?: () => void;
};

const IDLE_MS = 2200;

/**
 * A video in the conversation: the picture itself with rounded corners, a play button in the
 * middle and controls that lie over its lower edge while the pointer is on it. The larger player
 * with speed, loop and full screen is VideoLightbox, opened with the expand button.
 */
export function InlineVideoPlayer({
  src,
  label,
  poster,
  muted: startMuted = false,
  loop = false,
  onExpand,
  onLoaded,
  renewUrl,
  onError,
}: InlineVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resumeRef = useRef<{ time: number; play: boolean } | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(startMuted);
  const [ratio, setRatio] = useState<number | null>(null);
  const [active, setActive] = useState(false);

  const clearIdleTimer = () => {
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  };

  // The controls show while the pointer moves and fade out when it rests on a playing video.
  const wake = useCallback(() => {
    setActive(true);
    clearIdleTimer();
    idleTimerRef.current = window.setTimeout(() => setActive(false), IDLE_MS);
  }, []);

  useEffect(() => clearIdleTimer, []);

  // timeupdate fires only a few times a second; follow frames while playing so the bar is smooth.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video) setCurrentTime(video.currentTime);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const seekTo = (time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(time)) return;
    video.currentTime = time;
    setCurrentTime(time);
    setEnded(false);
  };

  // Remembers where the picture was, so that the new address goes on from there.
  const renew = (video: HTMLVideoElement): boolean => {
    if (!renewUrl?.()) return false;
    resumeRef.current = { time: video.currentTime, play: !video.paused };
    return true;
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const playLabel = playing ? "Pause" : ended ? "Replay" : "Play";
  const PlayIcon = playing ? Pause : ended ? RotateCcw : Play;

  return (
    <div
      className="inline-video-player"
      role="group"
      aria-label={label}
      data-controls={active || (started && !playing) ? "true" : undefined}
      data-playing={playing ? "true" : undefined}
      style={ratio ? ({ "--video-ratio": ratio } as CSSProperties) : undefined}
      onPointerMove={wake}
      onPointerLeave={() => {
        clearIdleTimer();
        setActive(false);
      }}
      // A card around the preview must not react to the player's own clicks.
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <video
        ref={videoRef}
        key={src}
        className="inline-video-player-picture"
        src={src}
        // blob: URLs hold data already in memory, so "auto" is fine and speeds up the first frame.
        // Media-server URLs would fetch the whole file, so only their metadata is loaded.
        preload={src.startsWith("blob:") ? "auto" : "metadata"}
        playsInline
        muted={muted}
        loop={loop}
        poster={poster}
        onClick={togglePlay}
        onPlay={() => {
          setPlaying(true);
          setStarted(true);
          setEnded(false);
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setEnded(true);
        }}
        onWaiting={(event) => renew(event.currentTarget)}
        onSeeking={(event) => renew(event.currentTarget)}
        onLoadedMetadata={(event) => {
          const resume = resumeRef.current;
          resumeRef.current = null;
          if (resume) {
            event.currentTarget.currentTime = resume.time;
            if (resume.play) void event.currentTarget.play().catch(() => {});
            else setPlaying(false);
          }
          const { duration: length, videoWidth, videoHeight } = event.currentTarget;
          if (Number.isFinite(length)) setDuration(length);
          if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight);
          onLoaded?.();
        }}
        onDurationChange={(event) => {
          const length = event.currentTarget.duration;
          if (Number.isFinite(length)) setDuration(length);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onError={(event) => {
          if (!renew(event.currentTarget)) onError?.();
        }}
      />

      {!playing && (
        <button
          type="button"
          className="inline-video-player-start"
          onClick={togglePlay}
          aria-label={playLabel}
        >
          <PlayIcon size={22} fill={ended ? "none" : "currentColor"} aria-hidden="true" />
        </button>
      )}

      <div className="inline-video-player-controls">
        <input
          type="range"
          className="inline-video-player-seek"
          min={0}
          max={duration || 1}
          step="any"
          value={Math.min(currentTime, duration || 1)}
          disabled={!duration}
          aria-label="Seek"
          aria-valuetext={`${formatVideoTime(currentTime)} of ${formatVideoTime(duration)}`}
          style={{ "--video-progress": `${progress}%` } as CSSProperties}
          onChange={(event) => seekTo(Number(event.currentTarget.value))}
        />
        <div className="inline-video-player-row">
          <button
            type="button"
            className="inline-video-player-btn"
            onClick={togglePlay}
            title={playLabel}
            aria-label={playLabel}
          >
            <PlayIcon size={16} fill={ended ? "none" : "currentColor"} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="inline-video-player-btn"
            onClick={() => setMuted((value) => !value)}
            title={muted ? "Unmute" : "Mute"}
            aria-label={muted ? "Unmute" : "Mute"}
          >
            {muted ? (
              <VolumeX size={16} aria-hidden="true" />
            ) : (
              <Volume2 size={16} aria-hidden="true" />
            )}
          </button>
          <span className="inline-video-player-time">
            {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
          </span>
          {onExpand && (
            <button
              type="button"
              className="inline-video-player-btn inline-video-player-expand"
              onClick={() => {
                videoRef.current?.pause();
                onExpand();
              }}
              title="Open larger"
              aria-label="Open larger"
            >
              <Maximize2 size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
