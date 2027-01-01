/**
 * The person whose chat message started a session, as the "needs you" queue shows them.
 *
 * It comes from the channel, never from an agent: an agent that could say "someone is waiting"
 * could move its own request to the top. It is a display name and grants nothing; what a sender
 * may do is decided from `gatewaySenderIsOwner` (gateway-sender-identity.ts).
 */
import { CHANNEL_NAMES, CHANNEL_TYPES } from "./gateway-channel-types";

export interface GatewayRequester {
  name: string;
  channel: (typeof CHANNEL_TYPES)[number];
}

const MAX_NAME = 60;

/** A name set by someone else: one line, no hidden or direction-changing characters. */
export function cleanRequesterName(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value
    .slice(0, 1000)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...clean];
  return chars.length > MAX_NAME
    ? `${chars
        .slice(0, MAX_NAME - 1)
        .join("")
        .trimEnd()}…`
    : clean;
}

/** The stored requester, or undefined when it isn't one this app wrote. */
export function parseGatewayRequester(value: unknown): GatewayRequester | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { name, channel } = value as Partial<GatewayRequester>;
  const known = CHANNEL_TYPES.find((type) => type === channel);
  const clean = cleanRequesterName(name);
  return known && clean ? { name: clean, channel: known } : undefined;
}

/** "Dana on Slack", "Dana by email". */
export function describeGatewayRequester({ name, channel }: GatewayRequester): string {
  if (channel === "email") return `${name} by email`;
  if (channel === "twilio_sms") return `${name} by text message`;
  if (channel === "whatsapp_cloud") return `${name} on WhatsApp`;
  return `${name} on ${CHANNEL_NAMES[channel]}`;
}
