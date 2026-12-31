import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { MarkdownRenderer } from "../MarkdownRenderer";
import {
  ACTIVITY_ICON_STROKE,
  ACTIVITY_ICONS,
  activityIconKindForLabel,
} from "../timeline/activity-icons";
import { hasAgentReasoningPanelContent, type AgentReasoningPanelState } from "./task-feed-logic";

const FOLLOW_DISTANCE_PX = 24;

/** The model's reasoning so far. Stays at the newest line until the reader scrolls up. */
function ReasoningText({ text }: { text: string }) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element && followRef.current) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <div
      ref={scrollRef}
      className="agent-reasoning-text markdown-content"
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        followRef.current = scrollHeight - scrollTop - clientHeight < FOLLOW_DISTANCE_PX;
      }}
    >
      <MarkdownRenderer withBreaks>{text}</MarkdownRenderer>
    </div>
  );
}

/**
 * What the model is doing now, below the feed: a line about it, its reasoning behind a "Thinking"
 * line, or the answer it is writing, which looks like the finished message.
 */
export function AgentReasoningPanel(props: {
  state: AgentReasoningPanelState;
  open: boolean;
  onToggle: () => void;
  renderAnswer: (text: string) => ReactNode;
}) {
  const { state, open, onToggle, renderAnswer } = props;
  if (!hasAgentReasoningPanelContent(state)) return null;
  if (state.isActivity) {
    const { icon: ActivityIcon } = ACTIVITY_ICONS[activityIconKindForLabel(state.activeStreamText)];
    return (
      <div className="agent-live-line agent-live-activity">
        <span className="action-block-kind-icon">
          <ActivityIcon strokeWidth={ACTIVITY_ICON_STROKE} aria-hidden="true" />
        </span>
        <span className="work-sweep">{state.activeStreamText}</span>
      </div>
    );
  }
  if (!state.isReasoning) return renderAnswer(state.activeStreamText);

  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="agent-live-line">
      <button
        type="button"
        className="agent-reasoning-toggle"
        onClick={onToggle}
        aria-expanded={open}
        title={open ? "Hide the reasoning" : "Show the reasoning"}
      >
        <span className="work-sweep">Thinking</span>
        <Chevron size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      {open && <ReasoningText text={state.activeStreamText} />}
    </div>
  );
}
