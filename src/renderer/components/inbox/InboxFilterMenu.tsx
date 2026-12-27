import { ListFilter, Sparkles } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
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
  const { t, language } = useTranslation();
  const activeCount = activeFilterCount(filters);
  return (
    <Popover
      className="ibx-pop--filter"
      lang={language}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={["ibx-filter-btn", open || activeCount > 0 ? "is-active" : ""]
            .filter(Boolean)
            .join(" ")}
          onClick={toggle}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={filterButtonTitle(language, filters)}
          data-active-filters={activeCount}
        >
          <ListFilter size={14} />
          <span>{t("inbox.filter.button")}</span>
          {activeCount > 0 && <span className="ibx-filter-badge">{activeCount}</span>}
        </button>
      )}
    >
      {() => (
        <>
          <div className="ibx-pop-section">
            <div className="ibx-pop-head">
              <div className="ibx-pop-title">{t("inbox.filter.category")}</div>
              {activeCount > 0 && (
                <button type="button" className="ibx-pop-clear" onClick={onClearFilters}>
                  {t("inbox.filter.clear")}
                </button>
              )}
            </div>
            <div className="ibx-pop-body">
              <div
                className="ibx-chip-row"
                role="group"
                aria-label={t("inbox.filter.byCategoryAria")}
              >
                {INBOX_CATEGORY_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="ibx-chip"
                    aria-pressed={filters.category === option.id}
                    onClick={() => onChangeFilters({ ...filters, category: option.id })}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section" role="group" aria-label={t("inbox.filter.focus")}>
            <div className="ibx-pop-title">{t("inbox.filter.focus")}</div>
            {INBOX_FOCUS_OPTIONS.map((option) => (
              <MenuItem
                key={option.id}
                label={t(option.labelKey)}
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
            <div className="ibx-pop-title">{t("inbox.filter.topic")}</div>
            <div className="ibx-pop-body">
              <div className="ibx-chip-row" role="group" aria-label={t("inbox.filter.byTopicAria")}>
                {INBOX_DOMAIN_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="ibx-chip"
                    aria-pressed={filters.domain === option.id}
                    onClick={() => onChangeFilters({ ...filters, domain: option.id })}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section">
            <div className="ibx-pop-title">{t("inbox.filter.sortAndLayout")}</div>
            <div className="ibx-pop-body ibx-pop-stack">
              <div
                className="ibx-segmented ibx-segmented--block"
                role="group"
                aria-label={t("inbox.filter.sortAria")}
              >
                {(
                  [
                    { id: "recent", labelKey: "inbox.filter.sortRecent" },
                    { id: "priority", labelKey: "inbox.filter.sortPriority" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={sort === option.id}
                    onClick={() => onChangeSort(option.id)}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
              <div
                className="ibx-segmented ibx-segmented--block"
                role="group"
                aria-label={t("inbox.filter.layoutAria")}
                title={t("inbox.filter.layoutTodayHint", {
                  needsAction: t("inbox.today.needsAction"),
                  goodToKnow: t("inbox.today.goodToKnow"),
                })}
              >
                {(
                  [
                    { id: "classic", labelKey: "inbox.filter.layoutClassic" },
                    { id: "today", labelKey: "inbox.filter.layoutToday" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={layout === option.id}
                    onClick={() => onChangeLayout(option.id)}
                  >
                    {t(option.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ibx-pop-section">
            <MenuItem
              label={t("inbox.filter.reclassify")}
              icon={<Sparkles size={14} />}
              onSelect={onReclassifyBacklog}
              disabled={reclassifyDisabled}
              title={t("inbox.filter.reclassifyHint")}
            />
          </div>
        </>
      )}
    </Popover>
  );
}
