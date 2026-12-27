import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  region: enCatalog["settings.models.aws.region"],
  credentials: enCatalog["settings.models.aws.credentials"],
  credentialsDescription: enCatalog["settings.models.aws.credentialsDescription"],
  profilePlaceholder: enCatalog["settings.models.aws.profilePlaceholder"],
  accessKeyIdPlaceholder: enCatalog["settings.models.aws.accessKeyIdPlaceholder"],
  secretAccessKeyPlaceholder: enCatalog["settings.models.aws.secretAccessKeyPlaceholder"],
  useDefaultCredentialChain: enCatalog["settings.models.aws.useDefaultCredentialChain"],
};

export const settingsAwsCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    region: esCatalog["settings.models.aws.region"],
    credentials: esCatalog["settings.models.aws.credentials"],
    credentialsDescription: esCatalog["settings.models.aws.credentialsDescription"],
    profilePlaceholder: esCatalog["settings.models.aws.profilePlaceholder"],
    accessKeyIdPlaceholder: esCatalog["settings.models.aws.accessKeyIdPlaceholder"],
    secretAccessKeyPlaceholder: esCatalog["settings.models.aws.secretAccessKeyPlaceholder"],
    useDefaultCredentialChain: esCatalog["settings.models.aws.useDefaultCredentialChain"],
  },
};
