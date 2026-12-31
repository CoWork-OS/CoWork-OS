import { PHONE_SIDE, type PhoneOrientation, type PhonePoint } from "../../../shared/phone-screen";

/** The picture as it is shown, after turning it upright. */
export interface PhoneShape {
  width: number;
  height: number;
  orientation: PhoneOrientation;
}

const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Where on the shown screen a place in the window is. Places beside it count as its edge. */
export function pointIn(
  box: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number,
  clientY: number,
): PhonePoint {
  return [
    unit((clientX - box.left) / (box.width || 1)),
    unit((clientY - box.top) / (box.height || 1)),
  ];
}

/** The same place on the phone as it is held, for a picture that was turned to be read. */
export function onPhone([x, y]: PhonePoint, orientation: PhoneOrientation): PhonePoint {
  if (orientation === 2) return [1 - x, 1 - y];
  if (orientation === 3) return [y, 1 - x];
  if (orientation === 4) return [1 - y, x];
  return [x, y];
}

export function shownShape(
  width: number,
  height: number,
  orientation: PhoneOrientation,
): PhoneShape {
  return orientation >= 3
    ? { width: height, height: width, orientation }
    : { width, height, orientation };
}

/** Sets up the drawing so that the phone's picture comes out upright. */
export function turnUpright(
  context: Pick<CanvasRenderingContext2D, "setTransform">,
  { width, height, orientation }: PhoneShape,
): void {
  if (orientation === 2) context.setTransform(-1, 0, 0, -1, width, height);
  else if (orientation === 3) context.setTransform(0, 1, -1, 0, width, 0);
  else if (orientation === 4) context.setTransform(0, -1, 1, 0, 0, height);
  else context.setTransform(1, 0, 0, 1, 0, 0);
}

/** A picture asked for in steps, so that dragging the panel's edge does not ask at every pixel. */
const SIDE_STEP = 100;
const USUAL_RATIO = 0.46;

/** How many pixels the longer side needs to be sharp in this space. */
export function sideFor(
  space: { width: number; height: number },
  shape: PhoneShape | null,
  pixelRatio: number,
): number {
  const ratio = shape ? shape.width / shape.height : USUAL_RATIO;
  const height = Math.min(space.height, space.width / ratio);
  const side = Math.max(height, height * ratio) * pixelRatio;
  return Math.min(
    PHONE_SIDE.max,
    Math.max(PHONE_SIDE.min, Math.ceil(side / SIDE_STEP) * SIDE_STEP),
  );
}
