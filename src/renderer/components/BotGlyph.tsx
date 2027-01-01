import { createLucideIcon } from "lucide-react";

const FACE = { x: "3", y: "4", width: "18", height: "16", rx: "7" };

/**
 * The bot mark: a soft face glancing to one side, the outline of the bot characters in
 * `bot-mascot/`. Use it, not lucide's `Bot` robot, wherever an icon stands for a bot or agent.
 * It is built like a lucide icon, so it takes the same props and fits the same lists.
 */
export const BotIcon = createLucideIcon("bot-face", [
  ["rect", { ...FACE, key: "face" }],
  ["path", { d: "M11 9.75v3.25", key: "left-eye" }],
  ["path", { d: "M16 9.75v3.25", key: "right-eye" }],
]);

export interface BotGlyphProps {
  size?: string | number;
  /** `duotone` tints the face, for avatars and cards; `regular` is for inline menu rows. */
  weight?: "regular" | "duotone";
  className?: string;
  /** Pass a label when the glyph is the only thing identifying a control. */
  "aria-label"?: string;
  strokeWidth?: string | number;
}

/** The bot mark for bot surfaces: lighter than `BotIcon`, and tinted unless told otherwise. */
export function BotGlyph({
  size = 16,
  weight = "duotone",
  className,
  "aria-label": ariaLabel,
  strokeWidth = 1.5,
}: BotGlyphProps) {
  return (
    <BotIcon
      size={size}
      strokeWidth={strokeWidth}
      className={className}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
    >
      {weight === "duotone" && (
        <rect {...FACE} fill="currentColor" fillOpacity={0.2} stroke="none" />
      )}
    </BotIcon>
  );
}
