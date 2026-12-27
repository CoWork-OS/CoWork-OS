import {
  rankAttention,
  type AttentionItem,
  type AttentionKind,
  type AttentionSourceName,
} from "../../shared/attention";
import { meetingPrepPrompt, type CalendarProposal } from "../../shared/calendar-proposals";
import type { SuggestionType } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import type { HomeSessionSummary, HomeSessions } from "./home-sessions";
import { localizeAttentionState } from "./localized-status";

/**
 * The Calm home "Today" stack: what needs the user, already prepared as one card each
 * with one decision, then what was handled without them.
 *
 * Cards come from the shared attention queue (shared/attention.ts), merged with the waiting
 * sessions the renderer already knows so a new one shows before the queue reloads. Every
 * card action goes through an existing path: opening a session (where its own approval or
 * question UI takes over), opening an automation, starting a suggestion's prompt as a new
 * task (the prompt is shown on the card first), snoozing a suggestion, marking a
 * commitment done, or a calendar change the card names (the main process checks the
 * calendar again before making it). Nothing here runs anything on its own.
 */

export type HomeTodayKind = AttentionKind;

export type HomeTodayAction =
  | { type: "open-session"; taskId: string }
  /** Shows the approval's own review dialog here; opens the session when it can't. */
  | { type: "review-approval"; approvalId: string; taskId: string }
  /** Answers a single question with one of its options. */
  | { type: "answer-question"; requestId: string; questionId: string; optionLabel: string }
  | { type: "open-routine"; routineId: string }
  | {
      type: "start-suggestion";
      workspaceId: string;
      suggestionId: string;
      title: string;
      prompt: string;
    }
  | { type: "snooze-suggestion"; workspaceId: string; suggestionId: string }
  /** Never show this suggestion again. */
  | { type: "dismiss-suggestion"; workspaceId: string; suggestionId: string }
  /** Put the suggestion's prompt in the composer; sending it records whether it was edited. */
  | { type: "edit-suggestion"; workspaceId: string; suggestionId: string; prompt: string }
  /** Keep a follow-up suggestion as a commitment. */
  | { type: "add-commitment"; workspaceId: string; suggestionId: string }
  | { type: "complete-commitment"; commitmentId: string }
  | { type: "draft-prompt"; prompt: string }
  /** Hold the time or decline the event the calendar card names; `done` labels the row. */
  | { type: "accept-calendar"; proposalId: string; done: string }
  /** Stop showing a calendar card. */
  | { type: "dismiss-calendar"; proposalId: string }
  /** Start the meeting-prep prompt the card shows, then retire the card. */
  | { type: "prepare-meeting"; proposalId: string; title: string; prompt: string }
  /** Hold a free stretch on the calendar for a suggestion about making time. */
  | {
      type: "hold-for-suggestion";
      workspaceId: string;
      suggestionId: string;
      start: number;
      end: number;
    }
  | { type: "open-link"; url: string }
  /** Queue a drafted reply in the outbox; it goes out after the send delay unless undone. */
  | { type: "send-mail-draft"; draftId: string }
  /** Edit a drafted reply's text right on the card. */
  | { type: "edit-mail-draft"; draftId: string }
  | { type: "discard-mail-draft"; draftId: string }
  /** Take back a reply waiting in the outbox. */
  | { type: "undo-mail-send"; draftId: string }
  /** Turn reply drafts on or off. */
  | { type: "set-mail-drafts"; enabled: boolean }
  | { type: "dismiss-mail-offer" };

export interface HomeTodayButton {
  label: string;
  action: HomeTodayAction;
  /** More about the choice, shown as its tooltip. */
  hint?: string;
}

export type HomeTodayIcon =
  | "approval"
  | "question"
  | "resume"
  | "blocked"
  | "flow"
  | "commitment"
  | "calendar_hold"
  | "calendar_conflict"
  | "calendar_prep"
  | "mail_reply"
  | SuggestionType;

/** A short fact under the card's header: what started the work, where it runs, its risk. */
export interface HomeTodayChip {
  kind: "origin" | "place" | "risk";
  label: string;
}

export interface HomeTodayCard {
  /** Stable across refreshes: the attention item's id. */
  id: string;
  kind: HomeTodayKind;
  icon: HomeTodayIcon;
  /** Who is asking, or what the card is about, e.g. "Ops bot", "Commitment". */
  source: string;
  /** Where it stands, e.g. "Approval needed", "Due today". */
  state: string;
  title: string;
  /** One line on why it is here. */
  why: string;
  at: number;
  chips: HomeTodayChip[];
  /** The exact prompt a "Start" button will run, shown before it runs. */
  preview?: { label: string; text: string };
  primary: HomeTodayButton;
  secondary?: HomeTodayButton;
  /** A question's options, answered right on the card; the actions then only open the session. */
  choices?: HomeTodayButton[];
  /** Quieter actions after the main two (suggestions: Edit, Add as commitment, Dismiss). */
  more?: HomeTodayButton[];
  /** An offer, not a request: shown with the cards, but nothing counts it as needing you. */
  offer?: boolean;
  /** A drafted reply's id and text, which the card can edit. */
  mailDraft?: { draftId: string; bodyText: string };
  /**
   * Where the card came from, in the source's own words: who wrote, what they said, and a way
   * to open it when there is one. Shown only with the Today preview on.
   */
  from?: { who: string; text: string; open?: HomeTodayButton };
  /** A suggestion the user can rate, with the rating it has. */
  rating?: { workspaceId: string; suggestionId: string; value?: "up" | "down" };
  /** Morning prep of this suggestion: how it stands, and a way to open its session. */
  prep?: { state: "running" | "ready" | "failed"; text: string; open?: HomeTodayButton };
}

export interface HomeTodayHandledRow {
  id: string;
  title: string;
  /** Short outcome shown on the right, e.g. "Done", "Started". */
  outcome: string;
  at: number;
  /** Session to open when the row is clicked. */
  taskId?: string;
  /** A commitment memory closed on its own, which the row can reopen. */
  undo?: { workspaceId: string; changeId: string };
  /** A reply waiting in the outbox, which the row can take back until it goes out. */
  undoSend?: { cardId: string; draftId: string; until: number };
  /** Why it was handled, for the row's tooltip. */
  detail?: string;
}

export interface HomeToday {
  /** Everything waiting on the user, most pressing first. */
  needsYou: HomeTodayCard[];
  /** One lower-key suggestion, offered when there is room. */
  idea: HomeTodayCard | null;
  handled: HomeTodayHandledRow[];
}

export const EMPTY_HOME_TODAY: HomeToday = { needsYou: [], idea: null, handled: [] };

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_HANDLED_ROWS = 5;

const SUGGESTION_SOURCE: Record<SuggestionType, CatalogStringKey> = {
  follow_up: "today.suggestionSource.follow_up",
  recurring_pattern: "today.suggestionSource.recurring_pattern",
  goal_aligned: "today.suggestionSource.goal_aligned",
  insight: "today.suggestionSource.insight",
  reverse_prompt: "today.suggestionSource.reverse_prompt",
};

const SESSION_COPY: Record<
  string,
  { icon: HomeTodayIcon; whyKey: CatalogStringKey; primaryKey: CatalogStringKey }
> = {
  "Approval needed": {
    icon: "approval",
    whyKey: "today.sessionState.approval.why",
    primaryKey: "today.sessionState.approval.primary",
  },
  "Response needed": {
    icon: "question",
    // A question on record has its own card; this one only knows the session stopped for you.
    whyKey: "today.sessionState.response.why",
    primaryKey: "today.sessionState.response.primary",
  },
  "Resume available": {
    icon: "resume",
    whyKey: "today.sessionState.resume.why",
    primaryKey: "today.sessionState.resume.primary",
  },
  "Action needed": {
    icon: "blocked",
    whyKey: "today.sessionState.action.why",
    primaryKey: "today.sessionState.action.primary",
  },
  Paused: {
    icon: "resume",
    whyKey: "today.sessionState.paused.why",
    primaryKey: "today.sessionState.paused.primary",
  },
};

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/**
 * Plain text from a short markdown description: no emphasis marks, links or headings.
 * Underscores inside names (run_command) stay; emphasis underscores sit at word edges.
 */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`#>]+/g, "")
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function formatClock(timestamp: number, language?: SupportedLanguage): string {
  return new Date(timestamp).toLocaleTimeString(language === "es-ES" ? language : undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function weekday(timestamp: number, language: SupportedLanguage): string {
  return new Date(timestamp).toLocaleDateString(language === "es-ES" ? language : undefined, {
    weekday: "short",
  });
}

/** "Overdue", "Due today", "Due tomorrow", or "Due Thu". */
export function commitmentDueState(
  dueAt: number,
  now: number,
  language: SupportedLanguage = "en",
): string {
  if (dueAt < now) return translate(language, "today.commitment.overdue");
  const days = Math.round((startOfDay(dueAt) - startOfDay(now)) / DAY_MS);
  if (days <= 0) return translate(language, "today.commitment.dueToday");
  if (days === 1) return translate(language, "today.commitment.dueTomorrow");
  return translate(language, "today.commitment.dueWeekday", {
    weekday: weekday(dueAt, language),
  });
}

/** "today", "tomorrow" or "Thu". */
function dayWord(timestamp: number, now: number, language: SupportedLanguage): string {
  const days = Math.round((startOfDay(timestamp) - startOfDay(now)) / DAY_MS);
  if (days === 0) return translate(language, "today.calendar.wordToday");
  if (days === 1) return translate(language, "today.calendar.wordTomorrow");
  return weekday(timestamp, language);
}

/** "today", "tomorrow" or "on Thu". */
function dayPhrase(timestamp: number, now: number, language: SupportedLanguage): string {
  const days = Math.round((startOfDay(timestamp) - startOfDay(now)) / DAY_MS);
  if (days === 0) return translate(language, "today.calendar.dayToday");
  if (days === 1) return translate(language, "today.calendar.dayTomorrow");
  return translate(language, "today.calendar.dayOnWeekday", {
    weekday: weekday(timestamp, language),
  });
}

/** A button label for holding time, e.g. "Hold 2:00 PM tomorrow". */
function holdLabel(start: number, now: number, language: SupportedLanguage): string {
  return translate(language, "today.calendar.holdLabel", {
    time: formatClock(start, language),
    day: dayWord(start, now, language),
  });
}

function commitmentWhy(dueAt: number, now: number, language: SupportedLanguage): string {
  if (dueAt < now) {
    const days = Math.round((startOfDay(now) - startOfDay(dueAt)) / DAY_MS);
    const when =
      days <= 0
        ? translate(language, "today.commitment.whenAt", {
            time: formatClock(dueAt, language),
          })
        : days === 1
          ? translate(language, "today.commitment.whenYesterday")
          : translate(language, "today.commitment.whenDaysAgo", { count: days });
    return translate(language, "today.commitment.whyPast", { when });
  }
  const days = Math.round((startOfDay(dueAt) - startOfDay(now)) / DAY_MS);
  const day =
    days <= 0
      ? translate(language, "today.commitment.dayToday")
      : days === 1
        ? translate(language, "today.commitment.dayTomorrow")
        : translate(language, "today.commitment.dayOnWeekday", {
            weekday: weekday(dueAt, language),
          });
  return translate(language, "today.commitment.whyFuture", {
    time: formatClock(dueAt, language),
    day,
  });
}

/** Facts worth a chip: only the ones that differ from "you started it, here". */
function chipsFor(item: AttentionItem, language: SupportedLanguage): HomeTodayChip[] {
  const chips: HomeTodayChip[] = [];
  if (item.origin.kind !== "you" && item.origin.kind !== "memory") {
    chips.push({ kind: "origin", label: item.origin.label });
  }
  if (item.place.kind === "remote") chips.push({ kind: "place", label: item.place.label });
  if (item.risk === "high")
    chips.push({ kind: "risk", label: translate(language, "today.card.riskHigh") });
  return chips;
}

function askerName(item: AttentionItem, language: SupportedLanguage): string {
  return item.actor.kind === "you"
    ? translate(language, "today.card.sourceSessionYou")
    : item.actor.name;
}

function openSession(taskId: string, label: string): HomeTodayButton {
  return { label, action: { type: "open-session", taskId } };
}

function namesList(names: readonly string[], language: SupportedLanguage): string {
  if (names.length <= 3) {
    return language === "es-ES" ? new Intl.ListFormat(language).format(names) : names.join(", ");
  }
  return translate(language, "today.list.andMore", {
    names: names.slice(0, 3).join(", "),
    count: names.length - 3,
  });
}

function calendarCard(
  item: AttentionItem,
  proposal: CalendarProposal,
  base: Pick<HomeTodayCard, "id" | "kind" | "at" | "chips">,
  now: number,
  language: SupportedLanguage,
): HomeTodayCard {
  const common = {
    ...base,
    // "From your calendar" would only repeat the source.
    chips: base.chips.filter((chip) => chip.kind !== "origin"),
    source: translate(language, "today.calendar.source"),
    state: localizeAttentionState(language, item.state),
    title: item.title,
    ...(item.urgent ? {} : { offer: true }),
  };
  const dismiss = (label: string): HomeTodayButton => ({
    label,
    action: { type: "dismiss-calendar", proposalId: proposal.id },
  });
  const notNow = () => dismiss(translate(language, "today.calendar.notNow"));
  const keepBoth = () => dismiss(translate(language, "today.calendar.keepBoth"));
  switch (proposal.kind) {
    case "focus_hold":
      return {
        ...common,
        icon: "calendar_hold",
        why: translate(language, "today.calendar.focusHoldWhy", {
          dueTime: formatClock(proposal.dueAt, language),
          dueDay: dayPhrase(proposal.dueAt, now, language),
          freeDay: dayPhrase(proposal.start, now, language),
          startTime: formatClock(proposal.start, language),
          endTime: formatClock(proposal.end, language),
        }),
        primary: {
          label: holdLabel(proposal.start, now, language),
          hint: translate(language, "today.calendar.holdHint"),
          action: {
            type: "accept-calendar",
            proposalId: proposal.id,
            done: translate(language, "today.calendar.timeHeld"),
          },
        },
        secondary: notNow(),
      };
    case "conflict": {
      const { first, second } = proposal;
      const link = second.htmlLink || first.htmlLink;
      const openLink: HomeTodayButton | null = link
        ? {
            label: translate(language, "today.calendar.openInCalendar"),
            action: { type: "open-link", url: link },
          }
        : null;
      const why = translate(language, "today.calendar.conflictWhy", {
        firstTitle: first.title,
        firstStart: formatClock(first.start, language),
        firstEnd: formatClock(first.end, language),
        secondTitle: second.title,
        secondStart: formatClock(second.start, language),
        secondEnd: formatClock(second.end, language),
        day: dayPhrase(first.start, now, language),
      });
      if (proposal.canDeclineSecond) {
        return {
          ...common,
          icon: "calendar_conflict",
          why,
          primary: {
            label: translate(language, "today.calendar.declineEvent", {
              title: clip(second.title, 40),
            }),
            hint: translate(language, "today.calendar.declineHint"),
            action: {
              type: "accept-calendar",
              proposalId: proposal.id,
              done: translate(language, "today.calendar.declined"),
            },
          },
          secondary: keepBoth(),
          ...(openLink ? { more: [openLink] } : {}),
        };
      }
      // The user organizes the later event, or isn't on its guest list: CoWork won't change it.
      return {
        ...common,
        icon: "calendar_conflict",
        why,
        primary: openLink ?? dismiss(translate(language, "today.calendar.gotIt")),
        ...(openLink ? { secondary: keepBoth() } : {}),
      };
    }
    case "meeting_prep": {
      const prompt = meetingPrepPrompt(
        proposal,
        (at) => `${formatClock(at, language)} ${dayPhrase(at, now, language)}`,
      );
      const day = dayPhrase(proposal.event.start, now, language);
      const time = formatClock(proposal.event.start, language);
      const why =
        proposal.attendees.length > 0
          ? translate(language, "today.calendar.startsWithPeople", {
              day,
              time,
              people: namesList(proposal.attendees, language),
            })
          : translate(language, "today.calendar.starts", { day, time });
      return {
        ...common,
        icon: "calendar_prep",
        why,
        // The whole prompt, exactly as it will run.
        preview: { label: translate(language, "today.calendar.willRun"), text: prompt },
        primary: {
          label: translate(language, "today.calendar.prepare"),
          action: {
            type: "prepare-meeting",
            proposalId: proposal.id,
            title: clip(
              translate(language, "today.calendar.prepTitle", {
                title: proposal.event.title,
              }),
              140,
            ),
            prompt,
          },
        },
        secondary: notNow(),
      };
    }
  }
}

/** The card for one attention item, or null when the item has nothing to decide here. */
export function cardForAttention(
  item: AttentionItem,
  now: number,
  language: SupportedLanguage = "en",
): HomeTodayCard | null {
  const base = {
    id: item.id,
    kind: item.kind,
    at: item.createdAt,
    chips: chipsFor(item, language),
  };
  switch (item.kind) {
    case "approval":
      if (!item.taskId || item.ref.type !== "approval") return null;
      return {
        ...base,
        icon: "approval",
        source: askerName(item, language),
        state: localizeAttentionState(language, item.state),
        title: item.title,
        why: item.detail || "",
        primary: {
          label: translate(language, "today.card.review"),
          action: { type: "review-approval", approvalId: item.ref.approvalId, taskId: item.taskId },
        },
        secondary: openSession(item.taskId, translate(language, "today.card.openSession")),
      };
    case "question": {
      if (!item.taskId || item.ref.type !== "input_request") return null;
      const { requestId } = item.ref;
      const choices = item.choices;
      return {
        ...base,
        icon: "question",
        source: askerName(item, language),
        state: localizeAttentionState(language, item.state),
        title: item.title,
        why: item.detail || "",
        // A question with plain options is answered right here; the rest open the session.
        ...(choices
          ? {
              choices: choices.options.map((option) => ({
                label: option.label,
                ...(option.description ? { hint: option.description } : {}),
                action: {
                  type: "answer-question" as const,
                  requestId,
                  questionId: choices.questionId,
                  optionLabel: option.label,
                },
              })),
              primary: openSession(item.taskId, translate(language, "today.card.openSession")),
            }
          : {
              primary: openSession(item.taskId, translate(language, "today.card.answer")),
            }),
      };
    }
    case "session": {
      if (!item.taskId) return null;
      const copy = Object.hasOwn(SESSION_COPY, item.state)
        ? SESSION_COPY[item.state]
        : SESSION_COPY["Action needed"];
      return {
        ...base,
        icon: copy.icon,
        source: askerName(item, language),
        state: localizeAttentionState(language, item.state),
        title: item.title,
        why: item.detail || translate(language, copy.whyKey),
        primary: openSession(item.taskId, translate(language, copy.primaryKey)),
      };
    }
    case "flow_approval":
      if (item.ref.type !== "workflow_step") return null;
      return {
        ...base,
        icon: "flow",
        source: item.actor.name,
        state: localizeAttentionState(language, item.state),
        title: item.title,
        why: item.detail || "",
        primary: {
          label: translate(language, "today.card.review"),
          action: { type: "open-routine", routineId: item.ref.routineId },
        },
      };
    case "commitment": {
      if (item.ref.type !== "commitment" || typeof item.dueAt !== "number") return null;
      return {
        ...base,
        at: item.dueAt,
        icon: "commitment",
        source: translate(language, "today.card.sourceCommitment"),
        state: commitmentDueState(item.dueAt, now, language),
        title: item.title,
        why: commitmentWhy(item.dueAt, now, language),
        primary: {
          label: translate(language, "today.card.markDone"),
          action: { type: "complete-commitment", commitmentId: item.ref.commitmentId },
        },
        secondary: {
          label: translate(language, "today.card.workOnIt"),
          // The prompt sent to the agent stays in its original form.
          action: { type: "draft-prompt", prompt: `Help me finish this commitment: ${item.title}` },
        },
      };
    }
    case "suggestion": {
      if (item.ref.type !== "suggestion" || !item.prompt) return null;
      const { suggestionId, workspaceId } = item.ref;
      const type = item.suggestionType;
      const start: HomeTodayButton = {
        label: translate(language, "today.card.start"),
        action: {
          type: "start-suggestion",
          workspaceId,
          suggestionId,
          title: clip(plain(item.title), 140),
          prompt: item.prompt,
        },
      };
      const notNow: HomeTodayButton = {
        label: translate(language, "today.card.notNow"),
        action: { type: "snooze-suggestion", workspaceId, suggestionId },
      };
      const prep = item.prepared ? prepFor(item.prepared, language) : undefined;
      // A finished prep leads with its result; Start still runs the prompt shown.
      const ready = prep?.state === "ready";
      return {
        ...base,
        icon: type ?? "insight",
        source: type
          ? translate(language, SUGGESTION_SOURCE[type])
          : translate(language, "today.suggestionSource.fallback"),
        state: localizeAttentionState(language, item.state),
        title: clip(plain(item.title), 140),
        why: clip(plain(item.detail || ""), 180),
        ...(item.basedOn?.title
          ? {
              from: {
                who: translate(language, "today.card.fromSession"),
                text: clip(item.basedOn.title, 120),
                open: openSession(item.basedOn.taskId, translate(language, "today.card.open")),
              },
            }
          : {}),
        rating: {
          workspaceId,
          suggestionId,
          ...(item.rating ? { value: item.rating } : {}),
        },
        ...(prep ? { prep } : {}),
        preview: {
          label: ready
            ? translate(language, "today.card.startWillRun")
            : translate(language, "today.card.willRun"),
          text: item.prompt,
        },
        primary: ready && prep.open ? prep.open : start,
        secondary: ready ? start : notNow,
        more: [
          ...(ready ? [notNow] : []),
          // A suggestion about making time can hold a free stretch on the calendar.
          ...(item.calendarHold
            ? [
                {
                  label: holdLabel(item.calendarHold.start, now, language),
                  hint: translate(language, "today.calendar.holdHint"),
                  action: {
                    type: "hold-for-suggestion" as const,
                    workspaceId,
                    suggestionId,
                    start: item.calendarHold.start,
                    end: item.calendarHold.end,
                  },
                },
              ]
            : []),
          {
            label: translate(language, "today.card.edit"),
            action: { type: "edit-suggestion", workspaceId, suggestionId, prompt: item.prompt },
          },
          // A follow-up is something the user means to do: it can be kept as a commitment.
          ...(type === "follow_up"
            ? [
                {
                  label: translate(language, "today.card.addAsCommitment"),
                  action: { type: "add-commitment" as const, workspaceId, suggestionId },
                },
              ]
            : []),
          {
            label: translate(language, "today.card.dismiss"),
            action: { type: "dismiss-suggestion", workspaceId, suggestionId },
          },
        ],
      };
    }
    case "memory_change":
      // Handled work, not a decision: Today lists it with the handled rows.
      return null;
    case "calendar":
      if (item.ref.type !== "calendar_proposal" || !item.calendar) return null;
      return calendarCard(item, item.calendar, base, now, language);
    case "mail_reply":
      return mailReplyCard(item, base, language);
  }
}

function mailReplyCard(
  item: AttentionItem,
  base: Pick<HomeTodayCard, "id" | "kind" | "at" | "chips">,
  language: SupportedLanguage,
): HomeTodayCard | null {
  const common = {
    ...base,
    // "From your inbox" would only repeat the source.
    chips: base.chips.filter((chip) => chip.kind !== "origin"),
    icon: "mail_reply" as const,
    source: translate(language, "today.card.sourceMail"),
    state: localizeAttentionState(language, item.state),
    title: item.title,
    why: item.detail || "",
  };
  if (item.ref.type === "mail_offer") {
    return {
      ...common,
      offer: true,
      primary: {
        label: translate(language, "today.card.turnOn"),
        action: { type: "set-mail-drafts", enabled: true },
      },
      secondary: {
        label: translate(language, "today.card.notNow"),
        action: { type: "dismiss-mail-offer" },
      },
    };
  }
  if (item.ref.type !== "mail_draft" || !item.mailDraft) return null;
  const { draftId, bodyText, to, failed, copies, attachments, sendingUntil } = item.mailDraft;
  const extras = [
    copies > 0 ? translate(language, "today.mail.moreInCopy", { count: copies }) : "",
    attachments > 0
      ? attachments === 1
        ? translate(language, "today.mail.attachments.one", { count: attachments })
        : translate(language, "today.mail.attachments.many", { count: attachments })
      : "",
  ].filter(Boolean);
  // The whole reply and every recipient's address, exactly as it will be sent.
  const preview = {
    label: [
      to.length > 0 ? translate(language, "today.mail.to", { names: namesList(to, language) }) : "",
      ...extras,
    ]
      .filter(Boolean)
      .join(" · "),
    text: bodyText,
  };
  if (item.mailDraft.retrying) {
    return {
      ...common,
      offer: true,
      preview,
      primary: {
        label: translate(language, "today.mail.cancelSend"),
        hint: translate(language, "today.mail.cancelSendHint"),
        action: { type: "undo-mail-send", draftId },
      },
    };
  }
  if (sendingUntil) {
    return {
      ...common,
      why: translate(language, "today.mail.sendingAt", {
        time: formatClock(sendingUntil, language),
      }),
      // Waiting to go out is not a decision; it only stays undoable until then.
      offer: true,
      preview,
      primary: {
        label: translate(language, "today.mail.undoSend"),
        action: { type: "undo-mail-send", draftId },
      },
    };
  }
  const snippet = item.mailDraft.snippet?.trim();
  return {
    ...common,
    ...(snippet
      ? { from: { who: clip(item.mailDraft.sender, 80), text: clip(snippet, 240) } }
      : {}),
    preview,
    mailDraft: { draftId, bodyText },
    primary: {
      label: translate(language, failed ? "today.mail.sendAgain" : "today.mail.send"),
      hint: translate(language, "today.mail.sendHint"),
      action: { type: "send-mail-draft", draftId },
    },
    secondary: {
      label: translate(language, "today.card.edit"),
      action: { type: "edit-mail-draft", draftId },
    },
    more: [
      {
        label: translate(language, "today.mail.discardDraft"),
        action: { type: "discard-mail-draft", draftId },
      },
      {
        label: translate(language, "today.mail.stopDrafting"),
        hint: translate(language, "today.mail.stopDraftingHint"),
        action: { type: "set-mail-drafts", enabled: false },
      },
    ],
  };
}

/** The line a prepared suggestion's card shows, and the button that opens its session. */
function prepFor(
  prepared: NonNullable<AttentionItem["prepared"]>,
  language: SupportedLanguage,
): NonNullable<HomeTodayCard["prep"]> {
  const at = formatClock(prepared.at, language);
  switch (prepared.state) {
    case "ready":
      return {
        state: "ready",
        text: translate(language, "today.prep.researchedAt", { time: at }),
        open: openSession(prepared.taskId, translate(language, "today.prep.openResult")),
      };
    case "running":
      return {
        state: "running",
        text: translate(language, "today.prep.runningSince", { time: at }),
        open: openSession(prepared.taskId, translate(language, "today.prep.watch")),
      };
    case "failed":
      return {
        state: "failed",
        text: translate(language, "today.prep.failedAt", { time: at }),
        open: openSession(prepared.taskId, translate(language, "today.prep.seeWhy")),
      };
  }
}

/** A waiting session the renderer knows about, as an attention item. */
function sessionAttention(session: HomeSessionSummary): AttentionItem {
  return {
    id: `session:${session.id}`,
    kind: "session",
    state: session.attention || "Action needed",
    title: session.title,
    createdAt: session.updatedAt,
    urgent: true,
    actor: { kind: "you", name: "You" },
    origin: { kind: "you", label: "You started it" },
    place: { kind: "local", label: "This device" },
    taskId: session.id,
    ref: { type: "task", taskId: session.id },
  };
}

/**
 * Builds the Today stack. `attention` is the shared queue's items, most pressing first.
 * Waiting sessions from `sessions` are added for tasks the queue does not cover yet.
 * `resolved` holds card ids the user already acted on in this view, so a card doesn't come
 * back before the next load confirms it is gone, and `actedRows` are the rows those actions
 * left behind.
 */
export function buildHomeToday(input: {
  attention: readonly AttentionItem[];
  sessions: HomeSessions;
  now: number;
  language?: SupportedLanguage;
  resolved?: ReadonlySet<string>;
  actedRows?: readonly HomeTodayHandledRow[];
}): HomeToday {
  const { now } = input;
  const language = input.language ?? "en";
  const resolved = input.resolved ?? new Set<string>();
  const coveredTasks = new Set(input.attention.map((item) => item.taskId).filter(Boolean));
  const items = rankAttention([
    ...input.attention,
    ...input.sessions.needsYou
      .filter((session) => !coveredTasks.has(session.id))
      .map(sessionAttention),
  ]);

  // A reply this view just sent already has a row with Undo; no second card for it.
  const sentHere = new Set(
    (input.actedRows ?? []).flatMap((row) => (row.undoSend ? [row.undoSend.draftId] : [])),
  );
  const needsYou: HomeTodayCard[] = [];
  let idea: HomeTodayCard | null = null;
  for (const item of items) {
    const card = cardForAttention(item, now, language);
    if (!card || resolved.has(card.id)) continue;
    if (item.mailDraft?.sendingUntil && sentHere.has(item.mailDraft.draftId)) continue;
    if (item.kind === "suggestion" && !item.urgent) {
      idea ??= card;
      continue;
    }
    needsYou.push(card);
  }

  // Commitments memory closed because they looked done: handled, but still undoable.
  const memoryRows: HomeTodayHandledRow[] = input.attention.flatMap((item) =>
    item.ref.type === "memory_change" && !resolved.has(item.id)
      ? [
          {
            id: item.id,
            title: item.title,
            outcome: translate(language, "today.handled.outcomeClosed"),
            at: item.createdAt,
            undo: { workspaceId: item.ref.workspaceId, changeId: item.ref.changeId },
            detail: item.detail,
          },
        ]
      : [],
  );
  // A reply whose send failed is back as a card, so its "Sent" row would contradict it.
  const failedDrafts = new Set(
    input.attention.flatMap((item) => (item.mailDraft?.failed ? [item.mailDraft.draftId] : [])),
  );
  const handled: HomeTodayHandledRow[] = [
    ...(input.actedRows ?? []).filter(
      (row) => !row.undoSend || !failedDrafts.has(row.undoSend.draftId),
    ),
    ...[
      ...memoryRows,
      // The queue is the authority on what still waits: a session it lists is never
      // "handled", even when the renderer's copy of the task has not caught up yet.
      ...input.sessions.handled
        .filter((session) => !coveredTasks.has(session.id))
        .map((session) => ({
          id: `handled:${session.id}`,
          title: session.title,
          outcome: translate(language, "today.handled.outcomeDone"),
          at: session.updatedAt,
          taskId: session.id,
        })),
    ].sort((a, b) => b.at - a.at),
  ].slice(0, MAX_HANDLED_ROWS);

  if (needsYou.length === 0 && !idea && handled.length === 0) return EMPTY_HOME_TODAY;
  return { needsYou, idea, handled };
}

/** Greet the user for the current time of day, including their name when known. */
export function homeGreeting(now: Date, name?: string, language: SupportedLanguage = "en"): string {
  const hour = now.getHours();
  const part: CatalogStringKey =
    hour >= 5 && hour < 12
      ? "today.greeting.morning"
      : hour >= 12 && hour < 17
        ? "today.greeting.afternoon"
        : "today.greeting.evening";
  const trimmed = name?.trim();
  const greeting = translate(language, part);
  return trimmed ? `${greeting}, ${trimmed}` : greeting;
}

/** "Monday, October 12". */
export function formatHomeDate(now: Date, language: SupportedLanguage = "en"): string {
  return now.toLocaleDateString(language === "es-ES" ? language : undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

/**
 * The line under the greeting: how much needs the user, and whether the rest is handled.
 * Offers (a suggested hold, meeting prep) are shown but not counted.
 */
export function homeStatusLine(
  today: HomeToday,
  language: SupportedLanguage = "en",
): string | null {
  const count = today.needsYou.filter((card) => !card.offer).length;
  const handled = today.handled.length > 0;
  if (count === 0) {
    if (handled) return translate(language, "today.status.nothingHandled");
    return today.idea || today.needsYou.length > 0
      ? translate(language, "today.status.nothingNow")
      : null;
  }
  const needs =
    count === 1
      ? translate(language, "today.status.one")
      : translate(language, "today.status.many", { count });
  return handled ? translate(language, "today.status.withHandled", { needs }) : needs;
}

function listWords(words: readonly string[], language: SupportedLanguage): string {
  if (language === "es-ES") {
    return new Intl.ListFormat(language).format(words);
  }
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

const SOURCE_KEYS: Partial<Record<AttentionSourceName, CatalogStringKey>> = {
  approvals: "today.sources.approvals",
  questions: "today.sources.questions",
  sessions: "today.sources.sessions",
  flows: "today.sources.flows",
  commitments: "today.sources.commitments",
  suggestions: "today.sources.suggestions",
  calendar: "today.sources.calendar",
  mail: "today.sources.mail",
};

function sourceName(language: SupportedLanguage, source: AttentionSourceName): string | null {
  const key = SOURCE_KEYS[source];
  return key ? translate(language, key) : null;
}

/** Sources with the same label (e.g. approvals and sessions) are named only once. */
function sourceWords(
  sources: readonly AttentionSourceName[],
  language: SupportedLanguage,
): string[] {
  return [
    ...new Set(
      sources
        .map((name) => sourceName(language, name))
        .filter((name): name is string => name !== null),
    ),
  ];
}

/**
 * What Today read and when, e.g. "Checked your sessions, commitments and calendar at 9:41 AM."
 * Sources that couldn't be read are named too, so a short list never passes for a clear day.
 * Null before the first load.
 */
export function homeCheckedLine(
  input: {
    checkedSources: readonly AttentionSourceName[];
    failedSources: readonly AttentionSourceName[];
    checkedAt: number | null;
  },
  language: SupportedLanguage = "en",
): string | null {
  if (input.checkedAt === null) return null;
  const checked = sourceWords(input.checkedSources, language);
  const failed = sourceWords(input.failedSources, language).filter(
    (word) => !checked.includes(word),
  );
  const parts: string[] = [];
  if (checked.length > 0) {
    const time = formatClock(input.checkedAt, language === "es-ES" ? language : undefined);
    parts.push(
      translate(language, "today.checked", {
        sources: listWords(checked, language),
        time,
      }),
    );
  }
  if (failed.length > 0) {
    parts.push(translate(language, "today.failed", { sources: listWords(failed, language) }));
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
