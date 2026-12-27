import { createTranslator, type Translator } from "./catalog";

/**
 * Copy for the left sidebar: session search and filters, session and project menus,
 * workspace (project) rows, empty and loading states, the archived-sessions view and
 * the user-section menus. English stays verbatim; the Spanish (Spain) copy keeps the
 * same keys.
 *
 * Date-group and section keys ( "Today", "Pinned", "Needs you"… ) stay English in the
 * row model because they double as stored collapse keys; `groupLabels` maps them to
 * the display text at render time.
 */
export type SidebarCopy = {
  search: {
    label: string;
    placeholderFilter: string;
    placeholderArchived: string;
    titleFull: string;
    titleLimited: string;
    clearFilter: (label: string) => string;
    showAll: string;
    filterLabel: string;
    filterNeedsYou: (count: number) => string;
    statusGroup: string;
    matchesTitle: (label: string, query: string) => string;
    showingMatches: (query: string) => string;
    clearSearchLabel: string;
    clear: string;
  };
  /** Labels of the session state filters, keyed by filter id. */
  stateFilters: Record<"all" | "running" | "needs-you", string>;
  /** Display text for the English group keys used in the row model. */
  groupLabels: Record<string, string>;
  /**
   * Session activity labels produced by shared helpers (classifyTaskActivity and the
   * attention-queue overlay) that render on sidebar rows and tab tooltips. Unknown or
   * dynamic labels (device names, agent names) pass through untranslated.
   */
  activityLabels: Record<string, string>;
  sessionMenu: {
    actionsFor: (sessionTitle: string) => string;
    actionsLabel: string;
    openInNewTab: string;
    rename: string;
    pin: string;
    unpin: string;
    archive: string;
    archiveRunningHint: string;
  };
  sessionRow: {
    parallelAgent: string;
    speculativeFix: string;
    speculativeFixHint: string;
    automatedTask: string;
    pinnedTitle: string;
    multiAgent: (count: number) => string;
    toggleSubagents: (collapsed: boolean, label: string) => string;
    toggleSubagentsTitle: (collapsed: boolean, label: string) => string;
    expand: string;
    collapse: string;
    /** Tooltips of the session-mode badge, keyed by mode id. */
    modeLabels: Record<string, string>;
  };
  workspaceMenu: {
    actionsLabel: (label: string) => string;
    pin: string;
    unpin: string;
    edit: string;
    planWork: string;
    section: string;
    sectionHint: string;
    revealInFinder: string;
    revealHostHint: string;
    createPermanentWorktree: string;
    worktreeHint: string;
    archiveChats: string;
    removeProject: string;
    renameProject: string;
    renameConfirm: string;
    revealError: string;
    archiveError: string;
    archiveSomeError: string;
    archiveSkipped: (count: number) => string;
  };
  projectsMenu: {
    actionsLabel: string;
    addAll: string;
    removeAll: string;
  };
  workspaceRow: {
    currentProject: string;
    actionsFor: (label: string) => string;
    showMore: string;
    showMoreCount: (count: number) => string;
    showLess: string;
    sessionsAria: (label: string) => string;
  };
  workLink: {
    allWork: string;
    moreSessions: (count: number) => string;
    everySession: string;
    ariaLabel: (hidden: number, more: string, needsYou: boolean) => string;
  };
  loadMore: {
    loadingTerminal: string;
    idleTerminal: string;
    loadingModern: string;
    idleModern: string;
  };
  filters: {
    showStopped: string;
    groupByActivity: string;
    groupByActivityHint: string;
    archived: string;
  };
  empty: {
    noMatching: string;
    noRunning: string;
    noNeedsYou: string;
    loadOlder: string;
    tryDifferent: string;
    chooseAll: string;
    loadingSessions: string;
    noSessionsYet: string;
    conversationsAppear: string;
    startToGetGoing: string;
    startAbove: string;
    startToBegin: string;
  };
  archiveUndo: {
    archived: string;
    undo: string;
    undoError: string;
  };
  automated: {
    label: string;
    runningCount: (count: number) => string;
    needsYouCount: (count: number) => string;
    sessionCount: (count: number) => string;
  };
  dateHeader: {
    sessionsAria: (label: string) => string;
    groupsStayOpen: string;
    toggleTitle: (expanded: boolean, label: string) => string;
  };
  misc: {
    workspaceTablist: string;
    pinnedApps: string;
    dismissNotice: string;
    hostServiceNotice: (label: string) => string;
    /** Title of the toast when a sidebar destination needs an unavailable host service. */
    destinationUnavailable: (label: string) => string;
    agentsLabel: string;
  };
  /** The Devices destination's sidebar panel (the isDevicesActive branch). */
  devices: {
    fleetHome: string;
    pairRemote: string;
    attentionQueue: string;
    setupInbox: string;
    isolationCheck: string;
    observer: string;
    /** The sort control: "Attention" or "Attention (N)". */
    attention: (count: number) => string;
    executionLane: string;
    executionLaneHint: string;
    remoteRunsInView: (count: number) => string;
    noRemoteRuns: string;
    fleetShape: string;
    fleetShapeHint: string;
    remotesPairedOrActive: (count: number) => string;
    startWithFirstRemote: string;
    observerFeed: string;
    observerFeedHint: string;
    issuesWaiting: (count: number) => string;
    observerQuiet: string;
  };
  /**
   * The notice deck (SidebarNotices): its chrome plus one card per notice id. The ids
   * come from SIDEBAR_NOTICES in components/sidebar/SidebarNotices.tsx, which stays the
   * registry (icons, visibility rules, persisted state, actions); the copy lives here.
   */
  notices: {
    /** Accessible name of the notices section. */
    sectionLabel: string;
    /** Toggle that expands or collapses the deck. */
    toggleLabel: string;
    /** Badge that marks a notice as new. */
    newBadge: string;
    dismissTitle: string;
    dismissAria: (label: string) => string;
    /** Role description of a card that can be swiped away. */
    cardRole: string;
    /** Accessible name of the dot navigation. */
    dotsLabel: string;
    showDot: (index: number, total: number, label: string) => string;
    /** Live-region announcement of the card on top. */
    status: (index: number, total: number, label: string) => string;
    /** Action-button text when a notice sets no cta. */
    defaultCta: string;
    /** Card copy keyed by notice id. */
    cards: Record<string, { label: string; title: string; description: string; cta?: string }>;
  };
  errors: {
    pinError: string;
    archiveError: string;
    loadBotsError: string;
  };
  /** User sections in the sidebar and the "Move to section" session-menu items. */
  sections: {
    nameLabel: string;
    actionsFor: (name: string) => string;
    menuLabel: (name: string) => string;
    renameSection: string;
    moveUp: string;
    moveDown: string;
    removeSection: string;
    moveToSection: string;
    takeOutOfSection: string;
    newSectionName: string;
    sectionNamePlaceholder: string;
    newSection: string;
  };
  /** The archived-sessions view. */
  archived: {
    label: string;
    backToSessions: string;
    title: string;
    loadingLabel: string;
    restoredMessage: (title: string) => string;
    open: string;
    noMatching: string;
    noArchived: string;
    loadOlderHint: string;
    tryDifferent: string;
    stayHere: string;
    loadingMore: string;
    loadMore: string;
    notAvailable: string;
    loadError: string;
    unarchiveError: string;
    /** `message` is an external error shown verbatim; only the prefix is translated. */
    unarchiveErrorWithMessage: (message: string) => string;
    unarchiveLabel: (title: string) => string;
    restoring: string;
    unarchive: string;
    archivedAtTitle: (when: string) => string;
    justNow: string;
    minAgo: (count: number) => string;
    hourAgo: (count: number) => string;
  };
};

function sidebarText(t: Translator, numberLocale: string): SidebarCopy {
  return {
    search: {
      label: t("sidebar.search.label"),
      placeholderFilter: t("sidebar.search.placeholderFilter"),
      placeholderArchived: t("sidebar.search.placeholderArchived"),
      titleFull: t("sidebar.search.titleFull"),
      titleLimited: t("sidebar.search.titleLimited"),
      clearFilter: (label: string) => t("sidebar.search.clearFilter", { label }),
      showAll: t("sidebar.search.showAll"),
      filterLabel: t("sidebar.search.filterLabel"),
      filterNeedsYou: (count: number) =>
        count === 1
          ? t("sidebar.search.filterNeedsYou.one", { count })
          : t("sidebar.search.filterNeedsYou.many", { count }),
      statusGroup: t("sidebar.search.statusGroup"),
      matchesTitle: (label: string, query: string) =>
        t("sidebar.search.matchesTitle", { label, query }),
      showingMatches: (query: string) => t("sidebar.search.showingMatches", { query }),
      clearSearchLabel: t("sidebar.search.clearSearchLabel"),
      clear: t("sidebar.search.clear"),
    },
    stateFilters: {
      all: t("sidebar.stateFilters.all"),
      running: t("sidebar.stateFilters.running"),
      "needs-you": t("sidebar.stateFilters.needs-you"),
    },
    groupLabels: {
      Pinned: t("sidebar.groupLabels.Pinned"),
      Today: t("sidebar.groupLabels.Today"),
      Yesterday: t("sidebar.groupLabels.Yesterday"),
      Earlier: t("sidebar.groupLabels.Earlier"),
      "Previous 7 days": t("sidebar.groupLabels.Previous7Days"),
      Recent: t("sidebar.groupLabels.Recent"),
      Projects: t("sidebar.groupLabels.Projects"),
      "Needs you": t("sidebar.groupLabels.NeedsYou"),
    },
    activityLabels: {
      "Check result": t("sidebar.activityLabels.CheckResult"),
      "Approval needed": t("sidebar.activityLabels.ApprovalNeeded"),
      Verifying: t("sidebar.activityLabels.Verifying"),
      "Response needed": t("sidebar.activityLabels.ResponseNeeded"),
      "Resume available": t("sidebar.activityLabels.ResumeAvailable"),
      "Action needed": t("sidebar.activityLabels.ActionNeeded"),
      Paused: t("sidebar.activityLabels.Paused"),
      Planning: t("sidebar.activityLabels.Planning"),
      Running: t("sidebar.activityLabels.Running"),
      Queued: t("sidebar.activityLabels.Queued"),
      Stopping: t("sidebar.activityLabels.Stopping"),
      "Needs attention": t("sidebar.activityLabels.NeedsAttention"),
      Waiting: t("sidebar.activityLabels.Waiting"),
    },
    sessionMenu: {
      actionsFor: (sessionTitle: string) => t("sidebar.sessionMenu.actionsFor", { sessionTitle }),
      actionsLabel: t("sidebar.sessionMenu.actionsLabel"),
      openInNewTab: t("sidebar.sessionMenu.openInNewTab"),
      rename: t("sidebar.sessionMenu.rename"),
      pin: t("sidebar.sessionMenu.pin"),
      unpin: t("sidebar.sessionMenu.unpin"),
      archive: t("sidebar.sessionMenu.archive"),
      archiveRunningHint: t("sidebar.sessionMenu.archiveRunningHint"),
    },
    sessionRow: {
      parallelAgent: t("sidebar.sessionRow.parallelAgent"),
      speculativeFix: t("sidebar.sessionRow.speculativeFix"),
      speculativeFixHint: t("sidebar.sessionRow.speculativeFixHint"),
      automatedTask: t("sidebar.sessionRow.automatedTask"),
      pinnedTitle: t("sidebar.sessionRow.pinnedTitle"),
      multiAgent: (count: number) =>
        count === 1
          ? t("sidebar.sessionRow.multiAgent.one", { count })
          : t("sidebar.sessionRow.multiAgent.many", { count }),
      toggleSubagents: (collapsed: boolean, label: string) =>
        collapsed
          ? t("sidebar.sessionRow.toggleSubagents.expand", { label })
          : t("sidebar.sessionRow.toggleSubagents.collapse", { label }),
      toggleSubagentsTitle: (collapsed: boolean, label: string) =>
        collapsed
          ? t("sidebar.sessionRow.toggleSubagentsTitle.expand", { label })
          : t("sidebar.sessionRow.toggleSubagentsTitle.collapse", { label }),
      expand: t("sidebar.sessionRow.expand"),
      collapse: t("sidebar.sessionRow.collapse"),
      modeLabels: {
        standard: t("sidebar.sessionRow.modeLabels.standard"),
        autonomous: t("sidebar.sessionRow.modeLabels.autonomous"),
        collab: t("sidebar.sessionRow.modeLabels.collab"),
        multitask: t("sidebar.sessionRow.modeLabels.multitask"),
        scheduled: t("sidebar.sessionRow.modeLabels.scheduled"),
        think: t("sidebar.sessionRow.modeLabels.think"),
        video: t("sidebar.sessionRow.modeLabels.video"),
      },
    },
    workspaceMenu: {
      actionsLabel: (label: string) => t("sidebar.workspaceMenu.actionsLabel", { label }),
      pin: t("sidebar.workspaceMenu.pin"),
      unpin: t("sidebar.workspaceMenu.unpin"),
      edit: t("sidebar.workspaceMenu.edit"),
      planWork: t("sidebar.workspaceMenu.planWork"),
      section: t("sidebar.workspaceMenu.section"),
      sectionHint: t("sidebar.workspaceMenu.sectionHint"),
      revealInFinder: t("sidebar.workspaceMenu.revealInFinder"),
      revealHostHint: t("sidebar.workspaceMenu.revealHostHint"),
      createPermanentWorktree: t("sidebar.workspaceMenu.createPermanentWorktree"),
      worktreeHint: t("sidebar.workspaceMenu.worktreeHint"),
      archiveChats: t("sidebar.workspaceMenu.archiveChats"),
      removeProject: t("sidebar.workspaceMenu.removeProject"),
      renameProject: t("sidebar.workspaceMenu.renameProject"),
      renameConfirm: t("sidebar.workspaceMenu.renameConfirm"),
      revealError: t("sidebar.workspaceMenu.revealError"),
      archiveError: t("sidebar.workspaceMenu.archiveError"),
      archiveSomeError: t("sidebar.workspaceMenu.archiveSomeError"),
      archiveSkipped: (count: number) =>
        count === 1
          ? t("sidebar.workspaceMenu.archiveSkipped.one", { count })
          : t("sidebar.workspaceMenu.archiveSkipped.many", { count }),
    },
    projectsMenu: {
      actionsLabel: t("sidebar.projectsMenu.actionsLabel"),
      addAll: t("sidebar.projectsMenu.addAll"),
      removeAll: t("sidebar.projectsMenu.removeAll"),
    },
    workspaceRow: {
      currentProject: t("sidebar.workspaceRow.currentProject"),
      actionsFor: (label: string) => t("sidebar.workspaceRow.actionsFor", { label }),
      showMore: t("sidebar.workspaceRow.showMore"),
      showMoreCount: (count: number) => t("sidebar.workspaceRow.showMoreCount", { count }),
      showLess: t("sidebar.workspaceRow.showLess"),
      sessionsAria: (label: string) => t("sidebar.workspaceRow.sessionsAria", { label }),
    },
    workLink: {
      allWork: t("sidebar.workLink.allWork"),
      moreSessions: (count: number) =>
        count === 1
          ? t("sidebar.workLink.moreSessions.one", { count })
          : t("sidebar.workLink.moreSessions.many", { count: count.toLocaleString(numberLocale) }),
      everySession: t("sidebar.workLink.everySession"),
      ariaLabel: (hidden: number, more: string, needsYou: boolean) =>
        hidden > 0
          ? needsYou
            ? t("sidebar.workLink.ariaLabel.withMore.needsAttention", { more })
            : t("sidebar.workLink.ariaLabel.withMore.noAttention", { more })
          : needsYou
            ? t("sidebar.workLink.ariaLabel.withoutMore.needsAttention")
            : t("sidebar.workLink.ariaLabel.withoutMore.noAttention"),
    },
    loadMore: {
      loadingTerminal: t("sidebar.loadMore.loadingTerminal"),
      idleTerminal: t("sidebar.loadMore.idleTerminal"),
      loadingModern: t("sidebar.loadMore.loadingModern"),
      idleModern: t("sidebar.loadMore.idleModern"),
    },
    filters: {
      showStopped: t("sidebar.filters.showStopped"),
      groupByActivity: t("sidebar.filters.groupByActivity"),
      groupByActivityHint: t("sidebar.filters.groupByActivityHint"),
      archived: t("sidebar.filters.archived"),
    },
    empty: {
      noMatching: t("sidebar.empty.noMatching"),
      noRunning: t("sidebar.empty.noRunning"),
      noNeedsYou: t("sidebar.empty.noNeedsYou"),
      loadOlder: t("sidebar.empty.loadOlder"),
      tryDifferent: t("sidebar.empty.tryDifferent"),
      chooseAll: t("sidebar.empty.chooseAll"),
      loadingSessions: t("sidebar.empty.loadingSessions"),
      noSessionsYet: t("sidebar.empty.noSessionsYet"),
      conversationsAppear: t("sidebar.empty.conversationsAppear"),
      startToGetGoing: t("sidebar.empty.startToGetGoing"),
      startAbove: t("sidebar.empty.startAbove"),
      startToBegin: t("sidebar.empty.startToBegin"),
    },
    archiveUndo: {
      archived: t("sidebar.archiveUndo.archived"),
      undo: t("sidebar.archiveUndo.undo"),
      undoError: t("sidebar.archiveUndo.undoError"),
    },
    automated: {
      label: t("sidebar.automated.label"),
      runningCount: (count: number) => t("sidebar.automated.runningCount", { count }),
      needsYouCount: (count: number) =>
        count === 1
          ? t("sidebar.automated.needsYouCount.one", { count })
          : t("sidebar.automated.needsYouCount.many", { count }),
      sessionCount: (count: number) =>
        count === 1
          ? t("sidebar.automated.sessionCount.one", { count })
          : t("sidebar.automated.sessionCount.many", { count }),
    },
    dateHeader: {
      sessionsAria: (label: string) => t("sidebar.dateHeader.sessionsAria", { label }),
      groupsStayOpen: t("sidebar.dateHeader.groupsStayOpen"),
      toggleTitle: (expanded: boolean, label: string) =>
        expanded
          ? t("sidebar.dateHeader.toggleTitle.collapse", { label })
          : t("sidebar.dateHeader.toggleTitle.expand", { label }),
    },
    misc: {
      workspaceTablist: t("sidebar.misc.workspaceTablist"),
      pinnedApps: t("sidebar.misc.pinnedApps"),
      dismissNotice: t("sidebar.misc.dismissNotice"),
      hostServiceNotice: (label: string) => t("sidebar.misc.hostServiceNotice", { label }),
      destinationUnavailable: (label: string) =>
        t("sidebar.misc.destinationUnavailable", { label }),
      agentsLabel: t("sidebar.misc.agentsLabel"),
    },
    devices: {
      fleetHome: t("sidebar.devices.fleetHome"),
      pairRemote: t("sidebar.devices.pairRemote"),
      attentionQueue: t("sidebar.devices.attentionQueue"),
      setupInbox: t("sidebar.devices.setupInbox"),
      isolationCheck: t("sidebar.devices.isolationCheck"),
      observer: t("sidebar.devices.observer"),
      attention: (count: number) =>
        count > 0
          ? t("sidebar.devices.attention.withCount", { count })
          : t("sidebar.devices.attention.empty"),
      executionLane: t("sidebar.devices.executionLane"),
      executionLaneHint: t("sidebar.devices.executionLaneHint"),
      remoteRunsInView: (count: number) =>
        count === 1
          ? t("sidebar.devices.remoteRunsInView.one", { count })
          : t("sidebar.devices.remoteRunsInView.many", { count }),
      noRemoteRuns: t("sidebar.devices.noRemoteRuns"),
      fleetShape: t("sidebar.devices.fleetShape"),
      fleetShapeHint: t("sidebar.devices.fleetShapeHint"),
      remotesPairedOrActive: (count: number) =>
        count === 1
          ? t("sidebar.devices.remotesPairedOrActive.one", { count })
          : t("sidebar.devices.remotesPairedOrActive.many", { count }),
      startWithFirstRemote: t("sidebar.devices.startWithFirstRemote"),
      observerFeed: t("sidebar.devices.observerFeed"),
      observerFeedHint: t("sidebar.devices.observerFeedHint"),
      issuesWaiting: (count: number) =>
        count === 1
          ? t("sidebar.devices.issuesWaiting.one", { count })
          : t("sidebar.devices.issuesWaiting.many", { count }),
      observerQuiet: t("sidebar.devices.observerQuiet"),
    },
    notices: {
      sectionLabel: t("sidebar.notices.sectionLabel"),
      toggleLabel: t("sidebar.notices.toggleLabel"),
      newBadge: t("sidebar.notices.newBadge"),
      dismissTitle: t("sidebar.notices.dismissTitle"),
      dismissAria: (label: string) => t("sidebar.notices.dismissAria", { label }),
      cardRole: t("sidebar.notices.cardRole"),
      dotsLabel: t("sidebar.notices.dotsLabel"),
      showDot: (index: number, total: number, label: string) =>
        t("sidebar.notices.showDot", { index, label, total }),
      status: (index: number, total: number, label: string) =>
        t("sidebar.notices.status", { index, label, total }),
      defaultCta: t("sidebar.notices.defaultCta"),
      cards: {
        "google-search-ended-v1": {
          label: t("sidebar.notices.cards.google-search-ended-v1.label"),
          title: t("sidebar.notices.cards.google-search-ended-v1.title"),
          description: t("sidebar.notices.cards.google-search-ended-v1.description"),
          cta: t("sidebar.notices.cards.google-search-ended-v1.cta"),
        },
        "file-deletion-disabled-v1": {
          label: t("sidebar.notices.cards.file-deletion-disabled-v1.label"),
          title: t("sidebar.notices.cards.file-deletion-disabled-v1.title"),
          description: t("sidebar.notices.cards.file-deletion-disabled-v1.description"),
          cta: t("sidebar.notices.cards.file-deletion-disabled-v1.cta"),
        },
        "composer-predictions-v1": {
          label: t("sidebar.notices.cards.composer-predictions-v1.label"),
          title: t("sidebar.notices.cards.composer-predictions-v1.title"),
          description: t("sidebar.notices.cards.composer-predictions-v1.description"),
          cta: t("sidebar.notices.cards.composer-predictions-v1.cta"),
        },
        "meshy-3d-v1": {
          label: t("sidebar.notices.cards.meshy-3d-v1.label"),
          title: t("sidebar.notices.cards.meshy-3d-v1.title"),
          description: t("sidebar.notices.cards.meshy-3d-v1.description"),
          cta: t("sidebar.notices.cards.meshy-3d-v1.cta"),
        },
        "use-cases-gallery-v1": {
          label: t("sidebar.notices.cards.use-cases-gallery-v1.label"),
          title: t("sidebar.notices.cards.use-cases-gallery-v1.title"),
          description: t("sidebar.notices.cards.use-cases-gallery-v1.description"),
        },
      },
    },
    errors: {
      pinError: t("sidebar.errors.pinError"),
      archiveError: t("sidebar.errors.archiveError"),
      loadBotsError: t("sidebar.errors.loadBotsError"),
    },
    sections: {
      nameLabel: t("sidebar.sections.nameLabel"),
      actionsFor: (name: string) => t("sidebar.sections.actionsFor", { name }),
      menuLabel: (name: string) => t("sidebar.sections.menuLabel", { name }),
      renameSection: t("sidebar.sections.renameSection"),
      moveUp: t("sidebar.sections.moveUp"),
      moveDown: t("sidebar.sections.moveDown"),
      removeSection: t("sidebar.sections.removeSection"),
      moveToSection: t("sidebar.sections.moveToSection"),
      takeOutOfSection: t("sidebar.sections.takeOutOfSection"),
      newSectionName: t("sidebar.sections.newSectionName"),
      sectionNamePlaceholder: t("sidebar.sections.sectionNamePlaceholder"),
      newSection: t("sidebar.sections.newSection"),
    },
    archived: {
      label: t("sidebar.archived.label"),
      backToSessions: t("sidebar.archived.backToSessions"),
      title: t("sidebar.archived.title"),
      loadingLabel: t("sidebar.archived.loadingLabel"),
      restoredMessage: (title: string) => t("sidebar.archived.restoredMessage", { title }),
      open: t("sidebar.archived.open"),
      noMatching: t("sidebar.archived.noMatching"),
      noArchived: t("sidebar.archived.noArchived"),
      loadOlderHint: t("sidebar.archived.loadOlderHint"),
      tryDifferent: t("sidebar.archived.tryDifferent"),
      stayHere: t("sidebar.archived.stayHere"),
      loadingMore: t("sidebar.archived.loadingMore"),
      loadMore: t("sidebar.archived.loadMore"),
      notAvailable: t("sidebar.archived.notAvailable"),
      loadError: t("sidebar.archived.loadError"),
      unarchiveError: t("sidebar.archived.unarchiveError"),
      unarchiveErrorWithMessage: (message: string) =>
        t("sidebar.archived.unarchiveErrorWithMessage", { message }),
      unarchiveLabel: (title: string) => t("sidebar.archived.unarchiveLabel", { title }),
      restoring: t("sidebar.archived.restoring"),
      unarchive: t("sidebar.archived.unarchive"),
      archivedAtTitle: (when: string) => t("sidebar.archived.archivedAtTitle", { when }),
      justNow: t("sidebar.archived.justNow"),
      minAgo: (count: number) => t("sidebar.archived.minAgo", { count }),
      hourAgo: (count: number) => t("sidebar.archived.hourAgo", { count }),
    },
  };
}

export const sidebarCopy = {
  en: sidebarText(createTranslator("en"), "en-US"),
  "es-ES": sidebarText(createTranslator("es-ES"), "es-ES"),
};
