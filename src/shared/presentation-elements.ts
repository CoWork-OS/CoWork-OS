/**
 * The parts of a slide a person can point at (titles, text boxes, pictures, tables, charts),
 * with where each sits on the slide as fractions of its width and height, so a click on the
 * rendered slide picture finds the part under it.
 */
import type { AnnotationCreateInput } from "./types";

export type SlideElementKind =
  | "title"
  | "text"
  | "picture"
  | "table"
  | "chart"
  | "shape"
  | "group"
  | "object";

export interface SlideElement {
  /** The shape's id on its slide. */
  id: string;
  /** The shape's name in the file ("Title 1", "Picture 3"). */
  name: string;
  kind: SlideElementKind;
  /** The shape's text (or a picture's description), shortened. */
  text?: string;
  /** Left, top, width and height as fractions (0-1) of the slide. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export const SLIDE_ELEMENT_KINDS: ReadonlySet<string> = new Set<SlideElementKind>([
  "title",
  "text",
  "picture",
  "table",
  "chart",
  "shape",
  "group",
  "object",
]);

export const MAX_SLIDE_ELEMENTS = 100;
export const MAX_SLIDE_ELEMENT_TEXT = 160;

const KIND_LABELS: Record<SlideElementKind, string> = {
  title: "Title",
  text: "Text box",
  picture: "Picture",
  table: "Table",
  chart: "Chart",
  shape: "Shape",
  group: "Group",
  object: "Object",
};

/** The element under a point (fractions of the slide): the topmost one, the smallest on a tie. */
export function slideElementAtPoint(
  elements: readonly SlideElement[] | undefined,
  x: number,
  y: number,
): SlideElement | undefined {
  if (!elements) return undefined;
  let found: SlideElement | undefined;
  for (const element of elements) {
    const inside =
      x >= element.x &&
      x <= element.x + element.width &&
      y >= element.y &&
      y <= element.y + element.height;
    if (!inside) continue;
    // Later shapes are drawn on top; a small shape inside a big one is the likelier target.
    if (!found || element.width * element.height <= found.width * found.height * 1.5)
      found = element;
  }
  return found;
}

/** "Title “Q3 results”", "Picture “Team photo”", "Chart". */
export function describeSlideElement(element: SlideElement): string {
  const label = KIND_LABELS[element.kind] ?? "Element";
  const text = element.text?.trim();
  if (!text) return label;
  const short = text.length > 48 ? `${text.slice(0, 47)}…` : text;
  return `${label} “${short}”`;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The annotation for a slide element a person pointed at before asking for a change: the
 * slide and the element are the anchor, and its text is what it had.
 */
export function buildSlidePointerAnnotation(input: {
  taskId: string;
  workspaceId?: string;
  filePath: string;
  slideIndex: number;
  element: SlideElement;
  request: string;
}): AnnotationCreateInput {
  const { element } = input;
  return {
    taskId: input.taskId,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    surfaceType: "artifact",
    surfaceId: input.filePath,
    body: input.request,
    intent: "change",
    targetRef: {
      surfaceType: "artifact",
      filePath: input.filePath,
      fileType: "presentation",
      slideIndex: input.slideIndex,
      elementName: element.name,
      elementKind: element.kind,
      rect: {
        x: round(element.x),
        y: round(element.y),
        width: round(element.width),
        height: round(element.height),
      },
      ...(element.text ? { textQuote: element.text } : {}),
    },
    ...(element.text ? { before: { text: element.text } } : {}),
  };
}
