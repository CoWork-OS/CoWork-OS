import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, EllipsisVertical } from "lucide-react";

import { MAX_SECTION_NAME_CHARS } from "../../utils/sidebar-sections";
import "./sidebar-sections.css";

/**
 * A section the person made in the sidebar: its name and session count, a click to fold it,
 * and a "…" menu to rename, move or remove it.
 */
export function SidebarSectionHeader({
  name,
  count,
  expanded,
  filtering = false,
  first,
  last,
  onToggle,
  onRename,
  onMove,
  onRemove,
}: {
  name: string;
  count: number;
  expanded: boolean;
  filtering?: boolean;
  first: boolean;
  last: boolean;
  onToggle: () => void;
  onRename: (name: string) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const ref = useRef<HTMLDivElement>(null);
  const { language, t } = useTranslation();

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (renaming) {
    return (
      <form
        className="sidebar-user-section sidebar-user-section-rename"
        lang={language}
        onSubmit={(event) => {
          event.preventDefault();
          onRename(draft);
          setRenaming(false);
        }}
      >
        <input
          className="sidebar-user-section-input"
          aria-label={t("sidebar.sections.nameLabel")}
          value={draft}
          maxLength={MAX_SECTION_NAME_CHARS}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            onRename(draft);
            setRenaming(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setRenaming(false);
          }}
        />
      </form>
    );
  }

  return (
    <div className="sidebar-user-section" ref={ref}>
      <button
        type="button"
        className="sidebar-user-section-toggle"
        aria-expanded={expanded}
        disabled={filtering}
        onClick={onToggle}
      >
        {expanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <span className="sidebar-user-section-name">{name}</span>
        <span className="sidebar-user-section-count">{count}</span>
      </button>
      <button
        type="button"
        className={`sidebar-navigation-section-action${menuOpen ? " active" : ""}`}
        aria-label={t("sidebar.sections.actionsFor", { name })}
        lang={language}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(event) => {
          event.stopPropagation();
          setMenuOpen((open) => !open);
        }}
      >
        <EllipsisVertical size={16} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {menuOpen && (
        <div
          className="task-item-menu sidebar-user-section-menu"
          role="menu"
          aria-label={t("sidebar.sections.menuLabel", { name })}
          lang={language}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="sidebar-workspace-menu-option"
            onClick={() => {
              setMenuOpen(false);
              setDraft(name);
              setRenaming(true);
            }}
          >
            {t("sidebar.sections.renameSection")}
          </button>
          {!first && (
            <button
              type="button"
              role="menuitem"
              className="sidebar-workspace-menu-option"
              onClick={() => {
                setMenuOpen(false);
                onMove(-1);
              }}
            >
              {t("sidebar.sections.moveUp")}
            </button>
          )}
          {!last && (
            <button
              type="button"
              role="menuitem"
              className="sidebar-workspace-menu-option"
              onClick={() => {
                setMenuOpen(false);
                onMove(1);
              }}
            >
              {t("sidebar.sections.moveDown")}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="sidebar-workspace-menu-option danger"
            onClick={() => {
              setMenuOpen(false);
              onRemove();
            }}
          >
            {t("sidebar.sections.removeSection")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * "Move to section" inside a session's "…" menu: the sections (the current one checked), taking
 * it out of its section, and making a new section with it in.
 */
export function SessionSectionMenuItems({
  sections,
  currentSectionId,
  onMove,
  onCreate,
}: {
  sections: ReadonlyArray<{ id: string; name: string }>;
  currentSectionId?: string;
  onMove: (sectionId: string | null) => void;
  onCreate: (name: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const { language, t } = useTranslation();

  return (
    <div
      className="sidebar-session-section-items"
      role="group"
      aria-label={t("sidebar.sections.moveToSection")}
      lang={language}
    >
      <div className="sidebar-session-section-label">{t("sidebar.sections.moveToSection")}</div>
      {sections.map((section) => (
        <button
          key={section.id}
          type="button"
          role="menuitemradio"
          aria-checked={section.id === currentSectionId}
          className="sidebar-workspace-menu-option sidebar-session-section-option"
          onClick={() => onMove(section.id === currentSectionId ? null : section.id)}
        >
          <span className="sidebar-session-section-check" aria-hidden="true">
            {section.id === currentSectionId ? "✓" : ""}
          </span>
          {section.name}
        </button>
      ))}
      {currentSectionId && (
        <button
          type="button"
          role="menuitem"
          className="sidebar-workspace-menu-option sidebar-session-section-option"
          onClick={() => onMove(null)}
        >
          <span className="sidebar-session-section-check" aria-hidden="true" />
          {t("sidebar.sections.takeOutOfSection")}
        </button>
      )}
      {creating ? (
        <form
          className="sidebar-session-section-new"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) onCreate(draft);
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <input
            className="sidebar-user-section-input"
            aria-label={t("sidebar.sections.newSectionName")}
            placeholder={t("sidebar.sections.sectionNamePlaceholder")}
            value={draft}
            maxLength={MAX_SECTION_NAME_CHARS}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
        </form>
      ) : (
        <button
          type="button"
          role="menuitem"
          className="sidebar-workspace-menu-option sidebar-session-section-option"
          onClick={(event) => {
            event.stopPropagation();
            setCreating(true);
          }}
        >
          <span className="sidebar-session-section-check" aria-hidden="true">
            +
          </span>
          {t("sidebar.sections.newSection")}
        </button>
      )}
    </div>
  );
}
