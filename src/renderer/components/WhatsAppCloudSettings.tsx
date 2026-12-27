import { WebhookChannelSettings, type WebhookChannelField } from "./WebhookChannelSettings";
import { useTranslation } from "../i18n/useTranslation";
import type { Translator } from "../i18n/catalog";
import { renderRichTemplate } from "../i18n/renderRichTemplate";

function buildFields(t: Translator): WebhookChannelField[] {
  return [
    {
      key: "whatsappCloudPhoneNumberId",
      configKey: "phoneNumberId",
      label: t("settings.channels.whatsappCloud.phoneNumberId"),
      placeholder: "123456789012345",
      hint: t("settings.channels.whatsappCloud.phoneNumberIdHint"),
      required: true,
    },
    {
      key: "whatsappCloudAccessToken",
      configKey: "accessToken",
      label: t("settings.channels.whatsappCloud.accessToken"),
      type: "password",
      hint: t("settings.channels.whatsappCloud.accessTokenHint"),
      required: true,
    },
    {
      key: "whatsappCloudAppSecret",
      configKey: "appSecret",
      label: t("settings.channels.whatsappCloud.appSecret"),
      type: "password",
      hint: t("settings.channels.whatsappCloud.appSecretHint"),
      required: true,
    },
    {
      key: "whatsappCloudVerifyToken",
      configKey: "verifyToken",
      label: t("settings.channels.whatsappCloud.verifyToken"),
      type: "password",
      hint: t("settings.channels.whatsappCloud.verifyTokenHint"),
      required: true,
    },
    {
      key: "whatsappCloudFallbackTemplateName",
      configKey: "fallbackTemplateName",
      label: t("settings.channels.whatsappCloud.fallbackTemplateName"),
      placeholder: "follow_up_available",
      hint: t("settings.channels.whatsappCloud.fallbackTemplateNameHint"),
    },
    {
      key: "whatsappCloudFallbackTemplateLanguage",
      configKey: "fallbackTemplateLanguage",
      label: t("settings.channels.whatsappCloud.fallbackTemplateLanguage"),
      placeholder: "en_US",
    },
    {
      key: "webhookPort",
      configKey: "webhookPort",
      label: t("settings.channels.whatsappCloud.webhookPort"),
      type: "number",
      defaultValue: "3982",
    },
    {
      key: "webhookPath",
      configKey: "webhookPath",
      label: t("settings.channels.whatsappCloud.webhookPath"),
      defaultValue: "/whatsapp-cloud/webhook",
    },
  ];
}

export function WhatsAppCloudSettings({
  onStatusChange,
}: {
  onStatusChange?: (connected: boolean) => void;
}) {
  const { t } = useTranslation();
  const fields = buildFields(t);

  return (
    <WebhookChannelSettings
      channelType="whatsapp_cloud"
      title={t("settings.channels.whatsappCloud.title")}
      defaultName="WhatsApp Business"
      description={renderRichTemplate(t("settings.channels.whatsappCloud.description"), {
        field: <code>messages</code>,
      })}
      fields={fields}
      endpointHint={(config) =>
        renderRichTemplate(t("settings.channels.whatsappCloud.endpointHint"), {
          port: String(config.webhookPort ?? 3982),
          path: <code>{String(config.webhookPath ?? "/whatsapp-cloud/webhook")}</code>,
        })
      }
      onStatusChange={onStatusChange}
    />
  );
}
