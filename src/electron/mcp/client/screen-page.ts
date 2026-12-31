import {
  CONNECTOR_SCREEN_LIMITS,
  isConnectorScreenMimeType,
  readScreenPageMeta,
  type ConnectorScreenPageMeta,
} from "../../../shared/connector-screens";
import type { MCPResource, MCPResourceReadResult } from "../types";

export interface ConnectorScreenPage {
  html: string;
  meta: ConnectorScreenPageMeta;
}

/**
 * The page in a `resources/read` answer. The declared needs come from the page itself, or from
 * the resource's list entry when the page gives none.
 */
export function screenPageFromResource(
  result: MCPResourceReadResult | undefined,
  uri: string,
  listed: readonly MCPResource[] = [],
): ConnectorScreenPage {
  const contents = Array.isArray(result?.contents) ? result.contents : [];
  const page = contents.find(
    (entry) => entry?.uri === uri && isConnectorScreenMimeType(entry.mimeType),
  );
  if (!page) throw new Error("The connector has no screen at this address.");
  const text =
    typeof page.text === "string"
      ? page.text
      : typeof page.blob === "string" &&
          page.blob.length <= Math.ceil((CONNECTOR_SCREEN_LIMITS.pageBytes * 4) / 3) + 4
        ? Buffer.from(page.blob, "base64").toString("utf8")
        : "";
  if (!text.trim()) throw new Error("The connector's screen is empty or too large.");
  if (Buffer.byteLength(text, "utf8") > CONNECTOR_SCREEN_LIMITS.pageBytes) {
    throw new Error("The connector's screen is too large.");
  }
  const own = page._meta?.ui ? page._meta : undefined;
  return {
    html: text,
    meta: readScreenPageMeta(own ?? listed.find((entry) => entry.uri === uri)?._meta),
  };
}
