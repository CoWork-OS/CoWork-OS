export type Rgb = [number, number, number];

export function toRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export function toHex(rgb: Rgb): string {
  return `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

/** `share` of `over`, the rest of `under`. */
export function mix(over: string, under: string, share: number): string {
  const [a, b] = [toRgb(over), toRgb(under)];
  return toHex(a.map((part, i) => part * share + b[i] * (1 - share)) as Rgb);
}

export function withAlpha(hex: string, alpha: number): string {
  return `rgba(${toRgb(hex).join(", ")}, ${alpha})`;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Moves a color towards black or white until it can be read on every one of `surfaces`. */
export function readable(color: string, surfaces: string[], ratio: number): string {
  const worst = (candidate: string) => Math.min(...surfaces.map((on) => contrast(candidate, on)));
  if (worst(color) >= ratio) return color;
  const end = worst("#ffffff") > worst("#000000") ? "#ffffff" : "#000000";
  for (let share = 0.05; share < 1; share += 0.05) {
    const candidate = mix(end, color, share);
    if (worst(candidate) >= ratio) return candidate;
  }
  return end;
}
