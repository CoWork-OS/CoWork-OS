import { useCallback, useEffect, useRef, useState } from "react";
import type { ImageVersion } from "../../../shared/image-versions";

/** How long, and how often, the list is checked for a new version after asking for an edit. */
const WATCH_MS = 3 * 60 * 1000;
const WATCH_EVERY_MS = 4000;

/**
 * An image's versions in its workspace. After an edit is asked for, the list is checked for a
 * while, and `onNewVersion` gets the first version that wasn't there before.
 */
export function useImageVersions(
  filePath: string | undefined,
  workspacePath: string | undefined,
  onNewVersion?: (version: ImageVersion) => void,
) {
  const [versions, setVersions] = useState<ImageVersion[]>([]);
  const [watching, setWatching] = useState(false);
  const knownRef = useRef<Set<string>>(new Set());
  const onNewVersionRef = useRef(onNewVersion);
  onNewVersionRef.current = onNewVersion;

  const refresh = useCallback(async () => {
    if (!filePath || !workspacePath || typeof window.electronAPI?.listImageVersions !== "function")
      return [];
    try {
      const list = await window.electronAPI.listImageVersions(filePath, workspacePath);
      const next = Array.isArray(list) ? list : [];
      setVersions(next);
      return next;
    } catch {
      return [];
    }
  }, [filePath, workspacePath]);

  useEffect(() => {
    knownRef.current = new Set();
    setVersions([]);
    void refresh().then((list) => {
      knownRef.current = new Set(list.map((version) => version.path));
    });
  }, [refresh]);

  useEffect(() => {
    if (!watching) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > WATCH_MS) {
        setWatching(false);
        return;
      }
      void refresh().then((list) => {
        const fresh = list.find((version) => !knownRef.current.has(version.path));
        if (!fresh) return;
        knownRef.current = new Set(list.map((version) => version.path));
        setWatching(false);
        onNewVersionRef.current?.(fresh);
      });
    }, WATCH_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [watching, refresh]);

  const watchForNewVersion = useCallback(() => {
    knownRef.current = new Set(versions.map((version) => version.path));
    setWatching(true);
  }, [versions]);

  return { versions, watching, refresh, watchForNewVersion };
}
