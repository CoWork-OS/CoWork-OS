/** Canonical gateway channel names, shared by runtime and renderer capability choices. */
export const CHANNEL_TYPES = [
  "telegram",
  "discord",
  "slack",
  "whatsapp",
  "imessage",
  "signal",
  "mattermost",
  "matrix",
  "line",
  "bluebubbles",
  "email",
  "teams",
  "googlechat",
  "feishu",
  "wecom",
  "whatsapp_cloud",
  "twilio_sms",
] as const;

export type ChannelType = (typeof CHANNEL_TYPES)[number];

/** What each channel is called in the app. */
export const CHANNEL_NAMES: Record<(typeof CHANNEL_TYPES)[number], string> = {
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  whatsapp: "WhatsApp",
  imessage: "iMessage",
  signal: "Signal",
  mattermost: "Mattermost",
  matrix: "Matrix",
  line: "LINE",
  bluebubbles: "BlueBubbles",
  email: "Email",
  teams: "Teams",
  googlechat: "Google Chat",
  feishu: "Feishu",
  wecom: "WeCom",
  whatsapp_cloud: "WhatsApp Cloud",
  twilio_sms: "Twilio SMS",
};
