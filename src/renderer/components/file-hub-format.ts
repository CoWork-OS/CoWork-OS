import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(ms: number, language: SupportedLanguage = "en"): string {
  const d = new Date(ms);
  const now = Date.now();
  const diff = now - ms;
  if (diff < 3600000) {
    return translate(language, "fileHub.time.minAgo", {
      count: Math.floor(diff / 60000),
    });
  }
  if (diff < 86400000) {
    return translate(language, "fileHub.time.hourAgo", {
      count: Math.floor(diff / 3600000),
    });
  }
  return d.toLocaleDateString();
}
