import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import {
  CLAUDE_CODE_CHATS,
  type OpenedOutsideChat,
  type OutsideChat,
  type OutsideChatList,
  type OutsideChatSource,
  type OutsideChatSources,
} from "../../../shared/outside-chats";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { AgentIcon } from "../AgentIcon";
import { useFullAccessConfirmation } from "../FullAccessConfirmationDialog";
import { LLMProviderIcon } from "../llm-provider-icons";
import { ModalDialog } from "../ModalDialog";
import { chatAge, filterChats, shortFolder } from "./chat-rows";
import type { ContinueChatRequest } from "./open-continue-chat";
import "./continue-chat.css";

/** What a source shows instead of its chats, until the person changed something in Settings. */
function whatItNeeds({ name, needs }: OutsideChatSource): string | null {
  if (needs === "turning_on") return `Turn on ${name} in Settings to continue its chats here.`;
  if (needs === "adding") {
    return `${name} works in CoWork through the separate Codex ACP adapter. Install it and add it in Settings to continue your ${name} chats here.`;
  }
  return null;
}

const SourceIcon = ({ source }: { source: OutsideChatSource }) =>
  source.program === "claude" ? (
    <LLMProviderIcon provider="claude-code" size={14} />
  ) : (
    <AgentIcon program={source.program} size={14} />
  );

/** Pick a chat from Claude Code or an added agent, and go on with it as a CoWork session. */
export default function ContinueChatDialog({
  request,
  onClose,
  onOpened,
  onOpenSettings,
}: {
  request: ContinueChatRequest;
  onClose: () => void;
  onOpened: (opened: OpenedOutsideChat) => void;
  onOpenSettings: (source: OutsideChatSource | null) => void;
}) {
  const [found, setFound] = useState<OutsideChatSources>();
  const [sourceId, setSourceId] = useState(request.source);
  const [lists, setLists] = useState<Record<string, OutsideChatList>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const [project, setProject] = useState(request.project);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [failure, setFailure] = useState("");
  const fullAccess = useFullAccessConfirmation();
  const list = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const listId = useId();

  useEffect(() => {
    closed.current = false;
    void window.electronAPI
      .getOutsideChatSources?.()
      .then((result) => {
        if (closed.current) return;
        setFound(result);
        setSourceId((chosen) => {
          const { sources } = result;
          if (sources.some(({ id }) => id === chosen)) return chosen;
          return (sources.find(({ needs }) => !needs) ?? sources[0])?.id;
        });
      })
      .catch((error: unknown) => {
        if (!closed.current) setFailure(ipcErrorMessage(error));
      });
    return () => {
      closed.current = true;
    };
  }, []);

  const source = found?.sources.find(({ id }) => id === sourceId);
  const needs = source && whatItNeeds(source);
  const chats = source && lists[source.id];
  const error = source && errors[source.id];
  const toAsk = Boolean(source && !source.needs && !chats);

  // Each program is asked only when the person looks at it, and once.
  useEffect(() => {
    if (!sourceId || !toAsk) return;
    void window.electronAPI
      .listOutsideChats?.({ source: sourceId })
      .then((result) => {
        if (!closed.current) setLists((known) => ({ ...known, [sourceId]: result }));
      })
      .catch((problem: unknown) => {
        if (!closed.current) {
          setErrors((known) => ({ ...known, [sourceId]: ipcErrorMessage(problem) }));
        }
      });
  }, [sourceId, toAsk, attempt]);

  const rows = useMemo(
    () => filterChats(chats?.chats ?? [], query, project?.id),
    [chats, query, project],
  );
  const selected = Math.min(cursor, rows.length - 1);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  const look = (id: string) => {
    setSourceId(id);
    setCursor(0);
    setFailure("");
  };

  const open = (chat: OutsideChat | undefined) => {
    if (!chat || !source || opening) return;
    // A chat with a session here opens that one, with the access it has.
    const confirm =
      source.id !== CLAUDE_CODE_CHATS && !chat.taskId && Boolean(found?.agentsNeedFullAccess);
    fullAccess.request(confirm, () => {
      setOpening(chat.id);
      setFailure("");
      void window.electronAPI
        .openOutsideChat?.({
          source: source.id,
          id: chat.id,
          ...(confirm ? { fullAccess: true } : {}),
        })
        .then((result) => {
          if (closed.current) return;
          onOpened(result);
          onClose();
        })
        .catch((problem: unknown) => {
          if (closed.current) return;
          setOpening(undefined);
          setFailure(ipcErrorMessage(problem));
        });
    });
  };

  const name = source?.name ?? "The program";
  let empty = "";
  if (found && found.sources.length === 0) {
    empty =
      "No Claude Code chats were found on this computer, and no agents are added. Add an agent in Settings to continue its chats here.";
  } else if (chats && rows.length === 0) {
    empty =
      chats.chats.length === 0
        ? `No ${name} chats that can be continued were found.`
        : project && !query.trim()
          ? `No ${name} chats in ${project.name}.`
          : "No chats match.";
  }

  return createPortal(
    <div
      className="continue-chat-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ModalDialog className="continue-chat" aria-label="Continue a chat" onClose={onClose}>
        <div className="continue-chat-search">
          <Search size={16} aria-hidden="true" />
          {project && (
            <button
              type="button"
              className="continue-chat-project"
              aria-label={`Only chats in ${project.name}. Show all`}
              onClick={() => {
                setProject(undefined);
                setCursor(0);
              }}
            >
              {project.name}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search chats"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows[selected] ? `${listId}-${selected}` : undefined}
            placeholder="Continue a chat…"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown") setCursor(Math.min(selected + 1, rows.length - 1));
              else if (event.key === "ArrowUp") setCursor(Math.max(selected - 1, 0));
              else if (event.key === "Enter") open(rows[selected]);
              else return;
              event.preventDefault();
            }}
          />
          <button
            type="button"
            className="continue-chat-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {found && found.sources.length > 1 && (
          <div className="continue-chat-sources" role="group" aria-label="Program">
            {found.sources.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={entry.id === sourceId}
                onClick={() => look(entry.id)}
              >
                <SourceIcon source={entry} />
                {entry.name}
              </button>
            ))}
          </div>
        )}
        <div className="continue-chat-list" ref={list}>
          {needs ? (
            <div className="continue-chat-empty">
              <p>{needs}</p>
              <button
                type="button"
                className="button-secondary button-small"
                onClick={() => onOpenSettings(source)}
              >
                Open Settings
              </button>
            </div>
          ) : error ? (
            <div className="continue-chat-empty">
              <p role="alert">{error}</p>
              <button
                type="button"
                className="button-secondary button-small"
                onClick={() => {
                  setErrors(({ [source.id]: _failed, ...others }) => others);
                  setAttempt((count) => count + 1);
                }}
              >
                Try again
              </button>
            </div>
          ) : empty ? (
            <div className="continue-chat-empty">
              <p role="status">{empty}</p>
              {found?.sources.length === 0 && (
                <button
                  type="button"
                  className="button-secondary button-small"
                  onClick={() => onOpenSettings(null)}
                >
                  Open Settings
                </button>
              )}
            </div>
          ) : !chats ? (
            !failure && (
              <p className="continue-chat-empty work-sweep" role="status">
                {source && source.program !== "claude" ? `Asking ${name}…` : "Looking for chats…"}
              </p>
            )
          ) : null}
          <div role="listbox" id={listId} aria-label={`${name} chats`} hidden={rows.length === 0}>
            {rows.map((chat, index) => (
              <button
                key={chat.id}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === selected}
                aria-busy={opening === chat.id}
                disabled={Boolean(opening)}
                className="continue-chat-row"
                onMouseMove={() => index !== selected && setCursor(index)}
                onClick={() => open(chat)}
              >
                <span className="continue-chat-title">{chat.title}</span>
                <span className="continue-chat-age">
                  {opening === chat.id ? "Opening…" : chatAge(chat.updatedAt)}
                </span>
                <span className="continue-chat-folder" title={chat.folder}>
                  {shortFolder(chat.folder)}
                </span>
                {(chat.taskId || chat.open) && (
                  <span className="continue-chat-state">
                    {chat.taskId ? "In CoWork" : "Open in another window"}
                  </span>
                )}
              </button>
            ))}
          </div>
          {chats?.more && rows.length > 0 && !query && (
            <p className="continue-chat-more">Older chats are not listed.</p>
          )}
        </div>
        {(failure || rows.length > 0) && (
          <footer className="continue-chat-note">
            {failure ? (
              <p role="alert">{failure}</p>
            ) : rows[selected]?.open && !rows[selected].taskId ? (
              <p>
                This chat is open in {name} right now. Close it there before you write here, or the
                two won’t see each other’s messages.
              </p>
            ) : (
              <p>
                CoWork goes on with the same chat, so {name} has it too. Nothing is sent until you
                write.
              </p>
            )}
          </footer>
        )}
      </ModalDialog>
      {fullAccess.dialog}
    </div>,
    document.body,
  );
}
