/**
 * Euro bill calculator. All outputs are integer cents, ordered by seat number.
 * splitBill("0,02", 3) returns two cents split into [1, 1, 0].
 */
export function splitBill(amount: string, people: number) {
  // Accept one decimal separator and no grouping. Never round a fractional cent.
  const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(amount.trim());
  if (!parts)
    return { error: "Enter euros with up to two decimals, like 42.50 or 42,50." } as const;

  const cents = Number(parts[1] + (parts[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 99_999_999) {
    return { error: "Use a bill between €0.01 and €999999.99." } as const;
  }
  if (!Number.isInteger(people) || people < 1 || people > 12) {
    return { error: "Choose a group of 1 to 12 people." } as const;
  }
  const base = Math.floor(cents / people);
  const extra = cents % people;
  const shares = Array.from({ length: people }, (_, seat) => base + (seat < extra ? 1 : 0));
  return { cents, extra, shares } as const;
}
