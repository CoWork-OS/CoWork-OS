/**
 * The compact tools a live session's realtime model can call, and how each maps onto one
 * `native_app` request. The model can reach `native_app` only through these: it never
 * sees snapshot ids, pids, window ids or element UUIDs. Every request still runs through
 * ToolRegistry.executeTool("native_app", ...), so the tool policy, approvals and journal
 * apply exactly as for a task.
 *
 * Element ids shown to the model are "<view>.<n>": the view number changes with every
 * observation, so an id from an older view is refused instead of hitting another element.
 *
 * `steps` runs several of the single actions in order in one call. Each step is checked,
 * confirmed and run exactly as the single action would be; the runtime stops at the first
 * step that fails.
 */
import { z } from "zod";
import type { LiveToolSpec } from "../adapters/types";
import { TASK_PROPOSAL_LIMITS } from "../../../shared/task-proposals";

export const LIVE_TOOL_NAMES = [
  "observe",
  "steps",
  "press",
  "set_text",
  "type_text",
  "key",
  "click",
  "scroll",
  "drag",
  "open_app",
  "look",
  "start_task",
  "end_session",
] as const;
export type LiveToolName = (typeof LIVE_TOOL_NAMES)[number];

/** macOS virtual key codes for the key names the model may use. */
export const LIVE_KEY_CODES: Readonly<Record<string, number>> = Object.freeze({
  return: 36,
  enter: 76,
  tab: 48,
  space: 49,
  delete: 51,
  forward_delete: 117,
  escape: 53,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
  home: 115,
  end: 119,
  page_up: 116,
  page_down: 121,
  a: 0,
  b: 11,
  c: 8,
  d: 2,
  e: 14,
  f: 3,
  g: 5,
  h: 4,
  i: 34,
  j: 38,
  k: 40,
  l: 37,
  m: 46,
  n: 45,
  o: 31,
  p: 35,
  q: 12,
  r: 15,
  s: 1,
  t: 17,
  u: 32,
  v: 9,
  w: 13,
  x: 7,
  y: 16,
  z: 6,
  "0": 29,
  "1": 18,
  "2": 19,
  "3": 20,
  "4": 21,
  "5": 23,
  "6": 22,
  "7": 26,
  "8": 28,
  "9": 25,
  minus: 27,
  equal: 24,
  comma: 43,
  period: 47,
  slash: 44,
});

const KEY_NAMES = Object.keys(LIVE_KEY_CODES) as [string, ...string[]];
const MODIFIERS = ["command", "shift", "control", "option"] as const;
const ElementId = z
  .string()
  .trim()
  .regex(/^\d{1,6}\.\d{1,4}$/, "Use an element id like 3.7 from the latest view");
const Coordinate = z.number().finite().min(0).max(100_000);
/** The most actions one steps call may run. */
export const MAX_LIVE_STEPS = 40;

/** The label an element shows in the view ("Equals", "7"): unique labels can stand for ids. */
const ElementLabel = z.string().trim().min(1).max(120);
// An element by id, by label, or both (they must then be the same element).
const PressArgs = z
  .object({ token: ElementId.optional(), label: ElementLabel.optional() })
  .strict();
const SetTextArgs = z
  .object({
    token: ElementId.optional(),
    label: ElementLabel.optional(),
    text: z.string().max(10_000),
  })
  .strict();
const TypeTextArgs = z.object({ text: z.string().min(1).max(2000) }).strict();
const KeyArgs = z
  .object({
    name: z.enum(KEY_NAMES),
    modifiers: z.array(z.enum(MODIFIERS)).max(4).optional(),
  })
  .strict();
const ClickArgs = z
  .object({ x: Coordinate, y: Coordinate, double: z.boolean().optional() })
  .strict();
const ScrollArgs = z
  .object({
    x: Coordinate,
    y: Coordinate,
    dx: z.number().int().min(-50).max(50),
    dy: z.number().int().min(-50).max(50),
  })
  .strict();

/** The most points one drag may pass through. */
export const MAX_DRAG_POINTS = 20;
const DragArgs = z
  .object({
    path: z
      .array(z.object({ x: Coordinate, y: Coordinate }).strict())
      .min(2)
      .max(MAX_DRAG_POINTS),
  })
  .strict();

/** One step of `steps`: a single action's name in `action`, with that action's fields. */
const LiveStep = z.discriminatedUnion("action", [
  PressArgs.extend({ action: z.literal("press") }),
  SetTextArgs.extend({ action: z.literal("set_text") }),
  TypeTextArgs.extend({ action: z.literal("type_text") }),
  KeyArgs.extend({ action: z.literal("key") }),
  ClickArgs.extend({ action: z.literal("click") }),
  ScrollArgs.extend({ action: z.literal("scroll") }),
  DragArgs.extend({ action: z.literal("drag") }),
]);
export type LiveStep = z.infer<typeof LiveStep>;

/** press and set_text need their element named, by label or id. */
function namesElement(args: { token?: string; label?: string }): boolean {
  return args.token !== undefined || args.label !== undefined;
}
const NAME_THE_ELEMENT = { message: "Name the element by its label or its id" };
const CheckedStep = LiveStep.refine(
  (step) => (step.action !== "press" && step.action !== "set_text") || namesElement(step),
  NAME_THE_ELEMENT,
);

export const LIVE_TOOL_ARGS = {
  observe: z.object({}).strict(),
  steps: z.object({ steps: z.array(CheckedStep).min(1).max(MAX_LIVE_STEPS) }).strict(),
  press: PressArgs.refine(namesElement, NAME_THE_ELEMENT),
  set_text: SetTextArgs.refine(namesElement, NAME_THE_ELEMENT),
  type_text: TypeTextArgs,
  key: KeyArgs,
  click: ClickArgs,
  scroll: ScrollArgs,
  drag: DragArgs,
  open_app: z
    .object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[^/:\u0000-\u001f]+$/, "Give the app's name as it shows in the Dock"),
    })
    .strict(),
  look: z.object({ question: z.string().trim().min(1).max(500) }).strict(),
  start_task: z
    .object({
      title: z.string().trim().min(1).max(TASK_PROPOSAL_LIMITS.titleMaxChars),
      prompt: z
        .string()
        .trim()
        .min(
          TASK_PROPOSAL_LIMITS.briefMinChars,
          "Write the task out: what to do, where, and what done looks like.",
        )
        .max(4000),
    })
    .strict(),
  end_session: z.object({}).strict(),
} as const satisfies Record<LiveToolName, z.ZodType>;

export type LiveToolCall = {
  [K in LiveToolName]: { name: K; args: z.infer<(typeof LIVE_TOOL_ARGS)[K]> };
}[LiveToolName];

export type LiveActionName =
  | "press"
  | "set_text"
  | "type_text"
  | "key"
  | "click"
  | "scroll"
  | "drag";
export type LiveActionCall = Extract<LiveToolCall, { name: LiveActionName }>;

/** The single action a step stands for. */
export function stepToCall(step: LiveStep): LiveActionCall {
  const { action, ...args } = step;
  return { name: action, args } as LiveActionCall;
}

/**
 * Models often "click" an element by its label. A click with a label or id and no point
 * becomes a press of that element (its args without double), so it is not refused.
 */
function clickByElement(name: string, args: unknown): Record<string, unknown> | null {
  if (name !== "click" || !args || typeof args !== "object") return null;
  const { x, y, double: _double, ...rest } = args as Record<string, unknown>;
  if (x !== undefined || y !== undefined) return null;
  if (rest.label === undefined && rest.token === undefined) return null;
  return rest;
}

function stepsWithNamedClicks(args: unknown): unknown {
  if (!args || typeof args !== "object") return args;
  const steps = (args as { steps?: unknown }).steps;
  if (!Array.isArray(steps)) return args;
  return {
    ...(args as Record<string, unknown>),
    steps: steps.map((step) => {
      if (!step || typeof step !== "object") return step;
      const { action, ...rest } = step as Record<string, unknown>;
      const named = clickByElement(String(action), rest);
      return named ? { action: "press", ...named } : step;
    }),
  };
}

/** Validates a model tool call. Unknown tools and bad arguments are refused here. */
export function parseLiveToolCall(
  requestedName: string,
  args: unknown,
  offered: ReadonlySet<string>,
): { ok: true; call: LiveToolCall } | { ok: false; error: string } {
  let name = requestedName;
  if (!(LIVE_TOOL_NAMES as readonly string[]).includes(name) || !offered.has(name))
    return { ok: false, error: "That tool is not available in this session." };
  // A click that names an element instead of a point is a press of that element.
  const named = clickByElement(name, args);
  if (named) name = "press";
  const schema = LIVE_TOOL_ARGS[name as LiveToolName];
  const parsed = schema.safeParse(
    named ?? (name === "steps" ? stepsWithNamedClicks(args) : args) ?? {},
  );
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    return {
      ok: false,
      error: `Invalid arguments. ${where}${issue?.message ?? "check the tool's parameters"}`.slice(
        0,
        300,
      ),
    };
  }
  return { ok: true, call: { name, args: parsed.data } as LiveToolCall };
}

function spec(
  name: LiveToolName,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): LiveToolSpec {
  return {
    name,
    description,
    parameters: { type: "object", properties, required, additionalProperties: false },
  };
}

const POINT_ITEM = {
  type: "object",
  properties: { x: { type: "number" }, y: { type: "number" } },
  required: ["x", "y"],
  additionalProperties: false,
};

const TOKEN_PARAM = {
  label: {
    type: "string",
    description:
      'The element\'s label exactly as the view shows it, like "Equals" or "7". Use it when no other element has that label.',
  },
  token: {
    type: "string",
    description: "Element id from the latest view, like 3.7, when the label is not unique",
  },
};

/** The tools offered to the model. `look` only when it cannot see frames itself. */
export function buildLiveToolSpecs(options: {
  imageInput: "stream" | "items" | "none";
  /** The session may ask for the person's mouse: offer open_app. */
  openApp?: boolean;
}): LiveToolSpec[] {
  const point = {
    x: { type: "number", description: "Pixels from the left of the latest frame" },
    y: { type: "number", description: "Pixels from the top of the latest frame" },
  };
  const specs: LiveToolSpec[] = [
    spec(
      "observe",
      "Read the app window now: its elements with ids to act on. Call it only when you have no current view or need a newer one.",
    ),
    spec(
      "steps",
      `Run several actions in order in one call: the fastest way to do a request. Each step is one of press, set_text, type_text, key, click, scroll or drag, with that action's fields. Elements are named by label (or id) from the latest view; later steps find the same elements again after earlier steps change the window. Stops at the first step that fails and says what was done. At most ${MAX_LIVE_STEPS} steps.`,
      {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_LIVE_STEPS,
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["press", "set_text", "type_text", "key", "click", "scroll", "drag"],
              },
              ...TOKEN_PARAM,
              text: {
                type: "string",
                description: "set_text: the new full text; type_text: text to type",
              },
              name: { type: "string", enum: KEY_NAMES, description: "key: key name" },
              modifiers: { type: "array", items: { type: "string", enum: [...MODIFIERS] } },
              ...point,
              double: { type: "boolean", description: "click: double-click" },
              dx: { type: "integer", description: "scroll: horizontal lines" },
              dy: { type: "integer", description: "scroll: vertical lines" },
              path: {
                type: "array",
                description: "drag: points of the latest frame, from start to end",
                items: POINT_ITEM,
              },
            },
            required: ["action"],
            additionalProperties: false,
          },
        },
      },
      ["steps"],
    ),
    spec(
      "press",
      "Press a button, link, menu item, checkbox or tab, by label or element id.",
      TOKEN_PARAM,
    ),
    spec(
      "set_text",
      "Replace the whole text of an editable field, by label or element id.",
      { ...TOKEN_PARAM, text: { type: "string", description: "The new full text" } },
      ["text"],
    ),
    spec(
      "type_text",
      "Type text into the focused field, as if typed on the keyboard.",
      { text: { type: "string", description: "Text to type" } },
      ["text"],
    ),
    spec(
      "key",
      "Press one key, optionally with modifiers, in the app.",
      {
        name: { type: "string", enum: KEY_NAMES, description: "Key name" },
        modifiers: { type: "array", items: { type: "string", enum: [...MODIFIERS] } },
      },
      ["name"],
    ),
    spec(
      "click",
      "Click a point of the window when no element id fits. Coordinates are pixels of the latest frame.",
      { ...point, double: { type: "boolean", description: "Double-click" } },
      ["x", "y"],
    ),
    spec(
      "drag",
      `Press at the first point, move through the others and release at the last: to draw, move or resize. Points are pixels of the latest frame, at most ${MAX_DRAG_POINTS}.`,
      {
        path: {
          type: "array",
          minItems: 2,
          maxItems: MAX_DRAG_POINTS,
          items: POINT_ITEM,
          description: "Points of the latest frame, from start to end",
        },
      },
      ["path"],
    ),
    spec(
      "scroll",
      "Scroll at a point of the window. dy > 0 scrolls down, dx > 0 scrolls right, in lines.",
      {
        ...point,
        dx: { type: "integer", description: "Horizontal lines" },
        dy: { type: "integer", description: "Vertical lines" },
      },
      ["x", "y", "dx", "dy"],
    ),
  ];
  if (options.openApp)
    specs.push(
      spec(
        "open_app",
        "Bring another app to the front and work in it from now on, for requests that span apps (for example: put this recipe's ingredients in Reminders). Uses the person's mouse and keyboard, which they are asked for once. Name the app as it shows in the Dock.",
        { name: { type: "string", description: "The app's name, such as Reminders or Safari" } },
        ["name"],
      ),
    );
  if (options.imageInput === "none")
    specs.push(
      spec(
        "look",
        "Ask what the window currently shows, when you need to see it.",
        { question: { type: "string", description: "What to look for" } },
        ["question"],
      ),
    );
  specs.push(
    spec(
      "start_task",
      "Suggest a separate CoWork OS task for bigger work. The person reads it in CoWork OS and starts it there if they want it.",
      {
        title: { type: "string", description: "Short title, at most 60 characters" },
        prompt: {
          type: "string",
          description:
            "The task written out (at least 80 characters): what to do, where, and what done looks like",
        },
      },
      ["title", "prompt"],
    ),
    spec("end_session", "End this live session when the person is done."),
  );
  return specs;
}

// ---- The current view of the window ----

const AxRow = z
  .object({
    token: z.string().min(1).max(64),
    role: z.string().max(128).optional(),
    title: z.string().max(4000).optional(),
    description: z.string().max(4000).optional(),
    identifier: z.string().max(4000).optional(),
    value: z.string().max(20_000).optional(),
    enabled: z.boolean().optional(),
    secure: z.boolean().optional(),
    canSetValue: z.boolean().optional(),
    /** The app's focused element when the window was read. */
    focused: z.boolean().optional(),
    frame: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
        w: z.number().finite(),
        h: z.number().finite(),
      })
      .optional(),
  })
  .passthrough();
export type LiveAxRow = z.infer<typeof AxRow>;

const ViewResult = z
  .object({
    snapshotId: z.string().uuid(),
    pid: z.number().int().positive().optional(),
    windowId: z.number().int().positive().optional(),
    windowTitle: z.string().max(4000).optional(),
    elements: z.array(z.unknown()).max(2000),
    truncated: z.boolean().optional(),
  })
  .passthrough();

/** Roles worth listing even without a label. */
const INTERACTIVE_ROLES = new Set([
  "AXButton",
  "AXTextField",
  "AXTextArea",
  "AXSearchField",
  "AXComboBox",
  "AXCheckBox",
  "AXRadioButton",
  "AXPopUpButton",
  "AXMenuButton",
  "AXMenuItem",
  "AXLink",
  "AXSlider",
  "AXTab",
  "AXIncrementor",
  "AXDisclosureTriangle",
  "AXCell",
]);
/** Never listed: the window itself (its title is the view's `window`) and split bars. */
const UNLISTED_ROLES = new Set(["AXWindow", "AXSplitter"]);
/** Text roles whose label is their text. */
const TEXT_ROLES = new Set(["AXStaticText", "AXHeading"]);
/** Actions that do not make an element worth acting on. */
const PASSIVE_ACTIONS = new Set([
  "AXRaise",
  "AXShowMenu",
  "AXScrollToVisible",
  "AXScrollLeftByPage",
  "AXScrollRightByPage",
  "AXScrollUpByPage",
  "AXScrollDownByPage",
]);
export const MAX_LISTED_ELEMENTS = 80;
const LABEL_CHARS = 80;
const VALUE_CHARS = 120;

function clean(text: string | undefined, max: number): string {
  if (!text) return "";
  const flat = text
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * The actions of a row a press could use, or undefined when the helper did not list them.
 * Custom actions ("Name:…") and passive ones (raise, show menu, scroll by page) don't count.
 */
function usableActions(row: LiveAxRow): string[] | undefined {
  const actions = (row as { actions?: unknown }).actions;
  if (!Array.isArray(actions)) return undefined;
  return actions.filter(
    (action): action is string =>
      typeof action === "string" && !action.startsWith("Name:") && !PASSIVE_ACTIONS.has(action),
  );
}

/**
 * Whether the compact view lists a row: anything with text, something to do or something to
 * fill. Layout containers (groups, split groups, scroll areas, toolbars) and the window are
 * left out. Without an action list from the helper, labelled rows are kept as before.
 */
function listable(row: LiveAxRow, label: string, value: string): boolean {
  const role = row.role ?? "";
  if (UNLISTED_ROLES.has(role)) return false;
  if (value || INTERACTIVE_ROLES.has(role)) return true;
  const actions = usableActions(row);
  if (actions === undefined) return Boolean(label);
  return actions.length > 0 || row.canSetValue === true || (TEXT_ROLES.has(role) && Boolean(label));
}

function labelKey(text: string | undefined): string {
  return clean(text, LABEL_CHARS).toLowerCase();
}

export interface LiveViewEntry {
  id: string;
  row: LiveAxRow;
}

export type LiveElementLookup = { ok: true; row: LiveAxRow } | { ok: false; error: string };

/** The latest observed view: snapshot id (kept internal) and element ids for the model. */
export class LiveView {
  private generation = 0;
  private snapshotId?: string;
  private takenAt = 0;
  private windowTitleText = "";
  private truncated = false;
  private entries = new Map<string, LiveAxRow>();
  private order: string[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  get current(): { snapshotId: string; takenAt: number; view: number } | undefined {
    return this.snapshotId
      ? { snapshotId: this.snapshotId, takenAt: this.takenAt, view: this.generation }
      : undefined;
  }

  get windowTitle(): string {
    return this.windowTitleText;
  }

  /** Forgets the snapshot (consumed by an action whose readback failed). */
  invalidate(): void {
    this.snapshotId = undefined;
  }

  /** Takes a native_app observe (or post-action) result. Returns false when it has none. */
  apply(result: unknown): boolean {
    const parsed = ViewResult.safeParse(result);
    if (!parsed.success) {
      this.snapshotId = undefined;
      return false;
    }
    this.generation += 1;
    this.snapshotId = parsed.data.snapshotId;
    this.takenAt = this.now();
    this.windowTitleText = clean(parsed.data.windowTitle, 200);
    this.truncated = parsed.data.truncated === true;
    this.entries = new Map();
    this.order = [];
    let n = 0;
    for (const raw of parsed.data.elements) {
      const row = AxRow.safeParse(raw);
      if (!row.success) continue;
      n += 1;
      const id = `${this.generation}.${n}`;
      this.entries.set(id, row.data);
      this.order.push(id);
    }
    return true;
  }

  lookup(id: string): LiveElementLookup {
    const [view] = id.split(".");
    if (Number(view) !== this.generation || !this.snapshotId)
      return {
        ok: false,
        error: "That element id is from an older view. Use ids from the latest result.",
      };
    const row = this.entries.get(id);
    if (!row) return { ok: false, error: "No element has that id in the latest view." };
    return { ok: true, row };
  }

  /**
   * The id of the element named by id, by label, or both. A label matches the label the view
   * shows (or the element's title, description or identifier), ignoring case and spacing, and
   * must name exactly one listed element.
   */
  idFor(target: {
    token?: string;
    label?: string;
  }): { ok: true; id: string } | { ok: false; error: string } {
    const byLabel = target.label === undefined ? undefined : this.idForLabel(target.label);
    if (byLabel && !byLabel.ok) return byLabel;
    if (target.token !== undefined) {
      if (byLabel && byLabel.id !== target.token)
        return { ok: false, error: "That id and label are different elements. Name one element." };
      return { ok: true, id: target.token };
    }
    if (byLabel) return byLabel;
    return { ok: false, error: "Name the element by its label or its id." };
  }

  private idForLabel(label: string): { ok: true; id: string } | { ok: false; error: string } {
    if (!this.snapshotId) return { ok: false, error: "There is no current view. Call observe." };
    const key = labelKey(label);
    if (!key) return { ok: false, error: "Name the element by its label or its id." };
    const ids: string[] = [];
    for (const id of this.order) {
      const row = this.entries.get(id) as LiveAxRow;
      const shown = clean(row.title || row.description || row.identifier, LABEL_CHARS);
      const value = row.secure ? "" : clean(row.value, VALUE_CHARS);
      if (!listable(row, shown, value)) continue;
      const names = [shown, row.title, row.description, row.identifier].map(labelKey);
      if (names.includes(key)) ids.push(id);
    }
    if (ids.length === 1) return { ok: true, id: ids[0] as string };
    if (ids.length === 0)
      return {
        ok: false,
        error: `No element is labelled "${clean(label, 60)}" in the latest view.`,
      };
    return {
      ok: false,
      error: `Several elements are labelled "${clean(label, 60)}" (${ids.slice(0, 6).join(", ")}). Use an id.`,
    };
  }

  /** The smallest listed element whose frame contains this screen point. */
  rowAtScreenPoint(x: number, y: number): LiveAxRow | undefined {
    let best: LiveAxRow | undefined;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const row of this.entries.values()) {
      const f = row.frame;
      if (!f || f.w <= 0 || f.h <= 0) continue;
      if (x < f.x || y < f.y || x >= f.x + f.w || y >= f.y + f.h) continue;
      const area = f.w * f.h;
      if (area < bestArea) {
        best = row;
        bestArea = area;
      }
    }
    return best;
  }

  /** The current view's rows by id: steps resolve their ids in it after later views. */
  rows(): ReadonlyMap<string, LiveAxRow> {
    return new Map(this.entries);
  }

  /** Rows with the same role, title, description and identifier as this one. */
  matching(row: LiveAxRow): LiveAxRow[] {
    const same = (a?: string, b?: string) => (a ?? "") === (b ?? "");
    return [...this.entries.values()].filter(
      (candidate) =>
        same(candidate.role, row.role) &&
        same(candidate.title, row.title) &&
        same(candidate.description, row.description) &&
        same(candidate.identifier, row.identifier),
    );
  }

  /** The element that had the app's focus when the window was read, if it was listed. */
  focusedRow(): LiveAxRow | undefined {
    for (const row of this.entries.values()) if (row.focused === true) return row;
    return undefined;
  }

  /** Labels of text-entry elements, for telling a message composer. */
  fieldLabels(): string[] {
    const labels: string[] = [];
    for (const row of this.entries.values()) {
      if (!row.role || !/Text|Search|Combo/.test(row.role)) continue;
      const label = [row.title, row.description, row.identifier].filter(Boolean).join(" ");
      if (label) labels.push(label.slice(0, 200));
    }
    return labels.slice(0, 40);
  }

  /** Compact element lines for the model: "3.7 button "Send"" and so on. */
  summary(): { view: number; window: string; elements: string[]; more: number } {
    const lines: string[] = [];
    let skipped = 0;
    for (const id of this.order) {
      const row = this.entries.get(id) as LiveAxRow;
      const role = row.role ?? "";
      const label = clean(row.title || row.description || row.identifier, LABEL_CHARS);
      const value = row.secure ? "" : clean(row.value, VALUE_CHARS);
      if (!listable(row, label, value)) continue;
      if (lines.length >= MAX_LISTED_ELEMENTS) {
        skipped += 1;
        continue;
      }
      const flags = [
        row.enabled === false ? "disabled" : "",
        row.secure ? "secure" : "",
        row.canSetValue ? "editable" : "",
        row.focused === true ? "focused" : "",
      ].filter(Boolean);
      let line = `${id} ${role.replace(/^AX/, "").toLowerCase() || "element"}`;
      if (label) line += ` "${label}"`;
      if (value) line += ` = "${value}"`;
      if (flags.length) line += ` (${flags.join(", ")})`;
      lines.push(line);
    }
    return {
      view: this.generation,
      window: this.windowTitleText,
      elements: lines,
      more: skipped + (this.truncated ? 1 : 0),
    };
  }
}

// ---- native_app requests ----

export interface LiveTarget {
  pid: number;
  windowId: number;
}

export type NativeAppRequest = Record<string, unknown> & { action: string };

/** Where an action lands: an element, a window point, or a path of window points. */
export interface LiveResolvedPoints {
  row?: LiveAxRow;
  point?: { x: number; y: number };
  path?: { x: number; y: number }[];
}

/** The native_app request for a mutating call, given the current snapshot. */
export function buildNativeAppAction(
  call: Extract<LiveToolCall, { name: LiveActionName }>,
  target: LiveTarget,
  snapshotId: string,
  resolved: LiveResolvedPoints,
): NativeAppRequest {
  const base = { pid: target.pid, windowId: target.windowId, snapshotId };
  switch (call.name) {
    case "press":
      return { action: "press", ...base, token: resolved.row?.token };
    case "set_text":
      return {
        action: "set_value",
        ...base,
        token: resolved.row?.token,
        expectedValue: resolved.row?.value ?? "",
        value: call.args.text,
      };
    case "type_text":
      return { action: "type_text", ...base, text: call.args.text };
    case "key":
      return {
        action: "keypress",
        ...base,
        keyCode: LIVE_KEY_CODES[call.args.name],
        ...(call.args.modifiers?.length ? { modifiers: [...new Set(call.args.modifiers)] } : {}),
      };
    case "click":
      return {
        action: call.args.double ? "double_click" : "click",
        ...base,
        x: resolved.point?.x,
        y: resolved.point?.y,
      };
    case "scroll":
      return {
        action: "scroll",
        ...base,
        x: resolved.point?.x,
        y: resolved.point?.y,
        // Quartz wheel deltas are positive toward the top and left; the model's dx/dy are
        // positive toward the bottom and right.
        scrollX: -call.args.dx,
        scrollY: -call.args.dy,
      };
    case "drag":
      return { action: "drag", ...base, path: resolved.path ?? [] };
  }
}

/** A window's top-left corner on screen, in points. */
export interface LiveWindowOrigin {
  x: number;
  y: number;
}

function onScreen(origin: LiveWindowOrigin, point: { x: number; y: number }) {
  return { x: origin.x + point.x, y: origin.y + point.y };
}

/** The centre of an element's frame on screen, when it has one. */
export function rowCentre(row: LiveAxRow | undefined): { x: number; y: number } | undefined {
  const frame = row?.frame;
  if (!frame || !(frame.w > 0) || !(frame.h > 0)) return undefined;
  return { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
}

/**
 * The real-pointer request for an action, when it has one: clicks, scrolls and drags at their
 * screen points, and a press as a click at the element's centre. Undefined for anything else.
 */
export function buildPointerAction(
  call: Extract<LiveToolCall, { name: LiveActionName }>,
  origin: LiveWindowOrigin,
  resolved: LiveResolvedPoints,
): NativeAppRequest | undefined {
  switch (call.name) {
    case "press": {
      const centre = rowCentre(resolved.row);
      return centre ? { action: "pointer_click", ...centre } : undefined;
    }
    case "click":
      if (!resolved.point) return undefined;
      return {
        action: "pointer_click",
        ...onScreen(origin, resolved.point),
        ...(call.args.double ? { double: true } : {}),
      };
    case "scroll":
      if (!resolved.point) return undefined;
      return {
        action: "pointer_scroll",
        ...onScreen(origin, resolved.point),
        scrollX: -call.args.dx,
        scrollY: -call.args.dy,
      };
    case "drag":
      if (!resolved.path || resolved.path.length < 2) return undefined;
      return { action: "pointer_drag", path: resolved.path.map((p) => onScreen(origin, p)) };
    default:
      return undefined;
  }
}

export interface LiveToolError {
  message: string;
  outcomeUnknown: boolean;
}

/** Turns a native_app failure (policy denial included) into a short message for the model. */
export function describeNativeAppError(error: unknown): LiveToolError {
  const raw =
    error instanceof Error ? error.message : typeof error === "string" ? error : "Action failed";
  const code =
    error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
  const outcomeUnknown = code === "outcome_unknown" || /outcome[_ ]unknown/i.test(raw);
  const message = clean(raw, 300) || "Action failed";
  if (outcomeUnknown)
    return {
      outcomeUnknown,
      message:
        "The outcome is unknown. Stop: do not repeat or work around this action. Call observe and tell the person what you see.",
    };
  return { outcomeUnknown, message };
}
