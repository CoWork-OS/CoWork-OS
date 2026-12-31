/**
 * InboundAgentMessage
 *
 * A message another agent sent into this task, drawn like one from a colleague in a chat app:
 * picture, name, time and a short bubble. A sub-agent's report shows as the sentence or two it
 * opens with; the rest opens from the link under it.
 */

import { type ReactNode } from "react";
import { Clapperboard, GitPullRequest, Hourglass, SquareTerminal } from "lucide-react";
import type { AgentMessageReceipt } from "../../../shared/agent-message-receipt";
import type { BotMascotId } from "../../../shared/bot-mascots";
import { isLongMessage, parseRuntimeNoticeMessage } from "../../../shared/runtime-notice-message";
import { stripAgentRoleSuffix } from "../../../shared/subagent-presentation";
import { getAgentGlyphForSeed, type AgentGlyphSpec } from "../../utils/agent-glyphs";
import { AgentGlyph } from "../AgentGlyph";
import "./inbound-agent-message.css";

interface InboundAgentMessageProps {
  message: string;
  senderLabel: string;
  receipt: AgentMessageReceipt;
  targetTaskId?: string;
  timeLabel: string;
  /** The sender's own mascot in a bot conversation. */
  mascot?: BotMascotId | null;
  /** Mascots of this task's sub-agents, so a sender looks the same on every surface. */
  glyphs: ReadonlyMap<string, AgentGlyphSpec>;
  expanded: boolean;
  onToggle: () => void;
  /** Opens a sub-agent of this task beside the conversation. */
  onOpenAgent?: (taskId: string) => void;
  renderText: (text: string) => ReactNode;
}

export function InboundAgentMessage({
  message,
  senderLabel,
  receipt,
  targetTaskId,
  timeLabel,
  mascot,
  glyphs,
  expanded,
  onToggle,
  onOpenAgent,
  renderText,
}: InboundAgentMessageProps) {
  const notice = parseRuntimeNoticeMessage(message);
  const isProcess = notice?.source === "process";
  const isPullRequest = notice?.source === "pull_request";
  const isUsageLimit = notice?.source === "usage_limit";
  const isStudio = notice?.source === "studio";
  const senderTaskId = notice?.taskId || receipt.senderTaskId;
  const name = isProcess
    ? "Background command"
    : isPullRequest
      ? "Pull request watch"
      : isUsageLimit
        ? "Usage limit"
        : isStudio
          ? "Studio"
          : stripAgentRoleSuffix(senderLabel);
  const openAgent =
    onOpenAgent && senderTaskId && glyphs.has(senderTaskId)
      ? () => onOpenAgent(senderTaskId)
      : undefined;

  const summary = notice?.summary ?? message;
  const expandable = notice ? Boolean(notice.details) : isLongMessage(message);
  const open = expandable && expanded;
  // The report opens with its own summary, so opened it takes the summary's place.
  const keepSummary = !open || (notice !== null && !notice.details.includes(notice.summary));
  const noun = isProcess
    ? "output"
    : isStudio
      ? "messages"
      : notice
        ? "full report"
        : "full message";
  // Whether the main agent has read a report yet says nothing about the report.
  const delivery = notice
    ? receipt.status === "failed" || receipt.status === "quarantined"
    : receipt.status !== "delivered";

  return (
    <div
      className="agent-inbound-message"
      data-message-id={receipt.messageId || undefined}
      data-delivery-state={receipt.status || undefined}
      data-sender-task-id={senderTaskId || undefined}
      data-target-task-id={targetTaskId || undefined}
    >
      <span className="agent-inbound-message-avatar" aria-hidden="true">
        {isProcess ? (
          <SquareTerminal size={16} />
        ) : isPullRequest ? (
          <GitPullRequest size={16} />
        ) : isUsageLimit ? (
          <Hourglass size={16} />
        ) : isStudio ? (
          <Clapperboard size={16} />
        ) : (
          <AgentGlyph
            glyph={
              mascot
                ? { mascot }
                : (glyphs.get(senderTaskId) ?? getAgentGlyphForSeed(senderTaskId || senderLabel))
            }
            size={28}
            state={notice?.tone === "failed" ? "failed" : "idle"}
          />
        )}
      </span>
      <div className="agent-inbound-message-main">
        <div className="agent-inbound-message-header">
          {openAgent ? (
            <button
              type="button"
              className="agent-inbound-message-name"
              onClick={openAgent}
              title={`Open ${name}`}
            >
              {name}
            </button>
          ) : (
            <span className="agent-inbound-message-name" title={name}>
              {name}
            </span>
          )}
          <span className="agent-inbound-message-time">{timeLabel}</span>
          {notice?.badge ? (
            <span className={`agent-inbound-message-badge is-${notice.tone}`}>{notice.badge}</span>
          ) : null}
        </div>
        <div className="agent-inbound-message-bubble">
          {keepSummary ? (
            <div
              className={`agent-inbound-message-body markdown-content${expandable && !open ? " is-short" : ""}`}
            >
              {renderText(summary)}
            </div>
          ) : null}
          {open ? (
            isProcess ? (
              <pre className="agent-inbound-message-output">{notice.details}</pre>
            ) : (
              <div className="agent-inbound-message-body markdown-content">
                {renderText(notice?.details ?? message)}
              </div>
            )
          ) : null}
          {expandable ? (
            <button
              type="button"
              className="agent-inbound-message-toggle"
              aria-expanded={open}
              onClick={onToggle}
            >
              {open ? "Show less" : `Show ${noun}`}
            </button>
          ) : null}
        </div>
        {delivery ? (
          <div
            className={`agent-inbound-message-receipt agent-inbound-message-receipt-${receipt.status}`}
            title={receipt.messageId ? `Message ID ${receipt.messageId}` : undefined}
          >
            {receipt.label}
          </div>
        ) : null}
      </div>
    </div>
  );
}
