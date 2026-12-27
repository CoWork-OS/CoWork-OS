import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SupportedLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";
import { PairingCodeDisplay } from "../PairingCodeDisplay";

vi.mock("../../i18n/useLanguage");

describe("PairingCodeDisplay", () => {
  it.each([
    {
      language: "en",
      expiresIn: "Expires in 1:05",
      expired: "Code expired",
      copyToClipboard: "Copy to clipboard",
      copied: "Copied!",
      generateNewCode: "Generate New Code",
      regenerate: "Regenerate",
      generating: "Generating...",
      instructions:
        "Share this code with the user who wants to connect. They should send this code as a message to pair their account.",
    },
    {
      language: "es-ES",
      expiresIn: "Caduca en 1:05",
      expired: "El código ha caducado",
      copyToClipboard: "Copiar al portapapeles",
      copied: "¡Copiado!",
      generateNewCode: "Generar un código nuevo",
      regenerate: "Volver a generar",
      generating: "Generando...",
      instructions:
        "Comparte este código con el usuario que quiera conectarse. Debe enviarlo en un mensaje para emparejar su cuenta.",
    },
  ] satisfies Array<{ language: SupportedLanguage } & Record<string, string>>)(
    "renders pairing copy and the original code in $language",
    ({
      language,
      expiresIn,
      expired,
      copyToClipboard,
      copied,
      generateNewCode,
      regenerate,
      generating,
      instructions,
    }) => {
      vi.mocked(useLanguage).mockReturnValue(language);
      const props = { code: "AB-0123", expiresAt: 0, onRegenerate: vi.fn() };
      const html = renderToStaticMarkup(<PairingCodeDisplay {...props} />);

      expect(html).toContain(`lang="${language}"`);
      expect(html).toContain('class="code-value">AB-0123</div>');
      expect(html).toContain(`aria-label="${copyToClipboard}"`);
      expect(html).toContain(expired);
      expect(html).toContain(generateNewCode);
      expect(html).toContain(instructions);
      expect(renderToStaticMarkup(<PairingCodeDisplay {...props} isRegenerating />)).toContain(
        generating,
      );
      expect(translate(language, "devices.pairing.expiresIn", { time: "1:05" })).toBe(expiresIn);
      expect(translate(language, "devices.pairing.copied")).toBe(copied);
      expect(translate(language, "devices.pairing.regenerate")).toBe(regenerate);
    },
  );
});
