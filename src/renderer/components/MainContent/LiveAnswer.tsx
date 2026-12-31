import type { ComponentProps } from "react";
import { AssistantMessageContent } from "../AssistantMessageContent";

/** An answer while it is written, set like the finished message that takes its place. */
export function LiveAnswer(
  props: Omit<ComponentProps<typeof AssistantMessageContent>, "streaming">,
) {
  return (
    <div className="chat-message assistant-message">
      <div className="chat-bubble assistant-bubble">
        <div className="chat-bubble-content markdown-content">
          <AssistantMessageContent {...props} streaming />
        </div>
      </div>
    </div>
  );
}
