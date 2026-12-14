/** Only counts and one-based slide numbers cross the local renderer boundary. */
export interface SlidePreviewCheck {
  sha256: string;
  rendered: number;
  textRegions: number;
  blankSlide?: number;
  invisibleText?: number;
}

export function readSlidePreviewCheck(value: unknown): SlidePreviewCheck | undefined {
  if (!value || typeof value !== "object") return;
  const { sha256, rendered, textRegions, blankSlide, invisibleText } = value as SlidePreviewCheck;
  if (
    typeof sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !Number.isInteger(rendered) ||
    rendered < 1 ||
    rendered > 12 ||
    !Number.isInteger(textRegions) ||
    textRegions < 0 ||
    textRegions > rendered * 128 ||
    (invisibleText !== undefined && !textRegions)
  )
    return;
  for (const slide of [blankSlide, invisibleText]) {
    if (slide !== undefined && (!Number.isInteger(slide) || slide < 1 || slide > rendered)) return;
  }
  return {
    sha256,
    rendered,
    textRegions,
    ...(blankSlide ? { blankSlide } : {}),
    ...(invisibleText ? { invisibleText } : {}),
  };
}
