import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { LoaderCircle, MessageSquare, Plus, Settings2 } from "lucide-react";
import type { AgentTemplate, BotWorkView } from "../../shared/types";
import { resolveBotMascot, type BotMascotId } from "../../shared/bot-mascots";
import { BotMascot } from "./bot-mascot/BotMascot";
import type { MascotExpression } from "./bot-mascot/mascot-eyes";
import { CreateBotDialog, type BotRole, type CreateBotPrefill } from "./BotsPane";
import { BotWorkDialog } from "./BotWorkDialog";
import {
  BOT_PROFILE_DELETED_EVENT,
  BOT_PROFILE_UPDATED_EVENT,
  BotProfileDialog,
} from "./BotProfileDialog";
import { isUserCreatedBotRole } from "./Sidebar";
import { hasHostMethods } from "../host/browser-capabilities";
import {
  BOT_PROFILE_DESCRIPTION_MAX_LENGTH,
  BOT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
} from "../utils/bot-profile";
import { formatNextRun } from "../utils/next-run";
import { useAttentionSnapshot } from "../hooks/useAttentionSnapshot";
import { botAttentionItems, botsAttentionCount, withQueueNeedsYou } from "../utils/bot-attention";
import { scrollBehavior } from "../utils/motion";
import "./bots-home.css";

export interface BotsHomeProps {
  workspaceId?: string;
  /** Templates offered as starting points; picking one opens New bot prefilled. */
  templates: AgentTemplate[];
  onOpenBot: (bot: BotRole) => void | Promise<void>;
  onSelectTask: (taskId: string | null) => void;
  onOpenBotMemory?: (workspaceId: string, botName: string, botId?: string) => void;
}

interface BotSummary {
  counts: Record<BotWorkView, number> | null;
  /** Earliest run that will actually start (paused schedules excluded). */
  nextRunAt?: number;
  futurePaused: boolean;
  responsibilities: number | null;
}

type StatFilter = "needs_you" | "working" | "scheduled" | "paused";

const TEMPLATE_MASCOTS: Readonly<Record<string, BotMascotId>> = {
  "team-chat-qna": "assist",
  "morning-planner": "plan",
  "bug-triage": "code",
  "chief-of-staff": "organize",
  "customer-reply-drafter": "write",
  "research-analyst": "research",
  "inbox-follow-up-assistant": "focus",
};

const CATEGORY_MASCOTS: Readonly<Record<AgentTemplate["category"], BotMascotId>> = {
  operations: "organize",
  support: "assist",
  planning: "plan",
  research: "research",
  engineering: "code",
  finance: "analyze",
};

/** The character a template's bot starts as. */
export function templateMascot(template: Pick<AgentTemplate, "id" | "category">): BotMascotId {
  return TEMPLATE_MASCOTS[template.id] ?? CATEGORY_MASCOTS[template.category] ?? "assist";
}

const VISIBLE_TEMPLATES = 6;
const REFRESH_DEBOUNCE_MS = 1500;
/** A steady stream of task events still refreshes the counts this often. */
const REFRESH_MAX_WAIT_MS = 5000;

/** One status per bot, in the order a person would act on it. */
export function botHomeStatus(
  summary: BotSummary | undefined,
  language: SupportedLanguage = "en",
): {
  label: string;
  tone: "attention" | "active" | "paused" | "quiet";
  expression: MascotExpression;
} | null {
  if (!summary) return null;
  const needsYou = summary.counts?.needs_you ?? 0;
  if (needsYou > 0) {
    return {
      label: translate(language, "bots.home.status.needsYou", { count: needsYou }),
      tone: "attention",
      expression: "attention",
    };
  }
  if ((summary.counts?.working ?? 0) > 0) {
    return {
      label: translate(language, "bots.home.status.working"),
      tone: "active",
      expression: "working",
    };
  }
  if (summary.futurePaused) {
    return {
      label: translate(language, "bots.home.status.paused"),
      tone: "paused",
      expression: "sleeping",
    };
  }
  return {
    label: translate(language, "bots.home.status.ready"),
    tone: "quiet",
    expression: "idle",
  };
}

function matchesFilter(summary: BotSummary | undefined, filter: StatFilter): boolean {
  if (!summary) return false;
  if (filter === "paused") return summary.futurePaused;
  return (summary.counts?.[filter] ?? 0) > 0;
}

async function loadBotSummary(workspaceId: string, botId: string): Promise<BotSummary> {
  const api = window.electronAPI;
  const scope = { workspaceId, agentRoleId: botId };
  const [page, future, responsibilities] = await Promise.all([
    hasHostMethods("listBotWork")
      ? // The page is ordered by last update, not next run, so read the largest page to find
        // the soonest run among them.
        api.listBotWork({ ...scope, view: "scheduled", limit: 100 }).catch(() => null)
      : null,
    hasHostMethods("getBotFutureControl") && typeof api.getBotFutureControl === "function"
      ? api.getBotFutureControl({ scope }).catch(() => null)
      : null,
    hasHostMethods("listBotResponsibilities") && typeof api.listBotResponsibilities === "function"
      ? api.listBotResponsibilities(scope).catch(() => null)
      : null,
  ]);
  const runs = (page?.items ?? [])
    .filter((item) => !item.schedulePaused && item.nextWakeAt)
    .map((item) => item.nextWakeAt as number);
  return {
    counts: page?.counts ?? null,
    nextRunAt: runs.length > 0 ? Math.min(...runs) : undefined,
    futurePaused: future?.futurePaused === true,
    responsibilities: responsibilities ? responsibilities.length : null,
  };
}

export function BotsHome({
  workspaceId,
  templates,
  onOpenBot,
  onSelectTask,
  onOpenBotMemory,
}: BotsHomeProps) {
  const { t, language } = useTranslation();
  const [bots, setBots] = useState<BotRole[] | null>(null);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [loadedSummaries, setSummaries] = useState<Record<string, BotSummary>>({});
  const attention = useAttentionSnapshot(true);
  const [filter, setFilter] = useState<StatFilter | null>(null);
  const [createPrefill, setCreatePrefill] = useState<CreateBotPrefill | null>(null);
  const [workBot, setWorkBot] = useState<BotRole | null>(null);
  const [editingBot, setEditingBot] = useState<BotRole | null>(null);
  const [showAllTemplates, setShowAllTemplates] = useState(false);
  const [summaryToken, setSummaryToken] = useState(0);
  const templatesRef = useRef<HTMLElement>(null);

  const loadBots = useCallback(async () => {
    if (typeof window.electronAPI?.getAgentRoles !== "function") {
      setBots([]);
      return;
    }
    try {
      const roles = (await window.electronAPI.getAgentRoles(false)) as BotRole[];
      setBots((roles ?? []).filter(isUserCreatedBotRole));
      setRolesError(null);
    } catch (cause) {
      setRolesError(
        cause instanceof Error ? cause.message : translate(language, "bots.home.error.load"),
      );
      setBots((current) => current ?? []);
    }
  }, [language]);

  useEffect(() => {
    void loadBots();
    window.addEventListener(BOT_PROFILE_UPDATED_EVENT, loadBots);
    window.addEventListener(BOT_PROFILE_DELETED_EVENT, loadBots);
    return () => {
      window.removeEventListener(BOT_PROFILE_UPDATED_EVENT, loadBots);
      window.removeEventListener(BOT_PROFILE_DELETED_EVENT, loadBots);
    };
  }, [loadBots]);

  // Task activity changes what bots need and do; refresh the counts, debounced.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let firstPendingAt: number | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      const now = Date.now();
      firstPendingAt ??= now;
      // Without a ceiling, a running task's events would keep pushing the refresh back and
      // its bot would never show as working.
      const wait = Math.max(
        0,
        Math.min(REFRESH_DEBOUNCE_MS, firstPendingAt + REFRESH_MAX_WAIT_MS - now),
      );
      timer = setTimeout(() => {
        timer = null;
        firstPendingAt = null;
        setSummaryToken((value) => value + 1);
      }, wait);
    };
    const unsubscribe = window.electronAPI?.onTaskEvent?.(schedule);
    window.addEventListener("focus", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe?.();
      window.removeEventListener("focus", schedule);
    };
  }, []);

  // Counts belong to one workspace; drop them as soon as it changes.
  useEffect(() => {
    setSummaries({});
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId || !bots || bots.length === 0) return;
    let cancelled = false;
    void Promise.all(
      bots.map(async (bot) => [bot.id, await loadBotSummary(workspaceId, bot.id)] as const),
    ).then((entries) => {
      if (!cancelled) setSummaries(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [bots, workspaceId, summaryToken]);

  // "Needs you" comes from the shared queue, so it matches Today, Team and the bell. The
  // rest comes from each bot's work store.
  const summaries = useMemo(() => {
    if (!attention.fromQueue) return loadedSummaries;
    return Object.fromEntries(
      Object.entries(loadedSummaries).map(([botId, summary]) => [
        botId,
        {
          ...summary,
          counts: withQueueNeedsYou(
            summary.counts,
            botAttentionItems(attention.items, { workspaceId: workspaceId ?? "", botId }).length,
          ),
        },
      ]),
    );
  }, [attention, loadedSummaries, workspaceId]);

  const totals = useMemo(() => {
    const values = Object.values(summaries);
    const sum = (view: BotWorkView) =>
      values.reduce((total, summary) => total + (summary.counts?.[view] ?? 0), 0);
    return {
      // A decision in work one bot delegated to another counts once.
      needs_you: attention.fromQueue
        ? botsAttentionCount(
            attention.items,
            workspaceId ?? "",
            (bots ?? []).map((bot) => bot.id),
          )
        : sum("needs_you"),
      working: sum("working"),
      scheduled: sum("scheduled"),
      paused: values.filter((summary) => summary.futurePaused).length,
    };
  }, [attention, bots, summaries, workspaceId]);
  const summariesLoaded = Boolean(bots && bots.every((bot) => summaries[bot.id]));

  const visibleBots = useMemo(() => {
    const list = bots ?? [];
    const filtered = filter ? list.filter((bot) => matchesFilter(summaries[bot.id], filter)) : list;
    // Bots that need a person first, then running ones, then by name.
    const rank = (bot: BotRole) => {
      const summary = summaries[bot.id];
      if ((summary?.counts?.needs_you ?? 0) > 0) return 0;
      if ((summary?.counts?.working ?? 0) > 0) return 1;
      return 2;
    };
    return [...filtered].sort(
      (a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName),
    );
  }, [bots, filter, summaries]);

  const stats: Array<{ id: StatFilter; label: string; value: number }> = [
    { id: "needs_you", label: t("bots.home.stat.needsYou"), value: totals.needs_you },
    { id: "working", label: t("bots.home.stat.working"), value: totals.working },
    { id: "scheduled", label: t("bots.home.stat.scheduled"), value: totals.scheduled },
    { id: "paused", label: t("bots.home.stat.paused"), value: totals.paused },
  ];

  const orderedTemplates = useMemo(
    () => [...templates].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured))),
    [templates],
  );
  const shownTemplates = showAllTemplates
    ? orderedTemplates
    : orderedTemplates.slice(0, VISIBLE_TEMPLATES);

  const startFromTemplate = (template: AgentTemplate) =>
    setCreatePrefill({
      displayName: template.name,
      description: template.description.slice(0, BOT_PROFILE_DESCRIPTION_MAX_LENGTH),
      systemPrompt: template.systemPrompt.slice(0, BOT_PROFILE_INSTRUCTIONS_MAX_LENGTH),
      mascot: templateMascot(template),
    });

  const renderRow = (bot: BotRole) => {
    const summary = summaries[bot.id];
    const status = botHomeStatus(summary, language);
    const meta: string[] = [];
    if (summary?.nextRunAt && !summary.futurePaused) {
      meta.push(
        t("bots.home.meta.nextRun", {
          when: formatNextRun(summary.nextRunAt, Date.now(), language),
        }),
      );
    }
    if (summary?.responsibilities)
      meta.push(
        summary.responsibilities === 1
          ? t("bots.home.responsibilities.one")
          : t("bots.home.responsibilities.many", { count: summary.responsibilities }),
      );
    return (
      <div key={bot.id} className="bots-home-row" role="listitem">
        <BotMascot
          mascot={resolveBotMascot(bot.icon)}
          size={44}
          expression={status?.expression ?? "idle"}
        />
        <div className="bots-home-row-copy">
          <div className="bots-home-row-title">
            <strong>{bot.displayName}</strong>
            {status ? (
              <span className={`bots-home-chip bots-home-chip-${status.tone}`}>{status.label}</span>
            ) : !workspaceId ? null : (
              <LoaderCircle
                className="spinning bots-home-row-loading"
                size={13}
                aria-label={t("bots.common.loadingAria")}
              />
            )}
          </div>
          {bot.description ? <p className="bots-home-row-description">{bot.description}</p> : null}
          {meta.length > 0 ? <span className="bots-home-row-meta">{meta.join(" · ")}</span> : null}
        </div>
        <div className="bots-home-row-actions">
          <button
            type="button"
            className="bots-home-row-button"
            onClick={() => void onOpenBot(bot)}
          >
            <MessageSquare size={14} aria-hidden="true" />
            {t("bots.home.action.chat")}
          </button>
          {workspaceId ? (
            <button type="button" className="bots-home-row-button" onClick={() => setWorkBot(bot)}>
              {t("bots.home.action.work")}
            </button>
          ) : null}
          <button
            type="button"
            className="bots-home-row-icon"
            onClick={() => setEditingBot(bot)}
            aria-label={t("bots.common.editNamed", { name: bot.displayName })}
            title={t("bots.common.editBot")}
          >
            <Settings2 size={15} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="bots-home" aria-labelledby="bots-home-title" lang={language}>
      <header className="bots-home-header">
        <div>
          <h1 id="bots-home-title">{t("bots.home.title")}</h1>
          <p>{t("bots.home.subtitle")}</p>
        </div>
        <div className="bots-home-actions">
          {templates.length > 0 ? (
            <button
              type="button"
              className="agents-secondary-btn"
              onClick={() => templatesRef.current?.scrollIntoView({ behavior: scrollBehavior() })}
            >
              {t("bots.home.templates")}
            </button>
          ) : null}
          <button type="button" className="agents-primary-btn" onClick={() => setCreatePrefill({})}>
            <Plus size={16} aria-hidden="true" />
            {t("bots.common.newBot")}
          </button>
        </div>
      </header>

      {bots && bots.length > 0 ? (
        <div className="bots-home-stats" role="group" aria-label={t("bots.home.acrossAria")}>
          {stats.map((stat) => (
            <button
              key={stat.id}
              type="button"
              className={`bots-home-stat${filter === stat.id ? " active" : ""}${stat.id === "needs_you" && stat.value > 0 ? " attention" : ""}`}
              aria-pressed={filter === stat.id}
              onClick={() => setFilter((current) => (current === stat.id ? null : stat.id))}
            >
              <span>{stat.label}</span>
              <strong>{summariesLoaded ? stat.value : "–"}</strong>
            </button>
          ))}
        </div>
      ) : null}

      <section className="bots-home-section" aria-labelledby="bots-home-list-title">
        <div className="bots-home-section-head">
          <h2 id="bots-home-list-title">
            {filter ? stats.find((stat) => stat.id === filter)?.label : t("bots.home.yourBots")}
          </h2>
          {filter ? (
            <button type="button" className="bots-home-link" onClick={() => setFilter(null)}>
              {t("bots.home.showAllBots")}
            </button>
          ) : null}
        </div>
        {rolesError ? (
          <div className="bots-home-empty" role="alert">
            <span>{rolesError}</span>
            <button type="button" className="bots-home-link" onClick={() => void loadBots()}>
              {t("bots.common.tryAgain")}
            </button>
          </div>
        ) : bots === null ? (
          <div className="bots-home-empty" aria-busy="true">
            <LoaderCircle className="spinning" size={18} />
            <span>{t("bots.home.loading")}</span>
          </div>
        ) : bots.length === 0 ? (
          <div className="bots-home-empty bots-home-first">
            <BotMascot mascot="assist" size={72} expression="happy" />
            <strong>{t("bots.home.firstBotTitle")}</strong>
            <span>{t("bots.home.firstBotHint")}</span>
            <button
              type="button"
              className="agents-primary-btn"
              onClick={() => setCreatePrefill({})}
            >
              <Plus size={16} aria-hidden="true" />
              {t("bots.common.newBot")}
            </button>
          </div>
        ) : visibleBots.length === 0 ? (
          <div className="bots-home-empty">
            <span>{t("bots.home.noBotsHere")}</span>
          </div>
        ) : (
          <div className="bots-home-list" role="list">
            {visibleBots.map(renderRow)}
          </div>
        )}
      </section>

      {orderedTemplates.length > 0 ? (
        <section
          ref={templatesRef}
          className="bots-home-section"
          aria-labelledby="bots-home-templates-title"
        >
          <div className="bots-home-section-head">
            <h2 id="bots-home-templates-title">{t("bots.home.startFromTemplate")}</h2>
            {orderedTemplates.length > VISIBLE_TEMPLATES ? (
              <button
                type="button"
                className="bots-home-link"
                onClick={() => setShowAllTemplates((value) => !value)}
              >
                {showAllTemplates
                  ? t("bots.home.showFewer")
                  : t("bots.home.showAll", { count: orderedTemplates.length })}
              </button>
            ) : null}
          </div>
          <div className="bots-home-templates">
            {shownTemplates.map((template) => (
              <button
                key={template.id}
                type="button"
                className="bots-home-template"
                onClick={() => startFromTemplate(template)}
              >
                <BotMascot mascot={templateMascot(template)} size={40} animated={false} />
                <span className="bots-home-template-copy">
                  <strong>{template.name}</strong>
                  <span>{template.description}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {createPrefill ? (
        <CreateBotDialog
          existingBots={bots ?? []}
          prefill={createPrefill}
          onClose={() => setCreatePrefill(null)}
          onCreated={() => undefined}
        />
      ) : null}
      {workspaceId && workBot ? (
        <BotWorkDialog
          key={`${workspaceId}:${workBot.id}`}
          workspaceId={workspaceId}
          botId={workBot.id}
          botName={workBot.displayName}
          botIcon={workBot.icon}
          onOpenContext={
            onOpenBotMemory
              ? (memoryWorkspaceId) => {
                  onOpenBotMemory(memoryWorkspaceId, workBot.displayName, workBot.id);
                  setWorkBot(null);
                }
              : undefined
          }
          onClose={() => {
            setWorkBot(null);
            setSummaryToken((value) => value + 1);
          }}
          onSelectTask={onSelectTask}
        />
      ) : null}
      {editingBot ? (
        <BotProfileDialog
          botId={editingBot.id}
          onClose={() => setEditingBot(null)}
          onSaved={() => setEditingBot(null)}
          onDeleted={() => setEditingBot(null)}
        />
      ) : null}
    </section>
  );
}
