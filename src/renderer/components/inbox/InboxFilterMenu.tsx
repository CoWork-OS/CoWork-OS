import { ListFilter, Sparkles } from "lucide-react";
import { MenuItem, Popover } from "./InboxMenu";
import {
  INBOX_CATEGORY_OPTIONS,
  INBOX_DOMAIN_OPTIONS,
  INBOX_FOCUS_OPTIONS,
  activeFilterCount,
  filterButtonTitle,
  type InboxLayout,
  type InboxListFilters,
  type InboxSort,
} from "./inbox-triage";

/**
 * One Filter control for everything that used to sit above the list: category, focus and
 * topic filters (which narrow the list), plus sort and the Classic / Today layout (which
 * only change its order and grouping). It shows how many filters are on and can clear them.
 */
export function InboxFilterMenu({
  filters,
  sort,
  layout,
  focusCounts,
  onChangeFilters,
  onClearFilters,
  onChangeSort,
  onChangeLayout,
  onReclassifyBacklog,
  reclassifyDisabled,
}: {
  filters: InboxListFilters;
  sort: InboxSort;
  layout: InboxLayout;
  focusCounts: Partial<Record<NonNullable<InboxListFilters["focus"]>, number>>;
  onChangeFilters: (next: InboxListFilters) => void;
  onClearFilters: () => void;
  onChangeSort: (sort: InboxSort) => void;
  onChangeLayout: (layout: InboxLayout) => void;
  onReclassifyBacklog: () => void;
  reclassifyDisabled?: boolean;
}) {
  const activeCount = activeFilterCount(filters);
  return (
    <Popover
      className="ibx-pop--filter"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={["ibx-filter-btn", open || activeCount > 0 ? "is-active" : ""]
            .filter(Boolean)
            .join(" ")}
          onClick={toggle}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={filterButtonTitle(filters)}
          data-active-filters={activeCount}
        >
          <ListFilter size={14} />
          <span>Filter</span>
          {activeCount > 0 && <span className="ibx-filter-badge">{activeCount}</span>}
        </button>
      )}
    >
      {() => (
        <>
          <div className="ibx-pop-section">
            <div className="ibx-pop-head">
              <div className="ibx-pop-title">Category</div>
              {activeCount > 0 && (
                <button type="button" className="ibx-pop-clear" onClick={onClearFilters}>
                  Clear filters
                </button>
              )}
            </div>
            <div className="ibx-pop-body">
              <div className="ibx-chip-row" role="group" aria-label="Filter by category">
                {INBOX_CATEGORY_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="ibx-chip"
                    aria-pressed={filters.category === option.id}
                    onClick={() => onChangeFilters({ ...filters, category: option.id })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section" role="group" aria-label="Focus">
            <div className="ibx-pop-title">Focus</div>
            {INBOX_FOCUS_OPTIONS.map((option) => (
              <MenuItem
                key={option.id}
                label={option.label}
                checked={filters.focus === option.id}
                meta={focusCounts[option.id] ? focusCounts[option.id] : undefined}
                onSelect={() =>
                  onChangeFilters({
                    ...filters,
                    focus: filters.focus === option.id ? null : option.id,
                  })
                }
              />
            ))}
          </div>
          <div className="ibx-pop-section">
            <div className="ibx-pop-title">Topic</div>
            <div className="ibx-pop-body">
              <div className="ibx-chip-row" role="group" aria-label="Filter by topic">
                {INBOX_DOMAIN_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="ibx-chip"
                    aria-pressed={filters.domain === option.id}
                    onClick={() => onChangeFilters({ ...filters, domain: option.id })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section">
            <div className="ibx-pop-title">Sort and layout</div>
            <div className="ibx-pop-body ibx-pop-stack">
              <div className="ibx-segmented ibx-segmented--block" role="group" aria-label="Sort">
                {(
                  [
                    { id: "recent", label: "Recent" },
                    { id: "priority", label: "Priority" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={sort === option.id}
                    onClick={() => onChangeSort(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div
                className="ibx-segmented ibx-segmented--block"
                role="group"
                aria-label="Layout"
                title="Today groups the list into lanes such as Needs action and Good to know"
              >
                {(
                  [
                    { id: "classic", label: "Classic" },
                    { id: "today", label: "Today" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={layout === option.id}
                    onClick={() => onChangeLayout(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section">
            <MenuItem
              label="Reclassify backlog"
              icon={<Sparkles size={14} />}
              onSelect={onReclassifyBacklog}
              disabled={reclassifyDisabled}
              title="Re-run AI triage on threads already in the mailbox"
            />
          </div>
        </>
      )}
    </Popover>
  );
}
