/**
 * The Studio tools every agent of a crew gets, whatever program it runs in: CoWork's own agent
 * through the tool registry, Claude Code and added agents over a loopback MCP connection, and
 * programs on servers through the `studio` command. All of them end in one place,
 * `CrewPort.call`, which knows the agent by its seat and never by what the call says.
 */
import { STUDIO_LIMITS, type StudioProjectKind } from "../../shared/studio";

export const STUDIO_TOOL_NAMES = [
  "studio_status",
  "studio_inbox",
  "studio_send",
  "studio_wait",
  "studio_claim",
  "studio_release",
  "studio_item_update",
  "studio_shot_update",
  "studio_submit",
  "studio_job_start",
  "studio_job_status",
  "studio_job_stop",
] as const;

export type StudioToolName = (typeof STUDIO_TOOL_NAMES)[number];

/** Tools that change nothing and may run beside others. */
export const STUDIO_READ_TOOLS: readonly StudioToolName[] = ["studio_status", "studio_job_status"];

export interface StudioToolDefinition {
  name: StudioToolName;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export function isStudioToolName(name: string): name is StudioToolName {
  return (STUDIO_TOOL_NAMES as readonly string[]).includes(name);
}

const text = (description: string) => ({ type: "string", description });

export const STUDIO_TOOLS: readonly StudioToolDefinition[] = [
  {
    name: "studio_status",
    description:
      "Shows the film you work on: its brief, the shots with the frames counted on disk, the other agents and what they do, who holds which shot or file, render jobs, and how many messages wait for you. Use it at the start of a turn and before you begin a shot. For full notes supply the item code or output ID.",
    inputSchema: {
      type: "object",
      properties: {
        item: text("Work item code for the complete assignment."),
        output: text("Submission ID for the exact version and complete feedback."),
      },
    },
  },
  {
    name: "studio_inbox",
    description:
      "Reads the messages for you that you have not read yet, from the director and the other agents, and marks them as read. Use it at the start of a turn, between longer steps and right before you end your turn.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "studio_send",
    description:
      "Sends a message to other agents of the crew or to the director. Use it to hand over work, ask for something, report a result or warn about a problem. Name the shot, the files, what you need and why. When a program you started asks for the director's permission or an answer, send the director its exact words; never answer it yourself. Do not send thanks or confirmations.",
    inputSchema: {
      type: "object",
      properties: {
        to: {
          type: "array",
          items: { type: "string" },
          description:
            'Handles without @, such as ["light"]. "director" is the person, "all" is every agent.',
        },
        body: text(`The message, up to ${STUDIO_LIMITS.message} characters.`),
        shot: text("Code of the shot it is about, such as s3. Optional."),
      },
      required: ["to", "body"],
    },
  },
  {
    name: "studio_wait",
    description: `Waits until a message for you arrives, up to ${STUDIO_LIMITS.waitSeconds} seconds, and returns it. Use it only when you cannot go on without an answer.`,
    inputSchema: {
      type: "object",
      properties: {
        seconds: {
          type: "integer",
          minimum: 5,
          maximum: STUDIO_LIMITS.waitSeconds,
          description: "How long to wait.",
        },
      },
      required: ["seconds"],
    },
  },
  {
    name: "studio_claim",
    description:
      'Reserves a shot, a file or this computer\'s graphics card, so that no other agent works on it at the same time. Claim before you change a shared file or start a render. Targets: "shot:s3", "path:src/scene.py" (relative to the film\'s folder), "mac-gpu" (needed for any heavy local job such as Blender). If someone else holds it, you are told who.',
    inputSchema: {
      type: "object",
      properties: {
        target: text("What to reserve."),
        note: text("What you do with it, in a few words."),
        minutes: {
          type: "integer",
          minimum: 5,
          maximum: STUDIO_LIMITS.claimMinutes,
          description: "How long you need it. Claim it again to keep it longer. Default 60.",
        },
      },
      required: ["target"],
    },
  },
  {
    name: "studio_release",
    description: "Gives back something you reserved with studio_claim, as soon as you are done.",
    inputSchema: {
      type: "object",
      properties: { target: text("What you reserved.") },
      required: ["target"],
    },
  },
  {
    name: "studio_item_update",
    description:
      "Add a work item with a title or update your own item by its stable code. The owner sees work items under To-dos. An unassigned item becomes yours. New work is todo until you set it to working. Ask the owner to mark it done.",
    inputSchema: {
      type: "object",
      properties: {
        code: text("A short lowercase code, e.g. draft-1."),
        revision: {
          type: "integer",
          minimum: 1,
          description:
            "Required for every change to existing work, including status. Read studio_status with item first. Omit for new work.",
        },
        title: text("Title. Required for new work."),
        notes: text("Context, decisions and remaining work."),
        status: { type: "string", enum: ["todo", "working", "review"] },
      },
      required: ["code"],
    },
  },
  {
    name: "studio_shot_update",
    description:
      "Changes a shot of the film, or adds one: its title, notes, frame range, folder of finished frames or status. Set the status to review when the director should look. Only the director approves a shot.",
    inputSchema: {
      type: "object",
      properties: {
        shot: text("Code of the shot, such as s3. A new code adds a shot."),
        title: text("What happens in it, in a few words."),
        notes: text("Camera, light, decisions, open problems."),
        first_frame: { type: "integer", minimum: 0 },
        last_frame: { type: "integer", minimum: 0 },
        frames_dir: text("Folder of the finished frames, relative to the film's folder."),
        status: { type: "string", enum: ["todo", "working", "review"] },
        mine: { type: "boolean", description: "True makes you the agent responsible for it." },
      },
      required: ["shot"],
    },
  },
  {
    name: "studio_submit",
    description:
      "Puts a finished video or picture in front of the director for review. Use it for a cut, a test render or a before-and-after sheet. Say what changed, what is still rough and what you could not check.",
    inputSchema: {
      type: "object",
      properties: {
        path: text("The file, relative to the film's folder."),
        label: text("Short name, such as 'Shot 3, second light test'."),
        item: text("For a project document, name its work item instead of a shot."),
        revision: {
          type: "integer",
          minimum: 1,
          description:
            "Required with item. Use its current revision from studio_status or the latest studio_item_update response. Omit without item.",
        },
        shot: text("Code of the shot it belongs to. Optional."),
        note: text("What changed, what is rough, what was not checked."),
      },
      required: ["path", "label"],
    },
  },
  {
    name: "studio_job_start",
    description:
      "Starts a long job, such as a render or a simulation, on a GPU machine the director opened to the crew. It goes on when you stop. Sends the film's code and the named files first and, when you name the frames, CoWork OS counts them, copies them back and compares them. Only numbered pictures in frames_dir come back; volumes, tables and other files stay on the machine. Try one frame before the whole shot.",
    inputSchema: {
      type: "object",
      properties: {
        machine: text("Name of the machine as studio_status shows it."),
        name: text("Short name of the job, such as 'render s3'."),
        command: text(
          "Shell command, run in the film's folder on the machine. It must stay in the foreground until the work is over, and skip frames that are already finished.",
        ),
        upload: {
          type: "array",
          items: { type: "string" },
          description:
            "Other files and folders to send first, such as .blend files, textures and models, relative to the film's folder.",
        },
        send_code: {
          type: "boolean",
          description:
            "Send the film's changed scripts and settings first. Default true. If the film has too many of them, set it to false and name the files in upload.",
        },
        gpus: {
          type: "array",
          items: { type: "integer", minimum: 0, maximum: 63 },
          description: "Numbers of the cards to use. Empty uses all.",
        },
        shot: text("Code of the shot. Optional."),
        frames_dir: text("Folder the frames are written to, relative to the film's folder."),
        first_frame: { type: "integer", minimum: 0 },
        last_frame: { type: "integer", minimum: 0 },
        hours: {
          type: "number",
          minimum: 0.1,
          maximum: STUDIO_LIMITS.jobHours,
          description: "Time limit. Default 8.",
        },
      },
      required: ["machine", "name", "command"],
    },
  },
  {
    name: "studio_job_status",
    description:
      "Shows a render job: its state, finished and missing frames, how much of it is back on the director's computer, and the end of its log.",
    inputSchema: {
      type: "object",
      properties: { job: text("Name or id of the job. Empty lists the jobs of the film.") },
    },
  },
  {
    name: "studio_job_stop",
    description: "Stops a render job of this film that an agent of the crew started.",
    inputSchema: {
      type: "object",
      properties: { job: text("Name or id of the job.") },
      required: ["job"],
    },
  },
];

const PROJECT_DESCRIPTIONS: Partial<Record<StudioToolName, string>> = {
  studio_status:
    "Read the project brief, work items, recent submissions, review feedback, messages waiting for you, agent roles, claims and machine jobs. For full details supply one item code or output ID.",
  studio_inbox: "Read and acknowledge waiting messages from the owner and other agents.",
  studio_send:
    'Send a targeted handover with the item code, files, the reason, results and open questions. Use "director" for the human project owner. When a program you started asks for the owner\'s permission or an answer, send its exact words to "director"; never answer it yourself.',
  studio_claim:
    'Reserve a work item ("item:draft-1"), project file ("path:notes.md") or the local graphics card ("mac-gpu") before work. Respect other agents’ reservations.',
  studio_submit:
    "Submit a finished project file for human review. Use a document, data file, source file, image or sound file of at most 64 MiB. Give each new version a distinct name.",
  studio_job_start:
    "Start a foreground command in the project folder on an authorized Linux machine. Only files and folders listed in upload are sent. Jobs continue after your turn.",
  studio_job_status: "List project jobs or inspect a job and the end of its log.",
  studio_job_stop: "Stop a job you started on an authorized machine.",
};
const FILM_ONLY_FIELDS = new Set(["shot", "first_frame", "last_frame", "frames_dir", "send_code"]);
const PROJECT_TOOLS = STUDIO_TOOLS.filter((tool) => tool.name !== "studio_shot_update").map(
  (tool): StudioToolDefinition => {
    const properties = Object.fromEntries(
      Object.entries(tool.inputSchema.properties).filter(([field]) => !FILM_ONLY_FIELDS.has(field)),
    );
    if (tool.name === "studio_send")
      properties.to = {
        type: "array",
        items: { type: "string" },
        description: 'Handles without @, "director" for the owner, "all" for every agent.',
      };
    if (tool.name === "studio_submit")
      Object.assign(properties, {
        item: text("Optional work item code. Include revision when linking a file to work."),
        path: text("File relative to the project folder."),
        label: text("Short name of this version."),
        note: text("What changed and what needs checking."),
      });
    if (tool.name === "studio_job_start")
      Object.assign(properties, {
        name: text("Short job name."),
        command: text("Foreground shell command in the project folder."),
        upload: {
          type: "array",
          items: { type: "string" },
          description:
            "Relative paths on the owner's computer to copy before running. Omit for inputs already in the server job folder.",
        },
        gpus: {
          type: "array",
          items: { type: "integer", minimum: 0, maximum: 63 },
          description: "Optional card numbers. Empty leaves the machine defaults unchanged.",
        },
      });
    if (tool.name === "studio_job_status")
      properties.job = text("Job name or id. Leave empty to list jobs.");
    return {
      ...tool,
      description: PROJECT_DESCRIPTIONS[tool.name] ?? tool.description,
      inputSchema: { ...tool.inputSchema, properties },
    };
  },
);

/** The same catalog serves model schemas, MCP discovery and the final dispatch check. */
export function studioToolsFor(kind: StudioProjectKind = "film"): readonly StudioToolDefinition[] {
  return kind === "film" ? STUDIO_TOOLS : PROJECT_TOOLS;
}

export function acceptsStudioCall(
  kind: StudioProjectKind | undefined,
  tool: StudioToolName,
  input: unknown,
): boolean {
  if (!studioToolsFor(kind).some((def) => def.name === tool)) return false;
  return (
    !kind ||
    kind === "film" ||
    !input ||
    typeof input !== "object" ||
    !Object.keys(input).some(
      (field) =>
        FILM_ONLY_FIELDS.has(field) &&
        (field !== "send_code" || (input as Record<string, unknown>)[field] !== false),
    )
  );
}
