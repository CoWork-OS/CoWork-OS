import type { ResponsibilityOperation } from "../../shared/bot-responsibility";
import { CHANNEL_TYPES } from "../../shared/gateway-channel-types";
import type { MailboxAccount } from "../../shared/mailbox";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

const channelNames: Record<(typeof CHANNEL_TYPES)[number], string> = {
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
export interface ResponsibilityOperationChoice {
  connectorId: string;
  method: string;
  label: string;
  resourceLabel: string;
  resourceHint: string;
}
export function responsibilityOperationChoices(
  effect: "read" | "write",
  language: SupportedLanguage = "en",
): ResponsibilityOperationChoice[] {
  const file = {
    connectorId: "workspace_files",
    method: effect === "read" ? "read_file" : "write_file",
    label:
      effect === "read"
        ? translate(language, "bots.operation.choice.fileRead")
        : translate(language, "bots.operation.choice.fileWrite"),
    resourceLabel: translate(language, "bots.operation.resource.filePath"),
    resourceHint: translate(language, "bots.operation.resource.filePathHint"),
  };
  if (effect === "write") return [file];
  return [
    file,
    {
      ...file,
      method: "list_directory",
      label: translate(language, "bots.operation.choice.folder"),
      resourceLabel: translate(language, "bots.operation.resource.folderPath"),
      resourceHint: translate(language, "bots.operation.resource.folderPathHint"),
    },
    {
      connectorId: "mailbox",
      method: "list_threads",
      label: translate(language, "bots.operation.choice.mailboxThreads"),
      resourceLabel: translate(language, "bots.operation.resource.mailboxAccount"),
      resourceHint: translate(language, "bots.operation.resource.mailboxThreadsHint"),
    },
    {
      connectorId: "mailbox",
      method: "get_thread",
      label: translate(language, "bots.operation.choice.mailboxThread"),
      resourceLabel: translate(language, "bots.operation.resource.mailboxAccount"),
      resourceHint: translate(language, "bots.operation.resource.mailboxThreadHint"),
    },
    ...CHANNEL_TYPES.map((channel) => ({
      connectorId: `gateway:${channel}`,
      method: "channel_history",
      label: translate(language, "bots.operation.choice.channelHistory", {
        channel:
          channel === "email"
            ? translate(language, "bots.operation.channel.email")
            : channelNames[channel],
      }),
      resourceLabel: translate(language, "bots.operation.resource.conversationId"),
      resourceHint: translate(language, "bots.operation.resource.channelHistoryHint"),
    })),
  ];
}
const choiceKey = (value: Pick<ResponsibilityOperation, "connectorId" | "method">) =>
  `${value.connectorId}:${value.method}`;
export function chooseResponsibilityOperation(
  current: ResponsibilityOperation,
  choice: ResponsibilityOperationChoice,
): ResponsibilityOperation {
  return {
    connectorId: choice.connectorId,
    method: choice.method,
    resourceId: choice.connectorId === current.connectorId ? current.resourceId : "",
  };
}
export function ResponsibilityOperationEditor({
  operation,
  effect,
  index,
  mailboxAccounts = [],
  onChange,
}: {
  operation: ResponsibilityOperation;
  effect: "read" | "write";
  index: number;
  mailboxAccounts?: Pick<MailboxAccount, "id" | "provider" | "address" | "status">[];
  onChange: (next: ResponsibilityOperation) => void;
}) {
  const { t, language } = useTranslation();
  const choices = responsibilityOperationChoices(effect, language);
  const selected = choices.find((choice) => choiceKey(choice) === choiceKey(operation));
  const noun = effect === "read" ? t("bots.operation.source") : t("bots.operation.action");
  const nounLower = noun.toLocaleLowerCase();
  return (
    <>
      <label>
        {noun} {index + 1}
        <select
          value={selected ? choiceKey(selected) : "saved-unavailable"}
          onChange={(event) => {
            const choice = choices.find((item) => choiceKey(item) === event.target.value);
            if (choice) onChange(chooseResponsibilityOperation(operation, choice));
          }}
        >
          {!selected && (
            <option value="saved-unavailable" disabled>
              {t("bots.operation.savedUnavailable", { noun: nounLower })}
            </option>
          )}
          {choices.map((choice) => (
            <option key={choiceKey(choice)} value={choiceKey(choice)}>
              {choice.label}
            </option>
          ))}
        </select>
        {!selected && <small>{t("bots.operation.unsupported", { noun: nounLower })}</small>}
      </label>
      <label>
        {selected?.resourceLabel ?? t("bots.operation.savedResourceScope")}
        {selected?.connectorId === "mailbox" ? (
          <>
            <select
              aria-label={t("bots.operation.mailboxAria", {
                noun: nounLower,
                index: index + 1,
              })}
              required
              value={operation.resourceId}
              onChange={(event) => onChange({ ...operation, resourceId: event.target.value })}
            >
              <option value="" disabled>
                {t("bots.operation.chooseMailbox")}
              </option>
              {operation.resourceId &&
                !mailboxAccounts.some((account) => account.id === operation.resourceId) && (
                  <option value={operation.resourceId} disabled>
                    {t("bots.operation.savedAccountUnavailable", {
                      id: operation.resourceId,
                    })}
                  </option>
                )}
              {mailboxAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.address} · {account.provider} · {account.status}
                </option>
              ))}
            </select>
            <small>
              {selected.resourceHint} {t("bots.operation.onlyConfiguredAccounts")}
            </small>
          </>
        ) : (
          <>
            <input
              required
              maxLength={512}
              value={operation.resourceId}
              onChange={(event) => onChange({ ...operation, resourceId: event.target.value })}
            />
            <small>
              {selected?.resourceHint ?? operation.connectorId + " · " + operation.method}
            </small>
          </>
        )}
      </label>
    </>
  );
}
