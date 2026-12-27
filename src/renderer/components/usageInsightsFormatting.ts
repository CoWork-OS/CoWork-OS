import { translate } from "../i18n/catalog";
import type { SupportedLanguage } from "../i18n";

export function formatUsageCount(count: number): string {
  return `${count}×`;
}

export function formatUsageTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatUsageCost(n: number): string {
  if (n <= 0) return "$0";
  if (n >= 0.1) return `$${n.toFixed(2)}`;
  if (n >= 0.001) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(4)}`;
}

// Roughly the word count of Moby-Dick (~210k words — ~270k tokens).
const MOBY_DICK_TOKENS = 270_000;

function getBookComparisons(language: SupportedLanguage): Array<{ name: string; tokens: number }> {
  return [
    {
      name: translate(language, "settings.usageInsights.formatting.bookMobyDick"),
      tokens: MOBY_DICK_TOKENS,
    },
    {
      name: translate(language, "settings.usageInsights.formatting.bookHarryPotter"),
      tokens: 1_400_000,
    },
    {
      name: translate(language, "settings.usageInsights.formatting.bookLordOfTheRings"),
      tokens: 620_000,
    },
    {
      name: translate(language, "settings.usageInsights.formatting.bookWarAndPeace"),
      tokens: 780_000,
    },
    {
      name: translate(language, "settings.usageInsights.formatting.bookShakespeare"),
      tokens: 1_100_000,
    },
  ];
}

function describeBookMultiple(
  multiple: number,
  bookName: string,
  language: SupportedLanguage,
): string {
  const rounded = multiple >= 10 ? Math.round(multiple) : Math.round(multiple * 10) / 10;
  if (rounded === 1) {
    return translate(language, "settings.usageInsights.formatting.aboutAsMany", { bookName });
  }
  if (multiple > 1) {
    const rendered = rounded >= 10 ? String(Math.round(rounded)) : rounded.toFixed(1);
    return translate(language, "settings.usageInsights.formatting.timesAsMany", {
      rendered,
      bookName,
    });
  }
  const percent = Math.round(multiple * 100);
  if (percent < 1) {
    return translate(language, "settings.usageInsights.formatting.underOnePercent", {
      bookName,
    });
  }
  return translate(language, "settings.usageInsights.formatting.aboutPercent", {
    percent,
    bookName,
  });
}

export function pickBookComparison(
  totalTokens: number,
  language: SupportedLanguage = "en",
): string | null {
  if (totalTokens <= 0) return null;
  const BOOK_COMPARISONS = getBookComparisons(language);
  // Pick the book whose multiple lands closest to an impressive-but-readable number.
  let best: { name: string; multiple: number } | null = null;
  for (const book of BOOK_COMPARISONS) {
    const multiple = totalTokens / book.tokens;
    if (multiple < 0.1) continue;
    if (!best || Math.abs(Math.log10(multiple) - 0.7) < Math.abs(Math.log10(best.multiple) - 0.7)) {
      best = { name: book.name, multiple };
    }
  }
  if (!best) {
    const moby = BOOK_COMPARISONS[0];
    best = { name: moby.name, multiple: totalTokens / MOBY_DICK_TOKENS };
  }
  return describeBookMultiple(best.multiple, best.name, language);
}

/** A missing verified denominator must leave a gap even when other units completed. */
export function usageLineValue(
  row: { tokensPerAwu: number | null; costPerVerifiedAwu?: number | null },
  metric: "tokens" | "cost",
): number | null {
  return metric === "tokens" ? row.tokensPerAwu : (row.costPerVerifiedAwu ?? null);
}
