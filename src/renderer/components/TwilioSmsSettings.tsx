import { WebhookChannelSettings, type WebhookChannelField } from "./WebhookChannelSettings";
import { useTranslation } from "../i18n/useTranslation";
import type { Translator } from "../i18n/catalog";
import { renderRichTemplate } from "../i18n/renderRichTemplate";

const E164 = /^\+[1-9]\d{6,14}$/;

function buildFields(t: Translator): WebhookChannelField[] {
  return [
    {
      key: "twilioAccountSid",
      configKey: "accountSid",
      label: t("settings.channels.twilioSms.accountSid"),
      placeholder: "AC...",
      required: true,
    },
    {
      key: "twilioAuthToken",
      configKey: "authToken",
      label: t("settings.channels.twilioSms.authToken"),
      type: "password",
      hint: t("settings.channels.twilioSms.authTokenHint"),
      required: true,
    },
    {
      key: "twilioFromNumber",
      configKey: "fromNumber",
      label: t("settings.channels.twilioSms.sendingNumber"),
      placeholder: "+15551234567",
      hint: t("settings.channels.twilioSms.sendingNumberHint"),
    },
    {
      key: "twilioMessagingServiceSid",
      configKey: "messagingServiceSid",
      label: t("settings.channels.twilioSms.messagingServiceSid"),
      placeholder: "MG...",
    },
    {
      key: "twilioWebhookPublicUrl",
      configKey: "webhookPublicUrl",
      label: t("settings.channels.twilioSms.publicHttpsBaseUrl"),
      placeholder: "https://your-tunnel.example.com",
      hint: t("settings.channels.twilioSms.publicHttpsBaseUrlHint"),
      required: true,
    },
    {
      key: "webhookPort",
      configKey: "webhookPort",
      label: t("settings.channels.twilioSms.webhookPort"),
      type: "number",
      defaultValue: "3983",
    },
    {
      key: "webhookPath",
      configKey: "webhookPath",
      label: t("settings.channels.twilioSms.inboundPath"),
      defaultValue: "/twilio-sms/webhook",
    },
    {
      key: "twilioStatusPath",
      configKey: "statusPath",
      label: t("settings.channels.twilioSms.statusCallbackPath"),
      defaultValue: "/twilio-sms/status",
    },
  ];
}

export function TwilioSmsSettings({
  onStatusChange,
}: {
  onStatusChange?: (connected: boolean) => void;
}) {
  const { t } = useTranslation();
  const fields = buildFields(t);

  return (
    <WebhookChannelSettings
      channelType="twilio_sms"
      title={t("settings.channels.twilioSms.title")}
      defaultName="Twilio SMS"
      description={t("settings.channels.twilioSms.description")}
      fields={fields}
      validate={(values) => {
        if (!values.twilioFromNumber?.trim() && !values.twilioMessagingServiceSid?.trim()) {
          return t("settings.channels.twilioSms.provideSendingNumber");
        }
        if (values.twilioFromNumber?.trim() && !E164.test(values.twilioFromNumber.trim())) {
          return t("settings.channels.twilioSms.sendingNumberE164");
        }
        if (!values.twilioWebhookPublicUrl?.trim().startsWith("https://")) {
          return t("settings.channels.twilioSms.publicUrlHttps");
        }
        return null;
      }}
      endpointHint={(config) => {
        const base = String(config.webhookPublicUrl ?? "").replace(/\/+$/, "");
        return renderRichTemplate(t("settings.channels.twilioSms.consoleHint"), {
          inboundUrl: (
            <code>{`${base}${String(config.webhookPath ?? "/twilio-sms/webhook")}`}</code>
          ),
          statusUrl: <code>{`${base}${String(config.statusPath ?? "/twilio-sms/status")}`}</code>,
        });
      }}
      onStatusChange={onStatusChange}
    />
  );
}
