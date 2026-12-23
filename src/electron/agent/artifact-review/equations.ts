import { createHash } from "node:crypto";
import type { ArtifactFinding } from "../../../shared/artifact-review";

// Deliberately narrow. Read a self-contained, printed equation such as
// "4 × €36 = €144". Never interpret arbitrary expressions, percentages,
// mixed currencies, abbreviated units or the surrounding prose as numbers.
const amount = "([$€£]?)(\\d{1,9}(?:[.,]\\d{1,2})?)";
const equation = new RegExp(
  "(?:^|[\\r\\n:;(])[^\\S\\r\\n]*" +
    amount +
    "[^\\S\\r\\n]*([×*x+−-])[^\\S\\r\\n]*" +
    amount +
    "[^\\S\\r\\n]*=[^\\S\\r\\n]*" +
    amount +
    "(?=[^\\S\\r\\n]*(?:$|[;\\r\\n)]|[.!?](?:\\s|$)))",
  "gi",
);
function cents(value: string) {
  const [whole, fraction = ""] = value.split(/[,.]/);
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export class WrittenCalculations {
  private inputs = createHash("sha256");
  private checked = 0;
  private first?: ArtifactFinding;
  examine(text: string, at: string) {
    if (!text.includes("=") || this.checked >= 1000) return;
    for (const [, a, x, operator, b, y, c, z] of text.matchAll(equation)) {
      if (this.checked >= 1000) break;
      const multiply = /[×*x]/i.test(operator);
      if (multiply ? !!(a && b) || (a || b) !== c : a !== b || b !== c) continue;
      const left = cents(x),
        right = cents(y);
      if (multiply && (left * right) % 100n !== 0n) continue; // Rounding convention unknown.
      const expected = multiply
        ? (left * right) / 100n
        : operator === "+"
          ? left + right
          : left - right;
      this.inputs.update(JSON.stringify([a, x, operator, b, y, c]));
      this.checked++;
      if (expected !== cents(z)) this.first ??= { code: "equation", at };
    }
  }

  finish(findings: ArtifactFinding[]) {
    if (this.first) findings.unshift(this.first);
    return {
      detail: this.checked
        ? " · " +
          this.checked +
          " written calculation" +
          (this.checked === 1 ? "" : "s") +
          " checked"
        : "",
      arithmeticKey: this.checked ? this.inputs.digest("hex") : undefined,
    };
  }
}
