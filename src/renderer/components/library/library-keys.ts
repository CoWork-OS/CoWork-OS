type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** The card an arrow key goes to: the next one in reading order, or the nearest above or below. */
export function neighborOf(boxes: readonly Box[], from: number, key: string): number {
  const here = boxes[from];
  if (!here) return -1;
  if (key === "ArrowLeft") return from - 1;
  if (key === "ArrowRight") return from + 1 < boxes.length ? from + 1 : -1;
  const up = key === "ArrowUp";
  const middle = (here.left + here.right) / 2;
  let nearest = -1;
  let least = Infinity;
  for (const [index, box] of boxes.entries()) {
    const gap = up ? here.top - box.bottom : box.top - here.bottom;
    // Neighbours may touch, and fractions of a pixel can overlap.
    if (index === from || gap < -1) continue;
    const aside = Math.max(0, box.left - middle, middle - box.right);
    const distance = gap * 4 + aside;
    if (distance < least) {
      least = distance;
      nearest = index;
    }
  }
  return nearest;
}
