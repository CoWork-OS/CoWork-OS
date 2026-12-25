import { useEffect, useState } from "react";
import type { FileViewerResult } from "../../electron/preload";
import { createVideoObjectUrl } from "../utils/videoPlayback";
import { InlineVideoPlayer } from "./InlineVideoPlayer";

type InlineVideoPreviewProps = {
  filePath: string;
  workspacePath: string;
  title?: string;
  posterPath?: string;
  muted?: boolean;
  loop?: boolean;
  className?: string;
  onOpenViewer?: (path: string) => void;
};

export function InlineVideoPreview({
  filePath,
  workspacePath,
  title,
  posterPath,
  muted = false,
  loop = false,
  className = "",
  onOpenViewer,
}: InlineVideoPreviewProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<FileViewerResult["data"] | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      setResult(null);

      try {
        const response = await window.electronAPI.readFileForViewer(filePath, workspacePath);
        if (cancelled) return;
        if (!response.success || !response.data) {
          setError(response.error || "Failed to load video preview");
          return;
        }
        if (response.data.fileType !== "video" || !response.data.playbackUrl) {
          setError("File is not a previewable video.");
          return;
        }
        setResult(response.data);
      } catch (e: unknown) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load video preview");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (filePath && workspacePath) {
      void run();
    } else {
      setLoading(false);
    }

    return () => {
      cancelled = true;
    };
  }, [filePath, workspacePath]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (!posterPath || !workspacePath) {
        setPosterUrl(null);
        return;
      }

      try {
        const response = await window.electronAPI.readFileForViewer(posterPath, workspacePath, {
          includeImageContent: true,
        });
        if (cancelled) return;
        if (response.success && response.data?.fileType === "image" && response.data.content) {
          setPosterUrl(response.data.content);
          return;
        }
        setPosterUrl(null);
      } catch {
        if (!cancelled) setPosterUrl(null);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [posterPath, workspacePath]);

  useEffect(() => {
    const nextUrl = result?.playbackUrl;
    if (!nextUrl) {
      setPlaybackUrl(null);
      return;
    }

    const resolvedUrl = createVideoObjectUrl(nextUrl);
    if (!resolvedUrl) {
      setPlaybackUrl(null);
      setError("Failed to prepare video playback.");
      return;
    }

    setPlaybackUrl(resolvedUrl);
    setError((current) => (current === "Failed to prepare video playback." ? null : current));

    return () => {
      if (resolvedUrl !== nextUrl) {
        URL.revokeObjectURL(resolvedUrl);
      }
    };
  }, [result?.playbackUrl]);

  const handleOpen = async () => {
    if (onOpenViewer) {
      onOpenViewer(filePath);
      return;
    }
    try {
      await window.electronAPI.openFile(filePath, workspacePath);
    } catch (e) {
      console.error("Failed to open file:", e);
    }
  };

  const displayTitle = title || result?.fileName || filePath.split("/").pop() || filePath;

  return (
    <div className={`inline-video-preview ${className}`.trim()}>
      {loading && <div className="inline-video-loading" role="status" aria-label="Loading video" />}

      {!loading && error && <div className="inline-video-error">{error}</div>}

      {!loading && !error && playbackUrl && (
        <InlineVideoPlayer
          key={playbackUrl}
          src={playbackUrl}
          label={displayTitle}
          poster={posterUrl || result?.posterDataUrl || undefined}
          muted={muted}
          loop={loop}
          onExpand={() => void handleOpen()}
          onLoaded={() =>
            setError((current) =>
              current === "This video failed to load in the app preview." ? null : current,
            )
          }
          onError={() => setError("This video failed to load in the app preview.")}
        />
      )}
    </div>
  );
}
