const CREDENTIAL_FIELDS = ["apiKey", "accessToken", "accessKeyId", "profile"] as const;

/**
 * True when any provider in the settings has a stored credential. It looks at every provider
 * entry, custom ones too, so that a new provider can't be forgotten here.
 */
export function hasAnyLlmCredentials(settings: object | null | undefined): boolean {
  return Object.entries(settings ?? {}).some(([name, value]) => {
    if (!value || typeof value !== "object") return false;
    if (name === "customProviders") return Object.values(value).some(hasCredential);
    return hasCredential(value);
  });
}

function hasCredential(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  return CREDENTIAL_FIELDS.some((field) => {
    const value = (entry as Record<string, unknown>)[field];
    return typeof value === "string" && value.trim().length > 0;
  });
}
