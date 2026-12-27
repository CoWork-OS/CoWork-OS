import { classifyRunOutcome, type RunSnapshot } from "../../shared/run-outcome";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { localizeBotProjectionText } from "../utils/bot-projection-labels";
import { Archive, Check, Clock3, MessageCircle, Plus } from "lucide-react";
import { BotGlyph } from "./BotGlyph";
import type { Task } from "../../shared/types";
import type { BotConversationProjection } from "../../shared/bot-lifecycle";
import { isBotConversation, isBotConversationSeedPrompt } from "../utils/bot-conversations";
import "./BotConversationHistory.css";

type BotConversationHistoryProjection = Pick<BotConversationProjection, "state"> &
  Partial<Pick<BotConversationProjection, "activityLabel" | "lastActivityAt">>;

export interface BotConversationHistoryProps {
  botName: string;
  botRoleId?: string;
  selectedConversationId?: string | null;
  conversations: Task[];
  loading?: boolean;
  selectedConversationProjection?: BotConversationHistoryProjection | null;
  onSelectConversation?: (conversationId: string) => void | Promise<void>;
  onNewConversation?: (botRoleId: string) => void | Promise<void>;
}

function isArchived(task: Task): boolean {
  return task.sessionArchived === true;
}

export function getBotConversationTitle(
  task: Task,
  index: number,
  botName: string,
  language: SupportedLanguage = "en",
): string {
  const title = String(task.title || "").trim();
  const genericTitle = !title || title.toLocaleLowerCase() === botName.trim().toLocaleLowerCase();
  if (!genericTitle && !isBotConversationSeedPrompt(title)) return title;
  const firstMessage = [task.userPrompt, task.sidebarPromptPreview, task.rawPrompt, task.prompt]
    .map((value) =>
      String(value || "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .find((value) => value && !isBotConversationSeedPrompt(value));
  if (firstMessage) {
    return firstMessage.length > 58 ? `${firstMessage.slice(0, 57).trimEnd()}…` : firstMessage;
  }
  if (/^reopened bot conversation$/i.test(task.branchLabel || "")) {
    return translate(language, "bots.history.reopened");
  }
  if (/^repaired bot conversation$/i.test(task.branchLabel || "")) {
    return translate(language, "bots.history.repaired");
  }
  return index === 0
    ? translate(language, "bots.history.newConversation")
    : translate(language, "bots.history.numbered", { index: index + 1 });
}

function formatConversationDate(timestamp?: number): string {
  if (!timestamp) return "";
  try {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
      new Date(timestamp),
    );
  } catch {
    return "";
  }
}

export function getBotConversationHistoryStatusLabel(
  task: RunSnapshot & Pick<Task, "status" | "error"> & Partial<Pick<Task, "resultSummary">>,
  projection?: BotConversationHistoryProjection | null,
  language: SupportedLanguage = "en",
): string {
  const result = classifyRunOutcome(task);
  if (result.exitCode !== null || task.terminalStatus === "awaiting_verification")
    return result.label;
  const activityLabel = projection?.activityLabel?.trim();
  if (projection?.state === "working")
    return (
      localizeBotProjectionText(language, activityLabel) ||
      translate(language, "bots.history.status.working")
    );
  if (projection?.state === "waiting")
    return (
      localizeBotProjectionText(language, activityLabel) ||
      translate(language, "bots.history.status.waiting")
    );
  if (projection?.state === "needs_input")
    return (
      localizeBotProjectionText(language, activityLabel) ||
      translate(language, "bots.history.status.attention")
    );
  if (task.status === "pending" || task.status === "queued") {
    return translate(language, "bots.history.status.ready");
  }
  if (task.status === "planning" || task.status === "executing") {
    return translate(language, "bots.history.status.working");
  }
  if (
    (task.status === "blocked" || task.status === "paused" || task.status === "interrupted") &&
    /^waiting for .+? to reply(?: before finishing this conversation)?\.?$/i.test(
      String(task.error || "")
        .replace(/\s+/g, " ")
        .trim(),
    )
  ) {
    return translate(language, "bots.history.status.waiting");
  }
  if (task.status === "blocked" || task.status === "paused" || task.status === "interrupted") {
    return translate(language, "bots.history.status.attention");
  }
  return translate(language, "bots.history.status.ready");
}

export function getBotConversationHistoryTimestamp(
  task: Pick<Task, "id" | "updatedAt" | "createdAt">,
  selectedConversationId?: string | null,
  selectedConversationProjection?: Partial<
    Pick<BotConversationProjection, "lastActivityAt">
  > | null,
): number {
  const taskTimestamp = task.updatedAt || task.createdAt;
  if (task.id !== selectedConversationId) return taskTimestamp;
  return Math.max(taskTimestamp, selectedConversationProjection?.lastActivityAt || 0);
}

export function BotConversationHistory({
  botName,
  botRoleId,
  selectedConversationId,
  conversations,
  loading = false,
  selectedConversationProjection,
  onSelectConversation,
  onNewConversation,
}: BotConversationHistoryProps) {
  const { t, language } = useTranslation();
  const visible = conversations
    .filter(
      (task) =>
        isBotConversation(task) &&
        task.source !== "side_chat" &&
        (!botRoleId || task.assignedAgentRoleId === botRoleId),
    )
    .sort(
      (a, b) =>
        getBotConversationHistoryTimestamp(
          b,
          selectedConversationId,
          selectedConversationProjection,
        ) -
          getBotConversationHistoryTimestamp(
            a,
            selectedConversationId,
            selectedConversationProjection,
          ) || b.createdAt - a.createdAt,
    );

  return (
    <section
      className="bot-conversation-history"
      aria-label={t("bots.history.titleAria", { botName })}
      lang={language}
    >
      <div className="bot-conversation-history-heading">
        <h2 className="bot-conversation-history-title">
          {t("bots.history.heading")}
          {visible.length > 0 ? (
            <span className="bot-conversation-history-count">{visible.length}</span>
          ) : null}
        </h2>
        {botRoleId && onNewConversation && (
          <button
            type="button"
            className="bot-conversation-new-button"
            onClick={() => void onNewConversation(botRoleId)}
          >
            <Plus size={14} strokeWidth={2.4} /> {t("bots.history.new")}
          </button>
        )}
      </div>
      {loading ? (
        <div className="bot-conversation-history-empty" aria-busy="true">
          {t("bots.history.loading")}
        </div>
      ) : visible.length === 0 ? (
        <div className="bot-conversation-history-empty">
          <span className="bot-conversation-history-empty-icon" aria-hidden="true">
            <BotGlyph size={20} />
          </span>
          <span>{t("bots.history.empty")}</span>
        </div>
      ) : (
        <ul className="bot-conversation-history-list">
          {visible.map((conversation, index) => {
            const archived = isArchived(conversation);
            const selected = conversation.id === selectedConversationId;
            const projection = selected ? selectedConversationProjection : null;
            const date = formatConversationDate(
              getBotConversationHistoryTimestamp(conversation, selectedConversationId, projection),
            );
            const running =
              !archived &&
              (projection
                ? projection.state === "working"
                : conversation.status === "executing" || conversation.status === "planning");
            return (
              <li key={conversation.id}>
                <button
                  type="button"
                  className={`bot-conversation-history-row ${selected ? "selected" : ""} ${archived ? "archived" : ""}`}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => void onSelectConversation?.(conversation.id)}
                >
                  <span className="bot-conversation-history-row-icon" aria-hidden="true">
                    {archived ? (
                      <Archive size={15} />
                    ) : selected ? (
                      <Check size={15} />
                    ) : (
                      <MessageCircle size={15} />
                    )}
                  </span>
                  <span className="bot-conversation-history-row-copy">
                    <strong>
                      {getBotConversationTitle(conversation, index, botName, language)}
                    </strong>
                    <span>
                      {archived
                        ? t("bots.common.archived")
                        : getBotConversationHistoryStatusLabel(conversation, projection, language)}
                      {date ? ` · ${date}` : ""}
                    </span>
                  </span>
                  {running ? (
                    <Clock3
                      className="bot-conversation-history-running"
                      size={14}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
