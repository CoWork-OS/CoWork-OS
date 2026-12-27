/**
 * Plain words for a bot's "What it can do" rows. The facts come from the main process
 * (BotCapabilitySummary), which computes them with the checks that enforce each limit; this
 * file only words them, so it must never claim more than a fact says.
 */
import {
  type BotCapabilitySummary,
  type BotServiceCapability,
  type BotServiceUse,
} from "../../shared/bot-capabilities";
import { BOT_DESKTOP_LIMITS } from "../../shared/bot-computer";
import type { ExplicitConsentKind } from "../../shared/explicit-consent";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { builtinAccessProfileKey } from "./access-profile-label";

export type BotCapabilityRowId = "where" | "files" | "services" | "schedules" | "memory" | "ok";

/** A detail line, or a lead-in with its own short list. */
export type BotCapabilityDetail = string | { lead: string; items: string[] };

export interface BotCapabilityRow {
  id: BotCapabilityRowId;
  label: string;
  summary: string;
  details: BotCapabilityDetail[];
  /** The read behind this row failed. */
  unavailable?: boolean;
}

const SERVICES_SHOWN = 3;
const CONSENT_SHOWN = 2;

/** The order reasons are listed in: the ones people meet most often first. */
const CONSENT_ORDER: readonly ExplicitConsentKind[] = [
  "delete",
  "data_export",
  "app_action",
  "external_service",
  "unconfigured_connector",
  "protected_credential",
  "dangerous_shell",
  "location",
  "voice_call",
  "risk_gate",
];

const SERVICE_USE_KEYS: Record<BotServiceUse, CatalogStringKey> = {
  yes: "bots.capabilities.serviceUse.yes",
  chats_you_start_only: "bots.capabilities.serviceUse.chatsYouStartOnly",
  denied_for_bot: "bots.capabilities.serviceUse.deniedForBot",
  not_in_computer_mode: "bots.capabilities.serviceUse.notInComputerMode",
  not_with_works_on: "bots.capabilities.serviceUse.notWithWorksOn",
};

const CONSENT_KEYS: Record<ExplicitConsentKind, CatalogStringKey> = {
  dangerous_shell: "bots.capabilities.consent.dangerous_shell",
  risk_gate: "bots.capabilities.consent.risk_gate",
  delete: "bots.capabilities.consent.delete",
  data_export: "bots.capabilities.consent.data_export",
  external_service: "bots.capabilities.consent.external_service",
  location: "bots.capabilities.consent.location",
  protected_credential: "bots.capabilities.consent.protected_credential",
  app_action: "bots.capabilities.consent.app_action",
  voice_call: "bots.capabilities.consent.voice_call",
  unconfigured_connector: "bots.capabilities.consent.unconfigured_connector",
};

function listWithMore(labels: string[], shown: number): string {
  if (labels.length <= shown) return labels.join(", ");
  return `${labels.slice(0, shown).join(", ")} +${labels.length - shown}`;
}

function localizedAccessLimit(
  summary: BotCapabilitySummary,
  language: SupportedLanguage,
  variant: "summary" | "detail",
): string {
  const { id, label } = summary.safeguards.mayDoAlone;
  if (!id) {
    return translate(
      language,
      variant === "summary" ? "bots.capabilities.ok.noLimit" : "team.view.noLimitOption",
    );
  }
  const key = builtinAccessProfileKey(id);
  if (key) return translate(language, key);
  if (label === "Unavailable profile" || label === "Unavailable access profile") {
    return translate(language, "team.accessProfiles.unavailable");
  }
  return label;
}

function whereRow(summary: BotCapabilitySummary, language: SupportedLanguage): BotCapabilityRow {
  const { worksOn, reach, desktop, computer } = summary.where;
  let text: string;
  switch (worksOn) {
    case "off":
      text = translate(language, "bots.capabilities.where.off");
      break;
    case "browser":
      text = translate(language, "bots.capabilities.where.browser");
      break;
    case "own_desktop": {
      const location = desktop?.host
        ? translate(language, "bots.capabilities.where.ownDesktopOnHost", { host: desktop.host })
        : translate(language, "bots.capabilities.where.ownDesktopOnThisMac");
      text = translate(language, "bots.capabilities.where.ownDesktop", { location });
      if (desktop) {
        text += translate(
          language,
          desktop.network === "off"
            ? "bots.capabilities.where.networkOff"
            : "bots.capabilities.where.networkInternet",
        );
      }
      break;
    }
    case "this_computer":
      text = translate(language, "bots.capabilities.where.thisComputer");
      break;
    default:
      text = translate(language, "bots.capabilities.where.default");
  }
  const reachable = [
    reach.host ? translate(language, "bots.capabilities.reach.host") : null,
    reach.browser ? translate(language, "bots.capabilities.reach.browser") : null,
    reach.desktop ? translate(language, "bots.capabilities.reach.desktop") : null,
  ].filter((entry): entry is string => Boolean(entry));
  const details = [
    reachable.length
      ? translate(language, "bots.capabilities.canUse", { reachable: reachable.join(", ") })
      : translate(language, "bots.capabilities.cannotUse"),
  ];
  if (reach.handoff) details.push(translate(language, "bots.capabilities.handoff"));
  if (desktop?.group) {
    details.push(translate(language, "bots.capabilities.sharesDesktop", { group: desktop.group }));
  }
  if (desktop?.network === "off") {
    details.push(translate(language, "bots.capabilities.desktopNoNetwork"));
  } else if (desktop) {
    details.push(translate(language, "bots.capabilities.desktopInternetOnly"));
  }
  if (computer) {
    const where =
      computer.backend === "cua"
        ? translate(language, "bots.capabilities.computerWhere.cua")
        : translate(language, "bots.capabilities.computerWhere.docker");
    const lifetime =
      computer.lifetime === "task"
        ? translate(language, "bots.capabilities.computerLifetime.task")
        : translate(language, "bots.capabilities.computerLifetime.persistent");
    text += translate(language, "bots.capabilities.allWorkInComputer");
    details.push(translate(language, "bots.capabilities.commandsRunIn", { where, lifetime }));
  }
  return {
    id: "where",
    label: translate(language, "bots.capabilities.where.label"),
    summary: text,
    details,
  };
}

function filesRow(summary: BotCapabilitySummary, language: SupportedLanguage): BotCapabilityRow {
  const { onItsOwn } = summary.files;
  if (onItsOwn === "workspace") {
    return {
      id: "files",
      label: translate(language, "bots.capabilities.files.label"),
      summary: translate(language, "bots.capabilities.files.workspaceSummary"),
      details: [translate(language, "bots.capabilities.files.workspaceDetails")],
    };
  }
  const folder =
    onItsOwn === "desktop_folder"
      ? translate(language, "bots.capabilities.files.folderDesktop")
      : translate(language, "bots.capabilities.files.folderOwn");
  return {
    id: "files",
    label: translate(language, "bots.capabilities.files.label"),
    summary: `Chats you start and its responsibilities use your project. Otherwise it uses ${folder}.`,
    details: [
      `Other schedules, check-ins and channel messages work in ${folder}, with shell commands sandboxed.`,
    ],
  };
}

function serviceDetail(item: BotServiceCapability, language: SupportedLanguage): string {
  const use = translate(language, SERVICE_USE_KEYS[item.use]);
  const limited = item.limited
    ? translate(language, "bots.capabilities.service.limitedSuffix")
    : "";
  const state = item.connected ? "" : translate(language, "bots.capabilities.service.stateSuffix");
  return translate(language, "bots.capabilities.service.detail", {
    label: item.label,
    state,
    use,
    limited,
  });
}

function servicesRow(summary: BotCapabilitySummary, language: SupportedLanguage): BotCapabilityRow {
  const { items, channels } = summary.services;
  const usable = items.filter((item) => item.use === "yes" || item.use === "chats_you_start_only");
  const chatOnly = usable.filter((item) => item.use === "chats_you_start_only").length;
  let text =
    items.length === 0
      ? translate(language, "bots.capabilities.services.noneConnected")
      : translate(language, "bots.capabilities.services.noneUsable");
  if (usable.length) {
    text = listWithMore(
      usable.map((item) => item.label),
      SERVICES_SHOWN,
    );
    if (chatOnly) {
      text += translate(language, "bots.capabilities.services.chatOnlySuffix", {
        count: chatOnly,
      });
    }
  }
  const details = items.map((item) => serviceDetail(item, language));
  for (const channel of channels) {
    details.push(
      channel.link === "default"
        ? translate(language, "bots.capabilities.services.messageGoes", {
            label: channel.label,
          })
        : translate(language, "bots.capabilities.services.messageHandoff", {
            label: channel.label,
          }),
    );
  }
  return {
    id: "services",
    label: translate(language, "bots.capabilities.services.label"),
    summary: text,
    details,
    unavailable: summary.partial.includes("services"),
  };
}

function formatNextRun(at: number, now: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (new Date(now).toDateString() === date.toDateString()) return time;
  return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

function schedulesRow(
  summary: BotCapabilitySummary,
  now: number,
  language: SupportedLanguage,
): BotCapabilityRow {
  const { runtime, scheduled, nextRunAt, responsibilities, checkIns } = summary.schedules;
  const parts: string[] = [];
  if (responsibilities.active) {
    parts.push(
      responsibilities.active === 1
        ? translate(language, "bots.capabilities.schedules.responsibilities.one")
        : translate(language, "bots.capabilities.schedules.responsibilities.many", {
            count: responsibilities.active,
          }),
    );
  }
  if (scheduled) {
    parts.push(translate(language, "bots.capabilities.schedules.scheduled", { count: scheduled }));
  }
  if (checkIns.enabled) {
    parts.push(
      translate(language, "bots.capabilities.schedules.checkIns", {
        minutes: checkIns.everyMinutes ?? 15,
      }),
    );
  }
  if (nextRunAt) {
    parts.push(
      translate(language, "bots.capabilities.schedules.nextRun", {
        time: formatNextRun(nextRunAt, now),
      }),
    );
  }
  const details: string[] = [];
  if (responsibilities.paused) {
    details.push(
      responsibilities.paused === 1
        ? translate(language, "bots.capabilities.schedules.paused.one")
        : translate(language, "bots.capabilities.schedules.paused.many", {
            count: responsibilities.paused,
          }),
    );
  }
  if (runtime !== "running") {
    details.push(
      translate(
        language,
        runtime === "disabled"
          ? "bots.capabilities.schedules.runtimeDisabled"
          : "bots.capabilities.schedules.runtimeNotRunning",
      ),
    );
  }
  if (checkIns.enabled && checkIns.nextAt) {
    details.push(
      translate(language, "bots.capabilities.schedules.nextCheckIn", {
        time: formatNextRun(checkIns.nextAt, now),
      }),
    );
  }
  return {
    id: "schedules",
    label: translate(language, "bots.capabilities.schedules.label"),
    summary: parts.length
      ? parts.join(" · ")
      : translate(language, "bots.capabilities.schedules.onlyWhenAsked"),
    details,
    unavailable: summary.partial.includes("schedules"),
  };
}

function memoryRow(
  summary: BotCapabilitySummary,
  language: SupportedLanguage,
  savedOverride?: number,
): BotCapabilityRow {
  const { available, recallPastChats } = summary.memory;
  const saved = savedOverride ?? summary.memory.saved;
  const recall = translate(
    language,
    recallPastChats ? "bots.capabilities.memory.recalls" : "bots.capabilities.memory.noRecall",
  );
  const savedText = !saved
    ? translate(language, "bots.capabilities.memory.nothingSaved")
    : saved === 1
      ? translate(language, "bots.capabilities.memory.saved.one")
      : translate(language, "bots.capabilities.memory.saved.many", { count: saved });
  return {
    id: "memory",
    label: translate(language, "bots.capabilities.memory.label"),
    summary: !available
      ? translate(language, "bots.capabilities.memory.unavailable")
      : translate(language, "bots.capabilities.memory.summary", {
          saved: savedText,
          recall,
        }),
    details: [translate(language, "bots.capabilities.memory.details")],
    unavailable: summary.partial.includes("memory"),
  };
}

function okRow(summary: BotCapabilitySummary, language: SupportedLanguage): BotCapabilityRow {
  const { inChats, needsOk, deniedTools, denyAll } = summary.safeguards;
  const kinds = CONSENT_ORDER.filter((kind) => needsOk.includes(kind));
  const reasons = Array.from(new Set(kinds.map((kind) => translate(language, CONSENT_KEYS[kind]))));
  const head =
    inChats === "refuses"
      ? translate(language, "bots.capabilities.ok.neverAsks")
      : translate(language, "bots.capabilities.ok.asksBefore", {
          reasons: listWithMore(reasons, CONSENT_SHOWN),
        });
  const details: BotCapabilityDetail[] =
    inChats === "refuses"
      ? [
          {
            lead: translate(language, "bots.capabilities.ok.refusedLead"),
            items: reasons,
          },
        ]
      : [
          {
            lead: translate(language, "bots.capabilities.ok.asksLead"),
            items: reasons,
          },
          translate(language, "bots.capabilities.ok.savedRuleHint"),
        ];
  details.push(
    translate(language, "bots.capabilities.ok.selfRunHint"),
    translate(language, "bots.capabilities.ok.mayDoAloneDetail", {
      limit: localizedAccessLimit(summary, language, "detail"),
    }),
    translate(language, "bots.capabilities.ok.noCredentialStores"),
    translate(language, "bots.capabilities.ok.savedPasswords"),
  );
  if (summary.where.worksOn === "own_desktop") {
    details.push(
      translate(language, "bots.capabilities.ok.desktopLimits", {
        memory: BOT_DESKTOP_LIMITS.memoryGb,
        cpus: BOT_DESKTOP_LIMITS.cpus,
      }),
    );
  }
  if (denyAll) {
    details.push(translate(language, "bots.capabilities.ok.allToolsOff"));
  } else if (deniedTools.length) {
    details.push(
      translate(language, "bots.capabilities.ok.toolsOff", { tools: deniedTools.join(", ") }),
    );
  }
  return {
    id: "ok",
    label: translate(language, "bots.capabilities.ok.label"),
    summary: translate(language, "bots.capabilities.ok.summary", {
      head,
      limit: localizedAccessLimit(summary, language, "summary"),
    }),
    details,
    unavailable: summary.partial.includes("safeguards"),
  };
}

export function botCapabilityRows(
  summary: BotCapabilitySummary,
  options: { now?: number; memorySaved?: number; language?: SupportedLanguage } = {},
): BotCapabilityRow[] {
  const now = options.now ?? Date.now();
  const language = options.language ?? "en";
  return [
    whereRow(summary, language),
    filesRow(summary, language),
    servicesRow(summary, language),
    schedulesRow(summary, now, language),
    memoryRow(summary, language, options.memorySaved),
    okRow(summary, language),
  ];
}
