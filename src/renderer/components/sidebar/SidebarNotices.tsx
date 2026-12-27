import { useTranslation } from "../../i18n/useTranslation";
import { CaretDownIcon, MegaphoneSimpleIcon } from "@phosphor-icons/react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { ArrowUpRight, Box, CalendarClock, Orbit, Sparkles, Trash2, X } from "lucide-react";
import { useFileDeletionDisabledWorkspace } from "../../hooks/useFileDeletionDisabledWorkspaces";
import { useRetiredSearchSwitch } from "../../hooks/useRetiredSearchSwitch";
import { useComposerPredictionAvailable } from "../../hooks/useComposerPredictions";
import { sidebarCopy } from "../../i18n/sidebar";

import { UseCasesGallery } from "../UseCasesGallery";
import { requestUseCasesGallery, requestUseCasesGalleryWhenReady } from "../use-cases-events";
import "./sidebar-notices.css";

/**
 * Sidebar notification area — the single place for lightweight, dismissable
 * notices in the left sidebar (rendered just above "Automated sessions").
 *
 * Notices show as a deck of cards: the first card sits on top with the next two
 * peeking behind it. Drag or flick the top card sideways to send it to the back
 * of the deck; the X removes a notice for good.
 *
 * To add a notice, append an entry to SIDEBAR_NOTICES below. Each notice:
 * - has a stable `id` (dismissal and "seen" state are keyed on it, so never reuse one),
 * - shows an icon, a title, a short description and an action button,
 * - can be dismissed with the X; dismissal persists in localStorage,
 * - makes the deck slide in only the first time it is ever shown.
 * Use `isVisible` to gate a notice on runtime conditions. Do not add ad-hoc
 * banners elsewhere in the sidebar. See docs/sidebar-notices.md.
 */
export interface SidebarNotice {
  id: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>;
  /** Short one-line name, also the card's accessible name. */
  label: string;
  /** Card heading. */
  title: string;
  /** Two or three short lines under the heading. */
  description: string;
  /** Action button text. Defaults to "Explore". */
  cta?: string;
  /** Marks a new feature with a small "New" badge in the card header. */
  isNew?: boolean;
  /** Show a change to an existing service once, even when tips are collapsed by default. */
  autoExpand?: boolean;
  /** Runs when the action button is clicked. */
  onActivate: (ctx: SidebarNoticeContext) => void;
  isVisible?: (ctx: SidebarNoticeVisibilityContext) => boolean;
}

export interface SidebarNoticeVisibilityContext {
  composerPredictionAvailable: boolean;
  /** Web search was moved off a provider whose service shut down. */
  searchMovedOffRetiredProvider: boolean;
  /** The selected workspace has a stored `delete: false` permission. */
  fileDeletionDisabled: boolean;
}

export interface SidebarNoticeContext {
  openUseCasesFallback: () => void;
  /** Opens a new session, whose welcome screen has a composer to fill. */
  startNewSession?: () => void;
}

export const SIDEBAR_NOTICES: SidebarNotice[] = [
  {
    // Google shut down Custom Search on 1 January 2027 and the provider was removed;
    // search is moved off it automatically (#914). Say so once.
    id: "google-search-ended-v1",
    autoExpand: true,
    icon: CalendarClock,
    label: "Google search has ended",
    title: "Web search moved off Google",
    description:
      "Google shut down Custom Search on 1 January 2027, so web search now uses another provider you set up, or DuckDuckGo. Choose a different one in Settings → AI Models → Web Search.",
    cta: "Open settings",
    isVisible: ({ searchMovedOffRetiredProvider }) => searchMovedOffRetiredProvider,
    onActivate: () => {
      window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "search" } }));
    },
  },
  {
    // Workspaces with a stored `delete: false` refuse delete_file and rm (#609, #1174).
    id: "file-deletion-disabled-v1",
    icon: Trash2,
    label: "File deletion is off for this workspace",
    title: "File deletion is turned off",
    description:
      "The agent can't delete files in this workspace, so commands like rm are refused. You can allow it in settings.",
    cta: "Open settings",
    isVisible: ({ fileDeletionDisabled }) => fileDeletionDisabled,
    onActivate: () => {
      window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "system" } }));
    },
  },
  {
    id: "composer-predictions-v1",
    icon: Sparkles,
    label: "New: Composer predictions",
    title: "Composer predictions",
    description:
      "Your next message, suggested after a response. Press Tab to accept, then edit and send. Uses your selected LLM provider and consumes tokens. Turn them on or off in Settings → Appearance → Composer.",
    cta: "Open settings",
    isNew: true,
    isVisible: ({ composerPredictionAvailable }) =>
      composerPredictionAvailable &&
      typeof window !== "undefined" &&
      Boolean(window.electronAPI?.getComposerPrediction),
    onActivate: () => {
      window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "appearance" } }));
    },
  },
  {
    id: "meshy-3d-v1",
    icon: Box,
    label: "New: 3D models with Meshy",
    title: "3D models with Meshy",
    description:
      "Ask for a game asset, a character or a 3D print. The approval card shows the credit cost first, and the model appears in the chat as a 3D view. Add your Meshy key in Settings → Connectors → Meshy.",
    cta: "Set up",
    isNew: true,
    onActivate: () => {
      window.dispatchEvent(
        new CustomEvent("open-settings", { detail: { tab: "connectors", connector: "meshy" } }),
      );
    },
  },
  {
    id: "use-cases-gallery-v1",
    icon: Orbit,
    label: "See how people use CoWork OS",
    title: "See how people use CoWork OS",
    description: "Browse examples of real tasks. Pick one and it fills the composer for you.",
    onActivate: (ctx) => {
      // Prefer the gallery centered over the visible composer: a picked example fills it.
      if (requestUseCasesGallery()) return;
      // With a session open there is none, and the window-level gallery can only be browsed
      // (its examples are disabled). Open a new session and ask its welcome screen instead.
      if (!ctx.startNewSession) {
        ctx.openUseCasesFallback();
        return;
      }
      ctx.startNewSession();
      void requestUseCasesGalleryWhenReady().then((opened) => {
        if (!opened) ctx.openUseCasesFallback();
      });
    },
  },
];

const DISMISSED_KEY = "cowork.sidebarNotices.dismissed";
const SEEN_KEY = "cowork.sidebarNotices.seen";

/** Cards drawn: the top one plus two peeking behind it. */
const DECK_DEPTH = 3;
/** A release past this share of the card width sends the card to the back. */
const COMMIT_DISTANCE = 0.35;
/** ...as does a flick faster than this, in px/ms. */
const COMMIT_VELOCITY = 0.5;
/** Movement below this many px counts as a click, not a drag. */
const DRAG_SLOP = 4;
/** Only movement within this many ms of release counts toward a flick. */
const FLICK_WINDOW_MS = 100;
const MAX_TILT_DEG = 8;
const FLY_MS = 240;
/** Longest spring back; "settling" ends here even if no transition fires (a plain click). */
const SETTLE_MS = 460;

function readIds(key: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function writeIds(key: string, ids: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Storage unavailable: notices still work for this session.
  }
}

/** Marks notices as seen (persisted) and returns the ids that were new. */
export function recordSeenSidebarNotices(
  notices: SidebarNotice[],
  seen = readIds(SEEN_KEY),
): string[] {
  const added = notices.filter((notice) => !seen.has(notice.id)).map((notice) => notice.id);
  for (const id of added) seen.add(id);
  if (added.length > 0) writeIds(SEEN_KEY, seen);
  return added;
}

/** Keeps the deck's current order, dropping hidden ids and appending newly visible ones. */
export function orderDeck(order: string[], visibleIds: string[]): string[] {
  const visible = new Set(visibleIds);
  const kept = order.filter((id) => visible.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...visibleIds.filter((id) => !keptSet.has(id))];
}

/** Rotates the deck so `steps` cards move from the top to the back (negative: back to top). */
export function rotateDeck(order: string[], steps: number): string[] {
  if (order.length < 2) return order;
  const n = ((steps % order.length) + order.length) % order.length;
  return [...order.slice(n), ...order.slice(0, n)];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface DragState {
  pointerId: number;
  startX: number;
  dx: number;
  lastX: number;
  lastT: number;
  velocity: number;
  moved: boolean;
}

export function SidebarNotices({
  onStartNewSession,
  workspaceId,
}: {
  onStartNewSession?: () => void;
  workspaceId?: string;
} = {}) {
  const composerPredictionAvailable = useComposerPredictionAvailable();
  const searchMovedOffRetiredProvider = useRetiredSearchSwitch()?.from === "google";
  const fileDeletionDisabled = useFileDeletionDisabledWorkspace(workspaceId);
  const { language, t } = useTranslation();
  const notices = sidebarCopy[language].notices;
  /** Card copy from the dictionary, falling back to the SIDEBAR_NOTICES registry entry. */
  const cardText = (notice: SidebarNotice) => notices.cards[notice.id] ?? notice;
  const [dismissed, setDismissed] = useState(() => readIds(DISMISSED_KEY));
  // Snapshot of notices seen before this mount, so only a deck with a brand-new notice animates in.
  const [seenAtMount] = useState(() => readIds(SEEN_KEY));
  const seen = useRef(new Set(seenAtMount));
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [arrivingId, setArrivingId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const busy = useRef(false);
  const flyTimer = useRef<number | undefined>(undefined);
  const settleTimer = useRef<number | undefined>(undefined);

  const visible = SIDEBAR_NOTICES.filter(
    (notice) =>
      !dismissed.has(notice.id) &&
      (notice.isVisible?.({
        composerPredictionAvailable,
        searchMovedOffRetiredProvider,
        fileDeletionDisabled,
      }) ??
        true),
  );
  const visibleIds = visible.map((notice) => notice.id);
  const deck = orderDeck(order, visibleIds)
    .map((id) => visible.find((notice) => notice.id === id))
    .filter((notice): notice is SidebarNotice => Boolean(notice));
  const top = deck[0];
  const topIndex = top ? visible.indexOf(top) : -1;
  const [disclosure, setDisclosure] = useState<boolean | null>(null);
  // A change to a configured service needs to be visible without opening the tips.
  const expanded =
    disclosure ?? visible.some((notice) => notice.autoExpand && !seenAtMount.has(notice.id));
  const isNewDeck = visible.some((notice) => !seenAtMount.has(notice.id));

  useEffect(() => {
    if (expanded && visible.length > 0) recordSeenSidebarNotices(visible, seen.current);
  }, [expanded, visibleIds.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      window.clearTimeout(flyTimer.current);
      window.clearTimeout(settleTimer.current);
    },
    [],
  );

  // Keyboard focus follows the top card when it changes under the user's focus.
  const refocusTop = useRef(false);
  const topId = top?.id;
  useEffect(() => {
    if (!refocusTop.current) return;
    refocusTop.current = false;
    deckRef.current?.querySelector<HTMLElement>(".sidebar-notice-card.is-depth-0")?.focus();
  }, [topId]);
  const keepFocus = () => {
    refocusTop.current = Boolean(deckRef.current?.contains(document.activeElement));
  };

  /** Drives the top card and the cards behind it through CSS variables, without re-rendering. */
  const setDrag = (dx: number, width: number) => {
    const el = deckRef.current;
    if (!el) return;
    const progress = Math.min(1, Math.abs(dx) / Math.max(1, width * COMMIT_DISTANCE));
    const tilt = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, dx / 14));
    el.style.setProperty("--notice-drag-x", `${dx}px`);
    el.style.setProperty("--notice-drag-tilt", `${tilt}deg`);
    el.style.setProperty("--notice-drag-progress", String(progress));
  };

  const resetDrag = () => {
    const el = deckRef.current;
    if (!el) return;
    el.style.removeProperty("--notice-drag-x");
    el.style.removeProperty("--notice-drag-tilt");
    el.style.removeProperty("--notice-drag-progress");
    el.style.removeProperty("--notice-fly-opacity");
  };

  const setDeckMode = (mode: "idle" | "dragging" | "settling" | "flying" | "snap") => {
    const el = deckRef.current;
    if (!el) return;
    el.dataset.mode = mode;
    window.clearTimeout(settleTimer.current);
    if (mode === "settling") {
      settleTimer.current = window.setTimeout(() => {
        if (deckRef.current?.dataset.mode === "settling") deckRef.current.dataset.mode = "idle";
      }, SETTLE_MS);
    }
  };

  const commitOrder = (next: string[]) => setOrder(next);

  /** Sends the top card off one side and brings the next one forward. */
  const flyOut = (direction: 1 | -1) => {
    keepFocus();
    const el = deckRef.current;
    if (!el || busy.current || deck.length < 2) return;
    busy.current = true;
    const width = el.offsetWidth || 240;
    const leaving = deck[0].id;
    setDeckMode("flying");
    if (prefersReducedMotion()) setDrag(0, width);
    else setDrag(direction * width * 1.25, width);
    el.style.setProperty("--notice-drag-progress", "1");
    el.style.setProperty("--notice-fly-opacity", "0");
    flyTimer.current = window.setTimeout(() => {
      // Snap without transitions: the next card already sits where the top card goes,
      // and the one that left fades in at the back of the deck.
      // All of it runs before the next paint, so no frame shows the old card back in place.
      setDeckMode("snap");
      resetDrag();
      flushSync(() => {
        commitOrder(
          rotateDeck(
            deck.map((notice) => notice.id),
            1,
          ),
        );
        setReturningId(null);
        setArrivingId(leaving);
      });
      busy.current = false;
      // Turn transitions back on once the snapped layout has painted.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (deckRef.current?.dataset.mode === "snap") setDeckMode("idle");
        }),
      );
    }, FLY_MS);
  };

  /** Brings the card at the back of the deck to the top. */
  const bringBack = () => {
    keepFocus();
    if (busy.current || deck.length < 2) return;
    setArrivingId(null);
    setReturningId(deck[deck.length - 1].id);
    commitOrder(
      rotateDeck(
        deck.map((notice) => notice.id),
        -1,
      ),
    );
  };

  /** Moves straight to a notice, from the dots. */
  const showNotice = (id: string) => {
    keepFocus();
    if (busy.current || !top || id === top.id) return;
    const ids = deck.map((notice) => notice.id);
    setArrivingId(null);
    setReturningId(id);
    commitOrder(rotateDeck(ids, ids.indexOf(id)));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (busy.current || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      dx: 0,
      lastX: event.clientX,
      lastT: event.timeStamp,
      velocity: 0,
      moved: false,
    };
    setDeckMode("dragging");
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const raw = event.clientX - state.startX;
    if (!state.moved && Math.abs(raw) < DRAG_SLOP) return;
    state.moved = true;
    // A lone card only gives a little: there is nothing behind it to show.
    state.dx = deck.length < 2 ? raw * 0.2 : raw;
    // Velocity over at least a frame, so one jittery sample cannot fake a flick.
    const dt = event.timeStamp - state.lastT;
    if (dt >= 16) {
      state.velocity = (event.clientX - state.lastX) / dt;
      state.lastX = event.clientX;
      state.lastT = event.timeStamp;
    }
    setDrag(state.dx, deckRef.current?.offsetWidth ?? 240);
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    suppressClick.current = state.moved;
    const width = deckRef.current?.offsetWidth ?? 240;
    const far = Math.abs(state.dx) > width * COMMIT_DISTANCE;
    // A pause before letting go is not a flick.
    const velocity = event.timeStamp - state.lastT > FLICK_WINDOW_MS ? 0 : state.velocity;
    const flicked =
      Math.abs(velocity) > COMMIT_VELOCITY && Math.sign(velocity) === Math.sign(state.dx);
    if (!cancelled && deck.length > 1 && state.moved && (far || flicked)) {
      flyOut(state.dx < 0 ? -1 : 1);
      return;
    }
    setDeckMode("settling");
    resetDrag();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      flyOut(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      bringBack();
    }
  };

  const dismiss = (id: string) => {
    keepFocus();
    const next = new Set(dismissed);
    next.add(id);
    writeIds(DISMISSED_KEY, next);
    setDeckMode("settling");
    setDismissed(next);
  };

  const activate = (notice: SidebarNotice) => {
    notice.onActivate({
      openUseCasesFallback: () => setGalleryOpen(true),
      startNewSession: onStartNewSession,
    });
  };

  return (
    <>
      {top && (
        <section
          className={`sidebar-notices${isNewDeck ? " sidebar-notices-new" : ""}`}
          aria-label={t("sidebar.notices.sectionLabel")}
          lang={language}
        >
          <button
            type="button"
            className="sidebar-panel-row sidebar-notice-toggle"
            aria-expanded={expanded}
            onClick={() => setDisclosure(!expanded)}
          >
            <MegaphoneSimpleIcon size={16} aria-hidden="true" />
            <span>{t("sidebar.notices.toggleLabel")}</span>
            <span className="sidebar-notice-count">{visible.length}</span>
            <CaretDownIcon size={13} aria-hidden="true" />
          </button>
          <div
            hidden={!expanded}
            ref={deckRef}
            className={`sidebar-notice-deck${deck.length > 1 ? " has-stack" : ""}${
              deck.length > 2 ? " has-deep-stack" : ""
            }`}
            data-mode="idle"
            onTransitionEnd={(event) => {
              if (event.target === event.currentTarget.firstElementChild) {
                const el = deckRef.current;
                if (el?.dataset.mode === "settling") el.dataset.mode = "idle";
              }
            }}
          >
            {deck.slice(0, DECK_DEPTH).map((notice, depth) => {
              const Icon = notice.icon;
              const isTop = depth === 0;
              const motion =
                notice.id === returningId && isTop
                  ? " is-returning"
                  : notice.id === arrivingId && !isTop
                    ? " is-arriving"
                    : "";
              return (
                <article
                  key={notice.id}
                  className={`sidebar-notice-card is-depth-${depth}${motion}`}
                  aria-label={cardText(notice).label}
                  aria-hidden={isTop ? undefined : true}
                  inert={isTop ? undefined : true}
                  tabIndex={isTop ? 0 : -1}
                  aria-roledescription={deck.length > 1 ? t("sidebar.notices.cardRole") : undefined}
                  onPointerDown={isTop ? onPointerDown : undefined}
                  onPointerMove={isTop ? onPointerMove : undefined}
                  onPointerUp={isTop ? (event) => endDrag(event, false) : undefined}
                  onPointerCancel={isTop ? (event) => endDrag(event, true) : undefined}
                  // Capture can go without a pointercancel (the window hides or loses focus).
                  onLostPointerCapture={isTop ? (event) => endDrag(event, true) : undefined}
                  onClickCapture={(event) => {
                    if (suppressClick.current) {
                      suppressClick.current = false;
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  onKeyDown={isTop ? onKeyDown : undefined}
                  onAnimationEnd={() => {
                    if (notice.id === arrivingId) setArrivingId(null);
                    if (notice.id === returningId) setReturningId(null);
                  }}
                >
                  <div className="sidebar-notice-art" aria-hidden="true">
                    <span className="sidebar-notice-art-icon">
                      <Icon size={22} strokeWidth={1.7} aria-hidden />
                    </span>
                    {notice.isNew && (
                      <span className="sidebar-notice-badge">{t("sidebar.notices.newBadge")}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="sidebar-notice-dismiss"
                    onClick={() => dismiss(notice.id)}
                    aria-label={t("sidebar.notices.dismissAria", { label: cardText(notice).label })}
                    title={t("sidebar.notices.dismissTitle")}
                  >
                    <X size={13} />
                  </button>
                  <div className="sidebar-notice-body">
                    <h3 className="sidebar-notice-title">{cardText(notice).title}</h3>
                    <p className="sidebar-notice-description">{cardText(notice).description}</p>
                    <div className="sidebar-notice-footer">
                      <button
                        type="button"
                        className="sidebar-notice-cta"
                        onClick={() => activate(notice)}
                      >
                        {cardText(notice).cta ?? t("sidebar.notices.defaultCta")}
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </button>
                      {isTop && visible.length > 1 && (
                        <div
                          className="sidebar-notice-dots"
                          role="group"
                          aria-label={t("sidebar.notices.dotsLabel")}
                        >
                          {visible.map((item, index) => (
                            <button
                              key={item.id}
                              type="button"
                              className={`sidebar-notice-dot${index === topIndex ? " is-current" : ""}`}
                              aria-label={t("sidebar.notices.showDot", {
                                index: index + 1,
                                total: visible.length,
                                label: cardText(item).label,
                              })}
                              aria-current={index === topIndex ? "true" : undefined}
                              onClick={() => showNotice(item.id)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {visible.length > 1 && (
            <p className="sidebar-notice-status" hidden={!expanded} aria-live="polite">
              {t("sidebar.notices.status", {
                index: topIndex + 1,
                total: visible.length,
                label: cardText(top).label,
              })}
            </p>
          )}
        </section>
      )}
      <UseCasesGallery open={galleryOpen} onClose={() => setGalleryOpen(false)} />
    </>
  );
}
