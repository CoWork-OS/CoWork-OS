/**
 * The Studio page: a film's shots, crew, machines and review, or the list of films.
 *
 * This component owns where the person is (home, a film and its tab, the machines), one place
 * per window tab, and hands every part the same context (studio-page.ts). Parts:
 *
 *   StudioHome                         no film open
 *   FilmHeader, FilmStrip              above every tab of a film
 *   AgentRequests                      what the crew's sessions ask the person, above every tab
 *   ShotsTab, CrewTab, MachinesView, ReviewTab
 *   ChannelPanel                       beside the tabs from 1100 px, a tab of its own below that
 *   ConversationSheet                  an agent on a server
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { ArrowLeft, MessagesSquare } from "lucide-react";
import { isFilmProject } from "../../../shared/studio";
import type { StudioPageData } from "../../state/film-studio-store";
import { WorkTab, OutputsTab } from "./ProjectWork";
import { hasMedia } from "./studio-page";
import type { ToastNotification } from "../../../shared/types";
import { useElementWidth } from "../../hooks/useElementWidth";
import { mayRestoreFocus } from "../../hooks/usePaneNavigation";
import type { SessionTabsStore } from "../../hooks/useSessionTabs";
import {
  useStudioActions,
  useStudioProject,
  useStudioMachines,
  useStudioWatch,
  type StudioRead,
} from "../../state/film-studio-store";
import type { SettingsTarget } from "../SettingsNav/settings-pages";
import { AgentRequests, type SessionRequests } from "./AgentRequests";
import { ChannelPanel } from "./ChannelPanel";
import { ChannelResizeHandle } from "./ChannelResizeHandle";
import { ConversationSheet } from "./ConversationSheet";
import { CrewTab } from "./CrewTab";
import { FilmHeader } from "./FilmHeader";
import { FilmStrip } from "./FilmStrip";
import { filmNeedsYou, isJobOpen, seatOf } from "./film-model";
import { waitsForDecision } from "./format";
import { MachinesView } from "./MachinesView";
import { NewFilmDialog } from "./NewFilmDialog";
import { hasUnfinishedProject, NewProjectDialog, type ProjectPlan } from "./NewProjectDialog";
import { IconButton, InlineError, LoadingNote, TabPanel, Tabs, type Choice } from "./primitives";
import { ReviewTab } from "./ReviewTab";
import { useSettledMessages } from "./settled-messages";
import { ShotsTab } from "./ShotsTab";
import { StudioHome } from "./StudioHome";
import type {
  ProjectPageContext,
  MachinesIntent,
  MessageDraft,
  StudioPageContext,
  StudioTab,
} from "./studio-page";
import "./film-studio.css";

/** Room for the channel beside the tabs. */
const CHANNEL_WIDTH = 1100;

export type StudioRoute =
  | { page: "home"; folder?: { id: string; name: string } }
  | { page: "machines" }
  | { page: "film"; filmId: string };

export interface StudioPlace {
  route: StudioRoute;
  tab: StudioTab;
  /** Kept per film, so going back to a film finds the shot again. */
  shots: Record<string, string | null>;
  channelOpen: boolean;
}

const HOME: StudioPlace = { route: { page: "home" }, tab: "shots", shots: {}, channelOpen: true };

/** Where each window tab is in the Studio. Window only, like the places of the Work page. */
const places = new Map<string, StudioPlace>();

export interface StudioViewProps {
  tabs: SessionTabsStore;
  folder?: { id: string; name: string } | null;
  onFolderOpened?: () => void;
  /** Opens the crew of this project, such as from the session of one of its agents. */
  crewOf?: string | null;
  onCrewOpened?: () => void;
  onOpenSession: (taskId: string) => void;
  onOpenSettings: (target: SettingsTarget) => void;
  onNotify: (toast: Omit<ToastNotification, "id">) => void;
  /** Open permission cards and questions of all sessions. */
  requests: SessionRequests;
}

export function StudioView({ tabs, ...props }: StudioViewProps) {
  const read = () => tabs.getState().activeId;
  const activeId = useSyncExternalStore(tabs.subscribe, read, read);
  useEffect(
    () =>
      tabs.subscribe(() => {
        const open = new Set(tabs.getState().tabs.map((tab) => tab.id));
        for (const id of places.keys()) if (!open.has(id)) places.delete(id);
      }),
    [tabs],
  );
  return <StudioPane key={activeId} paneId={activeId} {...props} />;
}

function StudioPane({
  paneId,
  folder,
  onFolderOpened,
  crewOf,
  onCrewOpened,
  onOpenSession,
  onOpenSettings,
  onNotify,
  requests,
}: Omit<StudioViewProps, "tabs"> & { paneId: string }) {
  const rootRef = useRef<HTMLElement>(null);
  const [place, setPlace] = useState<StudioPlace>(() => places.get(paneId) ?? HOME);
  const [creating, setCreating] = useState<"film" | "project" | ProjectPlan | null>(() =>
    hasUnfinishedProject() ? "project" : null,
  );
  const [intent, setIntent] = useState<MachinesIntent | null>(null);
  useEffect(() => {
    places.set(paneId, place);
  }, [paneId, place]);

  useEffect(() => {
    if (!folder) return;
    setPlace({ ...HOME, route: { page: "home", folder } });
    setCreating(null);
    setIntent(null);
    onFolderOpened?.();
  }, [folder, onFolderOpened]);

  useEffect(() => {
    if (!crewOf) return;
    setPlace((current) => ({
      ...current,
      route: { page: "film", filmId: crewOf },
      tab: "crew",
    }));
    setCreating(null);
    setIntent(null);
    onCrewOpened?.();
  }, [crewOf, onCrewOpened]);
  const { route } = place;
  const filmId = route.page === "film" ? route.filmId : null;
  const machines = useStudioMachines();
  const film = useStudioProject(filmId);
  const actions = useStudioActions();
  useStudioWatch(filmId, true);

  // App's callbacks are new on every render; the parts get ones that stay the same.
  const callbacks = useRef({ onOpenSession, onOpenSettings, onNotify });
  callbacks.current = { onOpenSession, onOpenSettings, onNotify };
  const context = useMemo<StudioPageContext>(
    () => ({
      actions,
      machines,
      openSession: (taskId) => callbacks.current.onOpenSession(taskId),
      openSettings: (target) => callbacks.current.onOpenSettings(target),
      notify: (toast) => callbacks.current.onNotify(toast),
    }),
    [actions, machines],
  );

  const go = useCallback((next: StudioRoute, tab: StudioTab = "shots") => {
    setPlace((current) => ({ ...current, route: next, tab }));
  }, []);
  const goHome = useCallback(() => go({ page: "home" }), [go]);
  useRouteFocus(rootRef, route);
  const initialFolder =
    route.page === "home" && route.folder
      ? { workspaceId: route.folder.id, workspaceName: route.folder.name, folder: "" }
      : undefined;
  const plan = typeof creating === "object" ? creating : null;

  return (
    <main
      ref={rootRef}
      className={`main-content calm-view film-studio${route.page === "film" ? " fs-filling" : ""}`}
    >
      {route.page === "home" && (
        <StudioHome
          folder={route.folder}
          onAll={goHome}
          machines={machines}
          actions={actions}
          onNewFilm={() => setCreating("film")}
          onNewProject={() => setCreating("project")}
          onOpenFilm={(id) => go({ page: "film", filmId: id })}
          onOpenMachines={(rent) => {
            setIntent(rent ? { kind: "rent" } : null);
            go({ page: "machines" });
          }}
        />
      )}
      {route.page === "machines" && (
        <div className="fs-page">
          <header className="fs-page-back">
            <IconButton icon={ArrowLeft} label="All projects" onClick={goHome} />
            <h1 className="fs-page-title" tabIndex={-1}>
              Machines
            </h1>
          </header>
          <MachinesView
            {...context}
            filmId={null}
            snapshot={null}
            intent={intent}
            onIntentDone={() => setIntent(null)}
          />
        </div>
      )}
      {route.page === "film" && (
        <FilmLoader read={film} onBack={goHome}>
          {(snapshot) => (
            <FilmPage
              key={snapshot.film.id}
              snapshot={snapshot}
              context={context}
              requests={requests}
              error={film.error}
              onRetry={() => void film.refresh()}
              place={place}
              setPlace={setPlace}
              intent={intent}
              setIntent={setIntent}
              onBack={goHome}
            />
          )}
        </FilmLoader>
      )}
      {creating === "project" && (
        <NewProjectDialog
          initialFolder={initialFolder}
          actions={actions}
          openSettings={context.openSettings}
          onManual={setCreating}
          onClose={() => setCreating(null)}
          onDone={(id, hasAgent) => {
            setCreating(null);
            go({ page: "film", filmId: id }, hasAgent ? "work" : "crew");
          }}
        />
      )}
      {(creating === "film" || plan) && (
        <NewFilmDialog
          projectMode={plan !== null}
          initialFolder={plan?.folder ?? initialFolder}
          initialKind={plan?.kind}
          initialBrief={plan?.goal}
          actions={actions}
          onClose={() => setCreating(null)}
          onDone={(id) => {
            setCreating(null);
            go({ page: "film", filmId: id });
          }}
        />
      )}
    </main>
  );
}

/** After a change of page the focus goes to its title, or back to the film it came from. */
function useRouteFocus(rootRef: RefObject<HTMLElement | null>, route: StudioRoute): void {
  const previous = useRef(route);
  useEffect(() => {
    const from = previous.current;
    previous.current = route;
    if (from === route) return;
    const frame = requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root || !mayRestoreFocus()) return;
      const card =
        from.page === "film" && route.page === "home"
          ? Array.from(root.querySelectorAll<HTMLElement>("[data-film-id]")).find(
              (element) => element.dataset.filmId === from.filmId,
            )
          : null;
      (
        card ??
        root.querySelector<HTMLElement>(
          ".fs-page-title, .fs-film-header button, .fs-page-back button",
        )
      )?.focus({
        preventScroll: !card,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [rootRef, route]);
}

/** A film that was never read shows how reading goes; after that its page stays. */
function FilmLoader({
  read: { data, error, refresh },
  onBack,
  children,
}: {
  read: StudioRead<StudioPageData>;
  onBack: () => void;
  children: (snapshot: StudioPageData) => ReactNode;
}) {
  if (data) return children(data);
  return (
    <div className="fs-page">
      <header className="fs-page-back">
        <IconButton icon={ArrowLeft} label="All projects" onClick={onBack} />
      </header>
      {error ? (
        <InlineError onRetry={() => void refresh()}>
          The project can't be opened. {error}
        </InlineError>
      ) : (
        <LoadingNote>Opening the project…</LoadingNote>
      )}
    </div>
  );
}

/** A film with everything around its tabs. Exported for tests. */
export function FilmPage({
  snapshot,
  context,
  requests,
  error,
  onRetry,
  place,
  setPlace,
  intent,
  setIntent,
  onBack,
}: {
  snapshot: StudioPageData;
  context: StudioPageContext;
  requests: SessionRequests;
  /** The newest read failed; the page shows older data. */
  error: string | null;
  onRetry: () => void;
  place: StudioPlace;
  setPlace: Dispatch<SetStateAction<StudioPlace>>;
  intent: MachinesIntent | null;
  setIntent: (intent: MachinesIntent | null) => void;
  onBack: () => void;
}) {
  const idBase = useId();
  const ref = useRef<HTMLDivElement>(null);
  const wide = useElementWidth(ref) >= CHANNEL_WIDTH;
  const [conversation, setConversation] = useState<string | null>(null);
  const [draft, setDraft] = useState<MessageDraft | null>(null);
  const [fileItem, setFileItem] = useState<string>();
  const { film, seats } = snapshot;
  const { actions } = context;
  const filmId = film.id;
  const selectedShotId = place.shots[filmId] ?? null;
  const movie = isFilmProject(film);
  const primary = movie ? "shots" : "work";
  const tab: StudioTab =
    (wide && place.tab === "channel") ||
    (!movie && (place.tab === "shots" || place.tab === "review"))
      ? primary
      : place.tab;
  const channelBeside = wide && place.channelOpen;

  const openTab = useCallback(
    (next: StudioTab, itemId?: string) => {
      setFileItem(next === "files" ? itemId : undefined);
      setPlace((current) => ({ ...current, tab: next }));
    },
    [setPlace],
  );
  const selectShot = useCallback(
    (shotId: string | null) =>
      setPlace((current) => ({ ...current, shots: { ...current.shots, [filmId]: shotId } })),
    [filmId, setPlace],
  );
  const openShot = useCallback(
    (shotId: string) => {
      selectShot(shotId);
      openTab("shots");
    },
    [openTab, selectShot],
  );
  const writeTo = useCallback(
    (seatIds: string[], shotId?: string) => {
      setDraft({ seatIds, shotId });
      setPlace((current) =>
        wide ? { ...current, channelOpen: true } : { ...current, tab: "channel" },
      );
    },
    [setPlace, wide],
  );

  const draftDone = useCallback(() => setDraft(null), []);
  const { openSession } = context;
  const openSeat = useCallback(
    (seatId: string) => {
      const seat = seats.find((entry) => entry.id === seatId);
      if (seat?.runtime.kind === "server") setConversation(seatId);
      else if (seat?.taskId) openSession(seat.taskId);
    },
    [openSession, seats],
  );

  const page = useMemo<ProjectPageContext>(
    () => ({ ...context, snapshot, openTab, openSeat, writeTo }),
    [context, openSeat, openTab, snapshot, writeTo],
  );

  const needsYou = filmNeedsYou(snapshot, useSettledMessages(filmId));
  const newCuts = snapshot.cuts.filter((cut) => waitsForDecision(cut, snapshot.cuts)).length;
  const tabs: Array<Choice<StudioTab>> = [
    {
      value: "crew",
      label: "Crew",
      count: needsYou || seats.length,
      attention: needsYou > 0,
    },
    ...(movie ? [{ value: "shots" as const, label: "Shots", count: snapshot.shots.length }] : []),
    {
      value: "work",
      label: "To-dos",
      count: snapshot.items?.filter((item) => item.status !== "done").length ?? 0,
    },
    { value: "machines", label: "Machines", count: snapshot.jobs.filter(isJobOpen).length },
    {
      value: "files",
      label: "Files",
      count: snapshot.outputs?.filter((row) => row.state === "new" && !row.superseded).length ?? 0,
      attention: true,
    },
    ...(movie
      ? [{ value: "review" as const, label: "Review", count: newCuts, attention: true }]
      : []),
    ...(wide ? [] : [{ value: "channel" as const, label: "Channel" }]),
  ];
  const failed = [`film-pause:${filmId}`, `film-archive:${filmId}`].find((key) =>
    actions.errorOf(key),
  );
  const conversationSeat = seatOf(snapshot, conversation);

  return (
    <div ref={ref} className="fs-film-page">
      <FilmHeader page={page} onBack={onBack} />
      {error && <InlineError onRetry={onRetry}>This may be out of date. {error}</InlineError>}
      {failed && (
        <InlineError onDismiss={() => actions.clearError(failed)}>
          {actions.errorOf(failed)}
        </InlineError>
      )}
      {movie && (
        <FilmStrip
          filmId={filmId}
          shots={snapshot.shots}
          progress={snapshot.progress}
          cuts={snapshot.cuts}
          selectedShotId={selectedShotId}
          onSelect={openShot}
        />
      )}
      <div className="fs-film-bar">
        <Tabs
          label={`Parts of ${film.name}`}
          idBase={idBase}
          value={tab}
          tabs={tabs}
          onChange={openTab}
        />
        {wide && !channelBeside && (
          <IconButton
            icon={MessagesSquare}
            label="Show the channel"
            onClick={() => setPlace((current) => ({ ...current, channelOpen: true }))}
          />
        )}
      </div>
      <AgentRequests
        requests={requests}
        seats={seats}
        onOpen={openSeat}
        onOpenIntegrations={() => context.openSettings({ tab: "mcp" })}
      />
      <div className="fs-film-body" data-channel={channelBeside ? "side" : undefined}>
        <TabPanel
          idBase={idBase}
          value={tab}
          className={tab === "shots" || tab === "channel" ? "fs-tabpanel-fixed" : undefined}
        >
          {tab === "work" && <WorkTab {...page} />}
          {tab === "files" && <OutputsTab {...page} initialItem={fileItem} />}
          {tab === "shots" && hasMedia(page) && (
            <ShotsTab
              page={page}
              selectedShotId={selectedShotId}
              onSelect={selectShot}
              onRender={(shotId) => {
                setIntent({ kind: "render", shotId });
                openTab("machines");
              }}
            />
          )}
          {tab === "crew" && <CrewTab {...page} />}
          {tab === "machines" && (
            <div className="fs-tab-content">
              <MachinesView
                {...context}
                filmId={filmId}
                snapshot={snapshot}
                intent={intent}
                onIntentDone={() => setIntent(null)}
              />
            </div>
          )}
          {tab === "review" && hasMedia(page) && <ReviewTab {...page} />}
          {tab === "channel" && (
            <div className="fs-channel-side">
              <ChannelPanel {...page} draft={draft} onDraftDone={draftDone} />
            </div>
          )}
        </TabPanel>
        {channelBeside && (
          <aside className="fs-channel-side" aria-label="Channel">
            <ChannelResizeHandle />
            <ChannelPanel
              {...page}
              draft={draft}
              onDraftDone={draftDone}
              onClose={() => setPlace((current) => ({ ...current, channelOpen: false }))}
            />
          </aside>
        )}
      </div>
      {conversationSeat && (
        <ConversationSheet
          {...page}
          seat={conversationSeat}
          onClose={() => setConversation(null)}
        />
      )}
    </div>
  );
}
