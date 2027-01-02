/** A common board and file review for any project. Assignment never sends a message.
 * Handoffs require a specific current recipient and a separate, explicit Send action. */
import { useState } from "react";
import {
  ArrowUpRight,
  FileText,
  FolderOpen,
  MessageSquare,
  Pencil,
  Plus,
  UserPlus,
} from "lucide-react";
import {
  isFilmProject,
  isStudioItemCode,
  STUDIO_ITEM_STATUSES,
  STUDIO_LIMITS,
  STUDIO_PROFILES,
  STUDIO_SOUND_FILE,
  type StudioItem,
  type StudioItemStatus,
  type StudioOutput,
  type StudioOutputState,
  type StudioSeat,
} from "../../../shared/studio";
import { StudioMarkdown } from "./StudioMarkdown";
import { ConfirmDialog } from "../ConfirmDialog";
import { formatBytes, type StudioTone } from "./format";
import {
  Button,
  Chip,
  Dialog,
  EmptyState,
  Field,
  InlineError,
  LoadingNote,
  ProgressBar,
  RelativeTime,
  Section,
  Segmented,
} from "./primitives";
import { Sound, SoundPlayer } from "./SoundPlayer";
import type { ProjectPageContext } from "./studio-page";
import { studioRequest } from "../../state/film-studio-store";
import { useDialogActive, useFreshStart, useStudioAnswer } from "./use-answer";
import "./project-work.css";

const STATES: Record<StudioItemStatus, { label: string; tone: StudioTone }> = {
  todo: { label: "To do", tone: "neutral" },
  working: { label: "In progress", tone: "working" },
  review: { label: "In review", tone: "attention" },
  done: { label: "Done", tone: "success" },
};
const REVIEWS: Record<StudioOutputState, { label: string; tone: StudioTone }> = {
  new: { label: "For review", tone: "attention" },
  changes: { label: "Changes requested", tone: "neutral" },
  approved: { label: "Approved", tone: "success" },
};
type WithPage = { page: ProjectPageContext; close: () => void };
type Handoff = { seat?: StudioSeat; body: string; item?: StudioItem; output?: StudioOutput };

// A slow save may finish after a second, unrelated form has opened.
function useDismiss(close: () => void) {
  const active = useDialogActive();
  return () => {
    if (active.current) close();
  };
}

function HandoffDialog({ page, close, draft }: { draft: Handoff } & WithPage) {
  const dismiss = useDismiss(close);
  const { actions, snapshot, notify } = page;
  const { item, output } = draft;
  const [seat, setSeat] = useState(draft.seat);
  const [body, setBody] = useState(draft.body);
  const target = snapshot.seats.find((row) => row.id === seat?.id);
  const stale =
    (seat &&
      (!target || target.handle !== seat.handle || target.runtimeLabel !== seat.runtimeLabel)) ||
    (item &&
      !snapshot.items?.some((row) => row.id === item.id && row.revision === item.revision)) ||
    (output &&
      !snapshot.outputs?.some(
        (row) => row.id === output.id && row.revision === output.revision && !row.superseded,
      ));
  const key = ["handoff", snapshot.film.id, output?.id ?? item?.id, seat?.id].join(":");
  useFreshStart(actions, key);
  const send = async () => {
    if (!seat || !body.trim() || stale || actions.isPending(key)) return;
    const result = await actions.request(key, "messages.send", {
      filmId: snapshot.film.id,
      toSeatIds: [seat.id],
      toEveryone: false,
      body: body.trim(),
      handover: {
        handle: seat.handle,
        runtimeLabel: seat.runtimeLabel,
        ...(item ? { item: { id: item.id, revision: item.revision } } : {}),
        ...(output ? { output: { id: output.id, revision: output.revision } } : {}),
      },
    });
    if (result.ok) {
      notify({
        type: "success",
        title: "Sent to @" + seat.handle,
        message: "Follow the handover in the project channel.",
      });
      dismiss();
    }
  };
  return (
    <Dialog
      title={seat ? "Message @" + seat.handle : "Share review"}
      description={seat?.runtimeLabel}
      dirty={body !== draft.body}
      busy={actions.isPending(key)}
      onClose={close}
      onSubmit={() => void send()}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            type="submit"
            pending={actions.isPending(key)}
            disabled={!seat || !!stale || !body.trim()}
          >
            {seat ? "Send to @" + seat.handle : "Send review"}
          </Button>
        </>
      }
    >
      {output && (!draft.seat || snapshot.seats.length > 1) && (
        <Field
          label="Send this review to"
          hint="Choose one agent. This leaves the assignment unchanged."
        >
          {(props) => (
            <select
              {...props}
              className="fs-input"
              value={seat?.id ?? ""}
              onChange={(event) => {
                const selected = snapshot.seats.find((row) => row.id === event.target.value);
                if (selected) setSeat(selected);
              }}
            >
              {!draft.seat && (
                <option value="" disabled>
                  Choose an agent
                </option>
              )}
              {snapshot.seats.map((row) => (
                <option value={row.id} key={row.id}>
                  @{row.handle} · {row.runtimeLabel}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Field
        label="Message"
        hint="Sending can start a turn on this agent’s account and use its quota."
      >
        {(props) => (
          <textarea
            {...props}
            className="fs-input"
            value={body}
            rows={6}
            autoFocus
            onChange={(event) => setBody(event.target.value)}
            maxLength={STUDIO_LIMITS.message}
          />
        )}
      </Field>
      {stale && (
        <InlineError>
          The work or recipient changed. Reopen this handover before sending.
        </InlineError>
      )}
      {actions.errorOf(key) && <InlineError>{actions.errorOf(key)}</InlineError>}
    </Dialog>
  );
}

export function WorkTab(page: ProjectPageContext) {
  const {
    snapshot: { film: project, items = [], outputs = [], seats, claims },
    openTab,
  } = page;
  const profile = STUDIO_PROFILES[project.kind ?? "film"];
  const [edit, setEdit] = useState<StudioItem | "new" | null>(null);
  const [draft, setDraft] = useState<Handoff | null>(null);
  const [filter, setFilter] = useState<"all" | "active" | "mine">("all");
  const done = items.filter((item) => item.status === "done").length;
  const visible = items.filter(
    (item) =>
      filter === "all" ||
      (filter === "active"
        ? item.status !== "done"
        : item.status === "review" || (!item.ownerSeatId && item.status !== "done")),
  );
  return (
    <div className="fs-tab-content">
      <Section
        title={profile.label + " project"}
        note={project.folder || page.snapshot.workspaceName}
        actions={
          <Button size="sm" icon={UserPlus} onClick={() => openTab("crew")}>
            {seats.length ? "View crew" : "Add agents"}
          </Button>
        }
      >
        {project.brief && (
          <div className="fs-project-brief">
            <StudioMarkdown text={project.brief} inert />
          </div>
        )}
        {items.length + outputs.length > 0 && (
          <div className="fs-work-summary">
            {items.length > 0 && (
              <>
                <span className="fs-num">
                  {done} of {items.length} done
                </span>
                <ProgressBar label="To-dos done" unit="to-do" done={done} total={items.length} />
              </>
            )}
            <Button size="sm" variant="plain" icon={FileText} onClick={() => openTab("files")}>
              Files · {outputs.length}
            </Button>
          </div>
        )}
      </Section>
      <Section
        title="To-dos"
        actions={
          <Button variant="primary" size="sm" icon={Plus} onClick={() => setEdit("new")}>
            Add to-do
          </Button>
        }
      >
        <p className="fs-quiet">
          {isFilmProject(project)
            ? "Work that isn’t a shot, such as the story, the music or the titles."
            : "What has to be done for this project."}{" "}
          Each to-do shows who does it and how far it is. You and the agents can add them. Only you
          can mark one done.
        </p>
        {items.length === 0 ? (
          <NoWorkYet example={profile.exampleTitle} seats={seats} onCrew={() => openTab("crew")} />
        ) : (
          <>
            <Segmented
              label="Show to-dos"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Open" },
                { value: "mine", label: "Review & unassigned" },
              ]}
            />
            <ul className="fs-list">
              {visible.map((item) => {
                const owner = seats.find((seat) => seat.id === item.ownerSeatId);
                const claim = claims.find((entry) => entry.target === "item:" + item.code);
                const reserved = claim && seats.find((row) => row.id === claim.seatId);
                const files = outputs.filter((row) => row.itemId === item.id);
                return (
                  <li key={item.id} className="fs-work-entry">
                    <div className="fs-work-info">
                      <div className="fs-row">
                        <span className="fs-quiet fs-mono">{item.code}</span>
                        <Chip tone={STATES[item.status].tone}>{STATES[item.status].label}</Chip>
                        {reserved && (
                          <span className="fs-quiet">Reserved by @{reserved.handle}</span>
                        )}
                      </div>
                      <h3>{item.title}</h3>
                      {item.notes && (
                        <div className="fs-work-notes">
                          <StudioMarkdown text={item.notes} inert />
                        </div>
                      )}
                      <div className="fs-row fs-quiet">
                        <span>
                          {owner ? "@" + owner.handle + " · " + owner.runtimeLabel : "Unassigned"}
                        </span>
                        {files.length > 0 && (
                          <Button
                            size="sm"
                            variant="plain"
                            onClick={() => openTab("files", item.id)}
                          >
                            {files.length === 1 ? "1 submission" : files.length + " submissions"}
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="fs-row">
                      <Button
                        size="sm"
                        icon={Pencil}
                        aria-label={"Edit " + item.code}
                        onClick={() => setEdit(item)}
                      >
                        Edit
                      </Button>
                      {owner && item.status !== "done" && (
                        <Button
                          size="sm"
                          icon={MessageSquare}
                          onClick={() =>
                            setDraft({
                              seat: owner,
                              item,
                              body: `[${item.code}] Get the assignment with ${owner.runtime.kind === "server" ? "studio status --item " + item.code : "studio_status with item " + item.code}. Complete it and link any files you submit to this item. Tell me what you did and how you checked it.`,
                            })
                          }
                        >
                          Message @{owner.handle}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {!visible.length && <p className="fs-quiet">No to-dos in this view.</p>}
          </>
        )}
      </Section>
      {edit && (
        <ItemForm
          page={page}
          item={edit === "new" ? undefined : edit}
          close={() => setEdit(null)}
        />
      )}
      {draft && <HandoffDialog draft={draft} page={page} close={() => setDraft(null)} />}
    </div>
  );
}

/** What happens next in a project without to-dos: an agent plans them, or somebody has to. */
function NoWorkYet({
  example,
  seats,
  onCrew,
}: {
  example: string;
  seats: readonly StudioSeat[];
  onCrew: () => void;
}) {
  const asking = seats.find((seat) => seat.state === "needs_you");
  const working = seats.find((seat) => seat.state === "working");
  if (asking) {
    return (
      <EmptyState
        title={`@${asking.handle} needs you`}
        actions={
          <Button variant="primary" onClick={onCrew}>
            See what it asks
          </Button>
        }
      >
        It goes on when you answer.
      </EmptyState>
    );
  }
  if (working) {
    return (
      <EmptyState title={`@${working.handle} is at work`}>
        Any to-dos it adds appear here. It writes to you in the channel when it needs you.
      </EmptyState>
    );
  }
  if (seats.length === 0) {
    return (
      <EmptyState
        title="Add an agent to get started"
        actions={
          <Button variant="primary" icon={UserPlus} onClick={onCrew}>
            Add agents
          </Button>
        }
      >
        It reads the brief, plans the work and does it. You can also write the to-dos yourself.
      </EmptyState>
    );
  }
  return (
    <EmptyState title="No to-dos yet">
      Add one, such as “{example}”, and choose who does it. Saving it doesn’t start the agent. Its
      Message button does.
    </EmptyState>
  );
}

export function ItemForm({ page, item, close }: WithPage & { item?: StudioItem }) {
  const dismiss = useDismiss(close);
  const {
    snapshot: { film: project, seats, items = [] },
    actions,
  } = page;
  const profile = STUDIO_PROFILES[project.kind ?? "film"];
  const [title, setTitle] = useState(item?.title ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [owner, setOwner] = useState(item?.ownerSeatId ?? "");
  const [status, setStatus] = useState<StudioItemStatus>(item?.status ?? "todo");
  const [removing, setRemoving] = useState(false);
  const key = "item:" + (item?.id ?? project.id);
  useFreshStart(actions, key);
  const codeError = !isStudioItemCode(code)
    ? "Use a short lowercase code with letters, digits, dashes or underscores."
    : items.some((row) => row.id !== item?.id && row.code === code)
      ? "Choose an unused code."
      : null;
  const ownerGone = !!owner && !seats.some((seat) => seat.id === owner);
  const valid = !!title.trim() && !codeError && !ownerGone;
  const dirty =
    title !== (item?.title ?? "") ||
    code !== (item?.code ?? "") ||
    notes !== (item?.notes ?? "") ||
    owner !== (item?.ownerSeatId ?? "") ||
    status !== (item?.status ?? "todo");
  const save = async () => {
    if (!valid || actions.isPending(key)) return;
    const fields = {
      projectId: project.id,
      code,
      title: title.trim(),
      notes: notes.trim(),
      status,
      ownerSeatId: owner || null,
    };
    const result = await actions.request(
      key,
      "items.save",
      item ? { ...fields, id: item.id, revision: item.revision } : fields,
    );
    if (result.ok) dismiss();
  };
  return (
    <>
      <Dialog
        title={item ? "Edit to-do" : "Add to-do"}
        dirty={dirty}
        busy={actions.isPending(key)}
        onClose={close}
        onSubmit={() => void save()}
        footer={
          <>
            {item && (
              <Button
                className="fs-footer-start"
                variant="plain"
                disabled={actions.isPending(key)}
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            )}
            <Button onClick={close}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              pending={actions.isPending(key)}
              disabled={!valid}
            >
              {item ? "Save changes" : "Save to-do"}
            </Button>
          </>
        }
      >
        <Field label="Title">
          {(props) => (
            <input
              {...props}
              className="fs-input"
              autoFocus
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={profile.exampleTitle}
            />
          )}
        </Field>
        <div className="fs-form-columns">
          <Field
            label="Code"
            error={code ? codeError : null}
            hint="Agents use it too. Fixed after saving."
          >
            {(props) => (
              <input
                {...props}
                className="fs-input"
                readOnly={!!item}
                maxLength={32}
                placeholder={profile.exampleCode}
                value={code}
                onChange={(event) => setCode(event.target.value.toLowerCase().replace(/\s+/g, "-"))}
              />
            )}
          </Field>
          <Field label="Assigned agent" hint="Saving will not start the agent.">
            {(props) => (
              <select
                {...props}
                className="fs-input"
                value={owner}
                onChange={(event) => setOwner(event.target.value)}
              >
                {ownerGone && (
                  <option value={owner} disabled>
                    Agent removed. Choose an assignment.
                  </option>
                )}
                <option value="">Unassigned</option>
                {seats.map((seat) => (
                  <option value={seat.id} key={seat.id}>
                    @{seat.handle}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Instructions" optional>
          {(props) => (
            <textarea
              {...props}
              className="fs-input"
              rows={4}
              maxLength={STUDIO_LIMITS.notes}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          )}
        </Field>
        <Segmented
          label="Status"
          value={status}
          onChange={setStatus}
          options={STUDIO_ITEM_STATUSES.map((value) => ({ value, label: STATES[value].label }))}
        />
        {actions.errorOf(key) && <InlineError>{actions.errorOf(key)}</InlineError>}
      </Dialog>
      {removing && item && (
        <ConfirmDialog
          title={"Remove " + code + "?"}
          message="The reservation is released. Files and reviews stay in this project."
          danger
          confirmLabel="Remove to-do"
          onCancel={() => setRemoving(false)}
          onConfirm={async () => {
            setRemoving(false);
            if (
              (
                await actions.request(key, "items.remove", {
                  projectId: project.id,
                  id: item.id,
                  revision: item.revision,
                })
              ).ok
            )
              dismiss();
          }}
        />
      )}
    </>
  );
}

/** Only the version that was submitted is played. */
async function soundOf({ projectId, id }: StudioOutput) {
  const { sound } = await studioRequest("outputs.preview", { projectId, id });
  return sound ? { url: sound } : { problem: "This version is not there anymore." };
}

export function OutputsTab(page: ProjectPageContext & { initialItem?: string }) {
  const {
    snapshot: { items = [], outputs = [], seats, film: project },
  } = page;
  const [dialog, setDialog] = useState<"add" | StudioOutput | null>(null);
  const [draft, setDraft] = useState<Handoff | null>(null);
  const [filter, setFilter] = useState<"all" | "new">("all");
  const [selectedItem, setSelectedItem] = useState(page.initialItem ?? "");
  const byItem = items.some((row) => row.id === selectedItem) ? selectedItem : "";
  const visible = outputs.filter(
    (row) =>
      (!byItem || row.itemId === byItem) &&
      (filter === "all" || (row.state === "new" && !row.superseded)),
  );
  return (
    <div className="fs-tab-content">
      <Section
        title="Project files"
        note={outputs.length ? outputs.length + " submitted" : undefined}
        actions={
          <Button variant="primary" icon={Plus} size="sm" onClick={() => setDialog("add")}>
            Add file
          </Button>
        }
      >
        <p className="fs-quiet">
          Review a specific version in {project.folder || page.snapshot.workspaceName}. Changes on
          disk need a new submission.
        </p>
        {!outputs.length ? (
          <EmptyState title="No files submitted yet">
            Add a project file here or ask an agent to submit work. Retrieve remote results from
            Machines first.
          </EmptyState>
        ) : (
          <>
            {items.length > 0 && (
              <select
                className="fs-input"
                aria-label="Files by to-do"
                value={byItem}
                onChange={(event) => setSelectedItem(event.target.value)}
              >
                <option value="">All to-dos</option>
                {items.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.code} · {item.title}
                  </option>
                ))}
              </select>
            )}
            <Segmented
              label="Show files"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All versions" },
                { value: "new", label: "For review" },
              ]}
            />
            <ul className="fs-list">
              {visible.map((output) => {
                const item = items.find((row) => row.id === output.itemId);
                const seat = seats.find(
                  (row) => row.id === (output.fromSeatId ?? item?.ownerSeatId),
                );
                return (
                  <li key={output.id} className="fs-work-entry">
                    <div className="fs-work-info">
                      <div className="fs-row">
                        <FileText size={15} />
                        <h3>{output.label}</h3>
                        {output.superseded && <Chip tone="neutral">Superseded</Chip>}
                        {(!output.superseded || output.state !== "new") && (
                          <Chip tone={output.superseded ? "neutral" : REVIEWS[output.state].tone}>
                            {REVIEWS[output.state].label}
                          </Chip>
                        )}
                      </div>
                      <span className="fs-mono fs-work-path">{output.path}</span>
                      <div className="fs-row fs-quiet">
                        <span>
                          {output.fromSeatId ? (seat ? "@" + seat.handle : "Former agent") : "You"}
                        </span>
                        {item && <span>{item.code}</span>}
                        <span>{formatBytes(output.bytes)}</span>
                        <span className="fs-mono" title={output.digest}>
                          SHA-256 {output.digest.slice(0, 12)}
                        </span>
                        <RelativeTime at={output.createdAt} />
                      </div>
                      {!output.superseded && STUDIO_SOUND_FILE.test(output.path) && (
                        <SoundPlayer
                          id={output.id + output.digest}
                          name={output.path}
                          load={() => soundOf(output)}
                        />
                      )}
                      {output.feedback && (
                        <div className="fs-work-notes">
                          <StudioMarkdown text={output.feedback} inert />
                        </div>
                      )}
                    </div>
                    {!output.superseded && (
                      <div className="fs-row">
                        <Button size="sm" icon={ArrowUpRight} onClick={() => setDialog(output)}>
                          Review file
                        </Button>
                        {(seat || seats.length > 0) && (
                          <Button
                            size="sm"
                            icon={MessageSquare}
                            onClick={() =>
                              setDraft({
                                seat,
                                item,
                                output,
                                body: [
                                  item ? "[" + item.code + "]" : "",
                                  REVIEWS[output.state].label +
                                    " · SHA-256 " +
                                    output.digest.slice(0, 12),
                                  `Get the feedback for this version using the submission ID. Let me know the next step.\nSubmission ID: ${output.id}`,
                                ]
                                  .filter(Boolean)
                                  .join("\n"),
                              })
                            }
                          >
                            {seat ? "Message @" + seat.handle : "Share review"}
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {!visible.length && <p className="fs-quiet">No files in this view.</p>}
          </>
        )}
      </Section>
      {dialog === "add" && (
        <AddFile page={page} initialItem={byItem} close={() => setDialog(null)} />
      )}
      {dialog && dialog !== "add" && (
        <ReviewFile page={page} output={dialog} close={() => setDialog(null)} />
      )}
      {draft && <HandoffDialog page={page} draft={draft} close={() => setDraft(null)} />}
    </div>
  );
}

export function AddFile({ page, close, initialItem }: WithPage & { initialItem: string }) {
  const dismiss = useDismiss(close);
  const {
    snapshot: { film: project, items = [] },
    actions,
  } = page;
  const [path, setPath] = useState("");
  const [label, setLabel] = useState("");
  const [itemId, setItem] = useState(initialItem);
  const itemGone = !!itemId && !items.some((row) => row.id === itemId);
  const key = "output-add:" + project.id;
  const pickKey = "output-pick:" + project.id;
  useFreshStart(actions, key);
  useFreshStart(actions, pickKey);
  const pick = async () => {
    const result = await actions.request(pickKey, "outputs.pick", { projectId: project.id });
    if (result.ok && result.value) setPath(result.value);
  };
  const submit = async () => {
    if (!path.trim() || itemGone || actions.isPending(key) || actions.isPending(pickKey)) return;
    const result = await actions.request(key, "outputs.add", {
      projectId: project.id,
      path: path.trim(),
      label: label.trim(),
      itemId: itemId || null,
    });
    if (result.ok) {
      if (!result.value.added) {
        page.notify({
          type: "info",
          title: "Version already submitted",
          message: "The existing review is unchanged.",
        });
      }
      dismiss();
    }
  };
  const problem = actions.errorOf(key) ?? actions.errorOf(pickKey);
  return (
    <Dialog
      title="Add file for review"
      description="Choose a document, data file, source file, image or sound file up to 64 MiB in this folder."
      onClose={close}
      dirty={!!(path || label) || itemId !== initialItem}
      busy={actions.isPending(key) || actions.isPending(pickKey)}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!path.trim() || itemGone || actions.isPending(pickKey)}
            pending={actions.isPending(key)}
          >
            Submit file
          </Button>
        </>
      }
    >
      <Field label="Project path" hint={project.folder || page.snapshot.workspaceName}>
        {(props) => (
          <div className="fs-work-file-pick">
            <input
              {...props}
              className="fs-input"
              placeholder="drafts/chapter.md"
              value={path}
              maxLength={STUDIO_LIMITS.path}
              onChange={(event) => setPath(event.target.value)}
            />
            <Button
              icon={FolderOpen}
              pending={actions.isPending(pickKey)}
              onClick={() => void pick()}
            >
              Choose file
            </Button>
          </div>
        )}
      </Field>
      <Field label="Version name" optional>
        {(props) => (
          <input
            {...props}
            className="fs-input"
            value={label}
            maxLength={200}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
      </Field>
      <Field label="To-do" optional>
        {(props) => (
          <select
            {...props}
            className="fs-input"
            value={itemId}
            onChange={(event) => setItem(event.target.value)}
          >
            {itemGone && (
              <option value={itemId} disabled>
                To-do removed. Choose where to submit.
              </option>
            )}
            <option value="">Entire project</option>
            {items.map((row) => (
              <option key={row.id} value={row.id}>
                {row.code} · {row.title}
              </option>
            ))}
          </select>
        )}
      </Field>
      {problem && <InlineError>{problem}</InlineError>}
    </Dialog>
  );
}

/** A review always retains an exact source view. Other file formats stay literal. */
export function OutputText({ path, text }: { path: string; text: string }) {
  const [source, setSource] = useState(false);
  const markdown = /\.(?:md|markdown)$/i.test(path);
  return (
    <>
      {markdown && (
        <Button size="sm" variant="plain" onClick={() => setSource((current) => !current)}>
          {source ? "Show formatted text" : "Show source"}
        </Button>
      )}
      {markdown && !source ? (
        <div className="fs-work-preview">
          <StudioMarkdown text={text} inert />
        </div>
      ) : (
        <pre className="fs-work-preview">{text}</pre>
      )}
    </>
  );
}

function ReviewFile({ page, close, output }: WithPage & { output: StudioOutput }) {
  const dismiss = useDismiss(close);
  const { actions } = page;
  const { projectId, id, revision } = output;
  const preview = useStudioAnswer("outputs.preview", { projectId, id });
  const [feedback, setFeedback] = useState(output.feedback);
  const [state, setState] = useState(output.state);
  const key = "output-review:" + id;
  const showKey = "output-reveal:" + id;
  useFreshStart(actions, key);
  useFreshStart(actions, showKey);
  const changed = preview.data?.version === "changed";
  const missing = preview.data?.version === "missing";
  const dirty = feedback !== output.feedback || state !== output.state;
  const record = page.snapshot.outputs?.find((row) => row.id === id);
  const stale = !record || record.superseded || record.revision !== revision;
  const canSave =
    !stale &&
    dirty &&
    (state !== "approved" ||
      (preview.data?.version === "current" && !preview.error && !preview.reading));
  const save = async () => {
    if (!canSave || actions.isPending(key)) return;
    if (
      (await actions.request(key, "outputs.review", { projectId, id, revision, state, feedback }))
        .ok
    )
      dismiss();
  };
  const problem = actions.errorOf(key) ?? actions.errorOf(showKey);
  return (
    <Dialog
      title={output.label}
      description={
        output.path + " · " + formatBytes(output.bytes) + " · " + output.digest.slice(0, 12)
      }
      dirty={dirty}
      busy={actions.isPending(key)}
      onClose={close}
      size="lg"
      onSubmit={() => void save()}
      footer={(requestClose) => (
        <>
          <Button
            className="fs-footer-start"
            icon={FolderOpen}
            disabled={missing || stale}
            onClick={() => void actions.request(showKey, "outputs.reveal", { projectId, id })}
          >
            Show in folder
          </Button>
          <Button onClick={requestClose}>Close</Button>
          <Button
            type="submit"
            variant="primary"
            pending={actions.isPending(key)}
            disabled={!canSave}
          >
            Save review
          </Button>
        </>
      )}
    >
      {stale && (
        <InlineError>
          The submission or its review changed. Open the latest version in Files.
        </InlineError>
      )}
      {!stale && preview.error && (
        <InlineError onRetry={() => void preview.refresh()}>{preview.error}</InlineError>
      )}
      {preview.loading && <LoadingNote>Checking the submitted version…</LoadingNote>}
      {(missing || changed) && (
        <InlineError onRetry={() => void preview.refresh()}>
          {changed
            ? "This path now contains a different version. Submit it separately to approve it."
            : "The submitted file is missing or unreadable."}
        </InlineError>
      )}
      {!stale &&
        preview.data?.version === "current" &&
        (preview.data.text !== undefined ? (
          <>
            <OutputText path={output.path} text={preview.data.text} />
            {preview.data.truncated && (
              <p className="fs-quiet">
                Preview limited to the first 48 KiB. Open the full file in its folder.
              </p>
            )}
          </>
        ) : preview.data.sound ? (
          <Sound
            name={output.path}
            url={preview.data.sound}
            onExpired={() => void preview.refresh()}
          />
        ) : (
          <p className="fs-quiet">
            Preview unavailable for this format. Open the file in its folder to check it.
          </p>
        ))}
      <Segmented<StudioOutputState>
        label="Review decision"
        value={state}
        onChange={setState}
        options={[
          { value: "new", label: "For review" },
          { value: "changes", label: "Request changes" },
          { value: "approved", label: "Approve" },
        ]}
      />
      <Field
        label="Review notes"
        optional
        hint="Saved with this version. Use Message to send the notes to the agent."
      >
        {(props) => (
          <textarea
            {...props}
            className="fs-input"
            value={feedback}
            rows={3}
            maxLength={STUDIO_LIMITS.notes}
            onChange={(event) => setFeedback(event.target.value)}
          />
        )}
      </Field>
      {problem && <InlineError>{problem}</InlineError>}
    </Dialog>
  );
}
