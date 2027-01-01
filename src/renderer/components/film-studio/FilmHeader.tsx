/** One line above a film: back, name with its menu, facts, what goes on now, and the pause. */
import { useState } from "react";
import { filmFrameCount, isFilmProject, STUDIO_PROFILES } from "../../../shared/studio";
import { Archive, ArrowLeft, ChevronDown, FolderOpen, Pencil } from "lucide-react";
import { formatCount } from "../../utils/plural";
import { filmNeedsYou, isJobOpen } from "./film-model";
import { formatFilmFacts } from "./format";
import { ADDED_PRICE_NOTE, addedHourlyUsd, describeHourly } from "./machine-model";
import { NewFilmDialog } from "./NewFilmDialog";
import { Chip, IconButton, Menu, Switch } from "./primitives";
import { useSettledMessages } from "./settled-messages";
import type { ProjectPageContext } from "./studio-page";

export function FilmHeader({
  page,
  onBack,
}: {
  page: ProjectPageContext;
  /** To the list of films. Also called after the film was archived. */
  onBack: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { snapshot, actions, machines, openTab, notify } = page;
  const { film } = snapshot;
  const movie = isFilmProject(film);
  const noun = movie ? "film" : "project";
  const working = snapshot.seats.filter((seat) => seat.state === "working").length;
  const renders = snapshot.jobs.filter(isJobOpen).length;
  const needsYou = filmNeedsYou(snapshot, useSettledMessages(film.id));
  const cost = machines.data ? describeHourly(machines.data) : "";
  const added = machines.data ? addedHourlyUsd(machines.data.machines) > 0 : false;

  const archive = async () => {
    const answer = await actions.request(`film-archive:${film.id}`, "films.archive", {
      filmId: film.id,
      archived: true,
    });
    if (!answer.ok) return;
    notify({
      type: "success",
      title: `${film.name} is archived`,
      message: "Its files and sessions stay. You can bring it back below your projects.",
    });
    onBack();
  };

  return (
    <header className="fs-film-header">
      <IconButton icon={ArrowLeft} label="All projects" onClick={onBack} />
      <h1>
        <Menu
          label={`${film.name}: ${noun} menu`}
          title={film.name}
          align="start"
          triggerClassName="fs-film-name"
          items={[
            {
              id: "edit",
              label: movie ? "Edit film…" : "Edit project…",
              icon: Pencil,
              onSelect: () => setEditing(true),
            },
            {
              id: "folder",
              label: "Show folder",
              icon: FolderOpen,
              onSelect: () => void showFolder(page, film.folder),
            },
            {
              id: "archive",
              label: movie ? "Archive film" : "Archive project",
              hint: "Files and sessions stay",
              icon: Archive,
              separated: true,
              onSelect: () => void archive(),
            },
          ]}
        >
          <span className="fs-truncate">{film.name}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </Menu>
      </h1>
      <span className="fs-film-facts fs-num">
        {movie
          ? formatFilmFacts(film, filmFrameCount(snapshot.shots))
          : STUDIO_PROFILES[film.kind].label +
            " · " +
            formatCount(snapshot.items?.length ?? 0, "to-do")}
      </span>
      <div className="fs-film-states">
        {needsYou > 0 && (
          <Chip tone="attention" onClick={() => openTab("crew")}>
            Needs you {needsYou}
          </Chip>
        )}
        {working > 0 && (
          <Chip tone="working" dot onClick={() => openTab("crew")}>
            {working} working
          </Chip>
        )}
        {renders > 0 && (
          <Chip onClick={() => openTab("machines")}>
            {formatCount(renders, movie ? "render" : "job")}
          </Chip>
        )}
        {cost && (
          <Chip
            title={
              added
                ? `What is rented here, and machines you added. ${ADDED_PRICE_NOTE}`
                : "All rented machines across projects"
            }
            onClick={() => openTab("machines")}
          >
            Fleet · {cost}
          </Chip>
        )}
        {snapshot.seats.length > 0 && (
          <Switch
            checked={film.paused}
            pending={actions.isPending(`film-pause:${film.id}`)}
            title="Agents stop after their present step, and messages between them wait. When you turn this off, they go on where they stopped."
            onChange={(paused) =>
              void actions.request(`film-pause:${film.id}`, "films.pause", {
                filmId: film.id,
                paused,
              })
            }
          >
            Pause crew
          </Switch>
        )}
      </div>
      {editing && (
        <NewFilmDialog
          film={{ ...film, workspaceName: snapshot.workspaceName }}
          actions={actions}
          onClose={() => setEditing(false)}
          onDone={() => setEditing(false)}
        />
      )}
    </header>
  );
}

/** Shows a folder of the workspace in Finder or the system's file manager. */
export async function showFolder(
  { snapshot, notify }: Pick<ProjectPageContext, "snapshot" | "notify">,
  folder: string,
): Promise<void> {
  try {
    await window.electronAPI.showInFinder(
      folder ? `${snapshot.workspacePath}/${folder}` : snapshot.workspacePath,
      snapshot.workspacePath,
    );
  } catch (error) {
    notify({
      type: "error",
      title: "The folder could not be shown",
      message: error instanceof Error ? error.message : undefined,
    });
  }
}
