import { createContext, useContext, useEffect, useState } from "react";
import type { PersonalAppField, PersonalAppValue } from "../../../shared/personal-apps";
import { useTranslation } from "../../i18n/useTranslation";

type Option = { id: string; label: string };
export const PersonalAppCollectionContext = createContext<{
  collectionId?: string;
  findOptions?: (collectionId: string, search: string) => Promise<Option[]>;
}>({});

export function RelationInput({
  field,
  value,
  currentLabel,
  onChange,
}: {
  field: PersonalAppField;
  value: PersonalAppValue | undefined;
  currentLabel?: string;
  onChange: (value: PersonalAppValue) => void;
}) {
  const { findOptions } = useContext(PersonalAppCollectionContext);
  const { t, language } = useTranslation();
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [chosen, setChosen] = useState<Option>();
  const [error, setError] = useState(false);
  const target = field.targetCollectionId;
  useEffect(() => {
    if (!findOptions || !target) return;
    let active = true;
    const timer = window.setTimeout(
      () => {
        void findOptions(target, search).then(
          (matches) => {
            if (active) {
              setOptions(matches);
              setError(false);
            }
          },
          () => {
            if (active) setError(true);
          },
        );
      },
      search ? 180 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [findOptions, search, target]);
  const option =
    typeof value === "string" && !options.some((match) => match.id === value)
      ? {
          id: value,
          label:
            chosen?.id === value
              ? chosen.label
              : (currentLabel ?? t("personalApps.relations.current")),
        }
      : undefined;
  return (
    <span className="pa-stack" lang={language}>
      <input
        type="search"
        aria-label={t("personalApps.relations.searchAria", { field: field.label })}
        placeholder={t("personalApps.relations.searchPlaceholder")}
        maxLength={512}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <select
        aria-label={field.label}
        required={field.required}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => {
          setChosen(options.find((match) => match.id === event.target.value));
          onChange(event.target.value || null);
        }}
      >
        <option value="">
          {field.required
            ? t("personalApps.relations.choosePlaceholder")
            : t("personalApps.relations.noLinked")}
        </option>
        {option && <option value={option.id}>{option.label}</option>}
        {options.map((match) => (
          <option key={match.id} value={match.id}>
            {match.label}
          </option>
        ))}
      </select>
      {error && <small role="alert">{t("personalApps.relations.loadError")}</small>}
    </span>
  );
}
