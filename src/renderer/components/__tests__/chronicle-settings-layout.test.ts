import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const componentPath = fileURLToPath(new URL("../ChronicleSettings.tsx", import.meta.url));
const stylesPath = fileURLToPath(new URL("../settings.css", import.meta.url));

describe("ChronicleSettings form layout", () => {
  it("uses settings-form-grid instead of the undefined settings-grid class", () => {
    const source = readFileSync(componentPath, "utf8");

    expect(source).not.toMatch(/className="settings-grid"/);
    expect(source).toMatch(/className="settings-form-grid two-columns"/);
    expect(source).toMatch(/className="settings-form-grid"/);
  });

  it("stacks each settings-field label above its control inside settings-form-grid", () => {
    const styles = readFileSync(stylesPath, "utf8");

    expect(styles).toMatch(
      /\.settings-form-grid\.two-columns\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(styles).toMatch(
      /\.settings-form-grid\s+\.settings-field\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s,
    );
  });
});
