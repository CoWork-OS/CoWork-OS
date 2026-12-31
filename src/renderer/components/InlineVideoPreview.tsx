import { useEffect, useRef, useState } from "react";
import type { FileViewerResult } from "../../electron/preload";
import { usePreviewFileReader } from "../utils/preview-files";
import { createVideoObjectUrl, hasMediaUrlExpired } from "../utils/videoPlayback";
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
  const readFile = usePreviewFileReader();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<FileViewerResult["data"] | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlReadAtRef = useRef(0);
  const renewingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      setResult(null);

      try {
        const response = await readFile(filePath, workspacePath);
        if (cancelled) return;
        if (!response.success || !response.data) {
          setError(response.error || "Failed to load video preview");
          return;
        }
        if (response.data.fileType !== "video" || !response.data.playbackUrl) {
          setError("File is not a previewable video.");
          return;
        }
        urlReadAtRef.current = Date.now();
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
  }, [filePath, workspacePath, readFile]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (!posterPath || !workspacePath) {
        setPosterUrl(null);
        return;
      }

      try {
        const response = await readFile(posterPath, workspacePath, {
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
  }, [posterPath, workspacePath, readFile]);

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

  // The address of a larger video stops working after a while. A player that needs more of the
  // file then only waits, without an error, so it asks here for a new address.
  const renewUrl = (): boolean => {
    if (!playbackUrl || !hasMediaUrlExpired(playbackUrl, urlReadAtRef.current)) return false;
    if (renewingRef.current) return true;
    renewingRef.current = true;
    void window.electronAPI
      .readFileForViewer(filePath, workspacePath)
      .then((response) => {
        if (!response.success || !response.data?.playbackUrl) {
          setError(response.error || "Failed to load video preview");
          return;
        }
        urlReadAtRef.current = Date.now();
        setResult(response.data);
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : "Failed to load video preview"),
      )
      .finally(() => {
        renewingRef.current = false;
      });
    return true;
  };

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
          key={filePath}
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
          renewUrl={renewUrl}
          onError={() => setError("This video failed to load in the app preview.")}
        />
      )}
    </div>
  );
}
