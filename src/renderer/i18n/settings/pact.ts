import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  preferenceLabels: {
    "prefer-pact": enCatalog["settings.security.pact.preferenceLabels.prefer-pact"],
    "require-pact": enCatalog["settings.security.pact.preferenceLabels.require-pact"],
    disabled: enCatalog["settings.security.pact.preferenceLabels.disabled"],
  },
  deploymentLabels: {
    none: enCatalog["settings.security.pact.deploymentLabels.none"],
    managed: enCatalog["settings.security.pact.deploymentLabels.managed"],
    self_hosted: enCatalog["settings.security.pact.deploymentLabels.self_hosted"],
    development: enCatalog["settings.security.pact.deploymentLabels.development"],
  },
  unavailableLabels: {
    disabled_by_admin: enCatalog["settings.security.pact.unavailableLabels.disabled_by_admin"],
    disabled_by_env: enCatalog["settings.security.pact.unavailableLabels.disabled_by_env"],
    disabled_in_settings:
      enCatalog["settings.security.pact.unavailableLabels.disabled_in_settings"],
    identity_not_configured:
      enCatalog["settings.security.pact.unavailableLabels.identity_not_configured"],
    identity_unavailable:
      enCatalog["settings.security.pact.unavailableLabels.identity_unavailable"],
  },
  unknown: enCatalog["settings.security.pact.unknown"],
  couldNotLoad: enCatalog["settings.security.pact.couldNotLoad"],
  retry: enCatalog["settings.security.pact.retry"],
  loading: enCatalog["settings.security.pact.loading"],
  available: enCatalog["settings.security.pact.available"],
  unavailable: enCatalog["settings.security.pact.unavailable"],
  intro: enCatalog["settings.security.pact.intro"],
  connectedPermissions: (active: number, pending: number) =>
    translate("en", "settings.security.pact.connectedPermissions", { active, pending }),
  usePactTitle: enCatalog["settings.security.pact.usePactTitle"],
  usePactHint: enCatalog["settings.security.pact.usePactHint"],
  preference: enCatalog["settings.security.pact.preference"],
  preferenceHint: enCatalog["settings.security.pact.preferenceHint"],
  identity: enCatalog["settings.security.pact.identity"],
  ready: enCatalog["settings.security.pact.ready"],
  notReady: enCatalog["settings.security.pact.notReady"],
  signer: enCatalog["settings.security.pact.signer"],
  issuerUrl: enCatalog["settings.security.pact.issuerUrl"],
  issuerHint: enCatalog["settings.security.pact.issuerHint"],
  signerUrl: enCatalog["settings.security.pact.signerUrl"],
  signerCredential: enCatalog["settings.security.pact.signerCredential"],
  credentialPlaceholder: enCatalog["settings.security.pact.credentialPlaceholder"],
  identitySaved: enCatalog["settings.security.pact.identitySaved"],
  saveIdentity: enCatalog["settings.security.pact.saveIdentity"],
  providers: enCatalog["settings.security.pact.providers"],
  providersHint: enCatalog["settings.security.pact.providersHint"],
  noProviders: enCatalog["settings.security.pact.noProviders"],
  remove: enCatalog["settings.security.pact.remove"],
  providerOrigin: enCatalog["settings.security.pact.providerOrigin"],
  assignedAudience: enCatalog["settings.security.pact.assignedAudience"],
  providerSaved: enCatalog["settings.security.pact.providerSaved"],
  addProvider: enCatalog["settings.security.pact.addProvider"],
  connectedBusinesses: enCatalog["settings.security.pact.connectedBusinesses"],
  noBusinessPermissions: enCatalog["settings.security.pact.noBusinessPermissions"],
  connected: enCatalog["settings.security.pact.connected"],
  expires: enCatalog["settings.security.pact.expires"],
  disconnectConfirm: (name: string) =>
    translate("en", "settings.security.pact.disconnectConfirm", { name }),
  disconnectedLocally: enCatalog["settings.security.pact.disconnectedLocally"],
  disconnect: enCatalog["settings.security.pact.disconnect"],
  knownBusinesses: enCatalog["settings.security.pact.knownBusinesses"],
};

export const settingsPactCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    preferenceLabels: {
      "prefer-pact": esCatalog["settings.security.pact.preferenceLabels.prefer-pact"],
      "require-pact": esCatalog["settings.security.pact.preferenceLabels.require-pact"],
      disabled: esCatalog["settings.security.pact.preferenceLabels.disabled"],
    },
    deploymentLabels: {
      none: esCatalog["settings.security.pact.deploymentLabels.none"],
      managed: esCatalog["settings.security.pact.deploymentLabels.managed"],
      self_hosted: esCatalog["settings.security.pact.deploymentLabels.self_hosted"],
      development: esCatalog["settings.security.pact.deploymentLabels.development"],
    },
    unavailableLabels: {
      disabled_by_admin: esCatalog["settings.security.pact.unavailableLabels.disabled_by_admin"],
      disabled_by_env: esCatalog["settings.security.pact.unavailableLabels.disabled_by_env"],
      disabled_in_settings:
        esCatalog["settings.security.pact.unavailableLabels.disabled_in_settings"],
      identity_not_configured:
        esCatalog["settings.security.pact.unavailableLabels.identity_not_configured"],
      identity_unavailable:
        esCatalog["settings.security.pact.unavailableLabels.identity_unavailable"],
    },
    unknown: esCatalog["settings.security.pact.unknown"],
    couldNotLoad: esCatalog["settings.security.pact.couldNotLoad"],
    retry: esCatalog["settings.security.pact.retry"],
    loading: esCatalog["settings.security.pact.loading"],
    available: esCatalog["settings.security.pact.available"],
    unavailable: esCatalog["settings.security.pact.unavailable"],
    intro: esCatalog["settings.security.pact.intro"],
    connectedPermissions: (active: number, pending: number) =>
      translate("es-ES", "settings.security.pact.connectedPermissions", { active, pending }),
    usePactTitle: esCatalog["settings.security.pact.usePactTitle"],
    usePactHint: esCatalog["settings.security.pact.usePactHint"],
    preference: esCatalog["settings.security.pact.preference"],
    preferenceHint: esCatalog["settings.security.pact.preferenceHint"],
    identity: esCatalog["settings.security.pact.identity"],
    ready: esCatalog["settings.security.pact.ready"],
    notReady: esCatalog["settings.security.pact.notReady"],
    signer: esCatalog["settings.security.pact.signer"],
    issuerUrl: esCatalog["settings.security.pact.issuerUrl"],
    issuerHint: esCatalog["settings.security.pact.issuerHint"],
    signerUrl: esCatalog["settings.security.pact.signerUrl"],
    signerCredential: esCatalog["settings.security.pact.signerCredential"],
    credentialPlaceholder: esCatalog["settings.security.pact.credentialPlaceholder"],
    identitySaved: esCatalog["settings.security.pact.identitySaved"],
    saveIdentity: esCatalog["settings.security.pact.saveIdentity"],
    providers: esCatalog["settings.security.pact.providers"],
    providersHint: esCatalog["settings.security.pact.providersHint"],
    noProviders: esCatalog["settings.security.pact.noProviders"],
    remove: esCatalog["settings.security.pact.remove"],
    providerOrigin: esCatalog["settings.security.pact.providerOrigin"],
    assignedAudience: esCatalog["settings.security.pact.assignedAudience"],
    providerSaved: esCatalog["settings.security.pact.providerSaved"],
    addProvider: esCatalog["settings.security.pact.addProvider"],
    connectedBusinesses: esCatalog["settings.security.pact.connectedBusinesses"],
    noBusinessPermissions: esCatalog["settings.security.pact.noBusinessPermissions"],
    connected: esCatalog["settings.security.pact.connected"],
    expires: esCatalog["settings.security.pact.expires"],
    disconnectConfirm: (name: string) =>
      translate("es-ES", "settings.security.pact.disconnectConfirm", { name }),
    disconnectedLocally: esCatalog["settings.security.pact.disconnectedLocally"],
    disconnect: esCatalog["settings.security.pact.disconnect"],
    knownBusinesses: esCatalog["settings.security.pact.knownBusinesses"],
  },
};
