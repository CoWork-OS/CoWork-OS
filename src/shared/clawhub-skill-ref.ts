import type { SkillRegistryEntry } from "./types";

/**
 * Which ClawHub skill is meant. Several authors can publish a skill under one slug, so the slug
 * alone doesn't say whose code an install downloads.
 */
export interface ClawHubSkillRef {
  slug: string;
  /** The author's handle, lowercase and without "@". Missing when only a slug was given. */
  owner?: string;
}

const CLAWHUB_WEB_URL = "https://clawhub.ai";
// The rule ClawHub applies to handles (PUBLISHER_HANDLE_PATTERN in its source).
const OWNER_HANDLE = /^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/;

export function normalizeClawHubOwner(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const handle = value.trim().replace(/^@+/, "").toLowerCase();
  return OWNER_HANDLE.test(handle) ? handle : undefined;
}

function normalizeSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** An owner that isn't a valid handle makes the whole reference invalid; it is never dropped. */
function skillRef(owner: string, slug: string): ClawHubSkillRef | null {
  const handle = normalizeClawHubOwner(owner);
  const normalized = normalizeSlug(slug);
  return handle && normalized ? { owner: handle, slug: normalized } : null;
}

function parseUrl(value: string): ClawHubSkillRef | null {
  let parts: string[];
  try {
    const url = new URL(value);
    if (url.hostname.replace(/^www\./i, "").toLowerCase() !== "clawhub.ai") return null;
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts.length === 0 || parts[0] === "skills") return null;
  if (parts.length === 1) {
    const slug = normalizeSlug(parts[0]);
    return slug ? { slug } : null;
  }
  // clawhub.ai/<owner>/skills/<slug> is the current address, clawhub.ai/<owner>/<slug> the older one.
  if (parts[1] === "skills" && parts[2]) return skillRef(parts[0], parts[2]);
  return parts.length === 2 ? skillRef(parts[0], parts[1]) : null;
}

/**
 * Reads a ClawHub page address, `clawhub:<slug>`, `clawhub:<owner>/<slug>`, `@<owner>/<slug>` or a
 * plain slug. Returns null when it names no ClawHub skill.
 */
export function parseClawHubSkillRef(input: string): ClawHubSkillRef | null {
  const raw = input.trim();
  if (/^https?:\/\//i.test(raw)) return parseUrl(raw);

  const prefixed = /^clawhub:/i.test(raw);
  const value = prefixed ? raw.slice("clawhub:".length).trim() : raw;
  if (value.startsWith("@") || (prefixed && value.includes("/"))) {
    const parts = value.split("/");
    return parts.length === 2 ? skillRef(parts[0], parts[1]) : null;
  }
  const slug = normalizeSlug(value);
  return slug ? { slug } : null;
}

/** `clawhub:<owner>/<slug>`, or `clawhub:<slug>` when the author isn't known. */
export function formatClawHubSkillRef(ref: ClawHubSkillRef): string {
  return `clawhub:${ref.owner ? `${ref.owner}/` : ""}${ref.slug}`;
}

export function clawHubSkillUrl(ref: ClawHubSkillRef): string {
  return ref.owner ? `${CLAWHUB_WEB_URL}/${ref.owner}/${ref.slug}` : `${CLAWHUB_WEB_URL}/skills`;
}

/**
 * The ClawHub skill an installed skill came from, as its stored links say. Older versions stored a
 * pasted address even when the skill was someone else's, so an author who is recorded separately
 * and differs from the link leaves the author unknown.
 */
export function installedClawHubRef(metadata?: {
  author?: unknown;
  homepage?: unknown;
  repository?: unknown;
}): ClawHubSkillRef | null {
  for (const link of [metadata?.homepage, metadata?.repository]) {
    if (typeof link !== "string" || !/^(?:clawhub:|https?:\/\/)/i.test(link.trim())) continue;
    const ref = parseClawHubSkillRef(link);
    if (!ref) continue;
    const sameAuthor =
      typeof metadata?.author !== "string" || normalizeClawHubOwner(metadata.author) === ref.owner;
    return sameAuthor ? ref : { slug: ref.slug };
  }
  return null;
}

/** Tells catalog skills apart. Two ClawHub authors' skills can share an id. */
export function skillEntryKey(
  skill: Pick<SkillRegistryEntry, "id" | "source" | "ownerHandle">,
): string {
  return skill.source === "clawhub"
    ? formatClawHubSkillRef({ slug: skill.id, owner: skill.ownerHandle })
    : skill.id;
}
