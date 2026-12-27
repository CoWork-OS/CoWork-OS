import { useState, useEffect, useCallback } from "react";
import { FileText, X } from "lucide-react";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import {
  buildGenericLegalWorkflowFollowUp,
  buildGenericLegalWorkflowInitialValues,
  buildLegalDemandIntakeFollowUp,
  buildLegalDemandIntakeInitialValues,
  type GenericLegalWorkflowFormValues,
  type LegalDemandIntakeFormValues,
  type LegalWorkflowInvocation,
} from "../../utils/legal-demand-intake";

const LEGAL_DEMAND_TYPE_OPTIONS: Array<{
  value: string;
  titleKey: CatalogStringKey;
  descriptionKey: CatalogStringKey;
}> = [
  {
    value: "payment",
    titleKey: "conversationCard.legalIntake.demand.type.payment.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.payment.description",
  },
  {
    value: "breach-cure",
    titleKey: "conversationCard.legalIntake.demand.type.breachCure.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.breachCure.description",
  },
  {
    value: "cease-desist",
    titleKey: "conversationCard.legalIntake.demand.type.ceaseDesist.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.ceaseDesist.description",
  },
  {
    value: "employment-separation",
    titleKey: "conversationCard.legalIntake.demand.type.employmentSeparation.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.employmentSeparation.description",
  },
  {
    value: "preservation",
    titleKey: "conversationCard.legalIntake.demand.type.preservation.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.preservation.description",
  },
  {
    value: "other",
    titleKey: "conversationCard.legalIntake.demand.type.other.title",
    descriptionKey: "conversationCard.legalIntake.demand.type.other.description",
  },
];

const LEGAL_DEMAND_TONE_OPTIONS = ["measured", "assertive", "aggressive"];
const LEGAL_DEMAND_TONE_KEYS: Record<string, CatalogStringKey> = {
  measured: "conversationCard.legalIntake.demand.tone.measured",
  assertive: "conversationCard.legalIntake.demand.tone.assertive",
  aggressive: "conversationCard.legalIntake.demand.tone.aggressive",
};
const LEGAL_DEMAND_RESPONSE_WINDOWS = [
  "7 days",
  "14 days",
  "21 days",
  "30 days",
  "Per contract / other",
];
const LEGAL_DEMAND_RESPONSE_WINDOW_KEYS: Record<string, CatalogStringKey> = {
  "7 days": "conversationCard.legalIntake.demand.responseWindow.days7",
  "14 days": "conversationCard.legalIntake.demand.responseWindow.days14",
  "21 days": "conversationCard.legalIntake.demand.responseWindow.days21",
  "30 days": "conversationCard.legalIntake.demand.responseWindow.days30",
  "Per contract / other": "conversationCard.legalIntake.demand.responseWindow.perContract",
};
const LEGAL_DEMAND_MARKINGS = [
  "None",
  "Without prejudice",
  "Without prejudice save as to costs",
  "Not sure - flag for review",
];
const LEGAL_DEMAND_MARKING_KEYS: Record<string, CatalogStringKey> = {
  None: "conversationCard.legalIntake.demand.marking.none",
  "Without prejudice": "conversationCard.legalIntake.demand.marking.withoutPrejudice",
  "Without prejudice save as to costs":
    "conversationCard.legalIntake.demand.marking.withoutPrejudiceCosts",
  "Not sure - flag for review": "conversationCard.legalIntake.demand.marking.notSure",
};

export function LegalDemandIntakePromptCard({
  prompt,
  onSubmit,
  onDismiss,
}: {
  prompt: string;
  onSubmit: (message: string) => void;
  onDismiss: () => void;
}) {
  const { language, t } = useTranslation();
  const [values, setValues] = useState<LegalDemandIntakeFormValues>(() =>
    buildLegalDemandIntakeInitialValues(prompt),
  );

  useEffect(() => {
    setValues(buildLegalDemandIntakeInitialValues(prompt));
  }, [prompt]);

  const updateValue = useCallback((field: keyof LegalDemandIntakeFormValues, value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
  }, []);

  const renderChip = (field: keyof LegalDemandIntakeFormValues, value: string, label = value) => (
    <button
      key={`${field}-${value}`}
      type="button"
      className={`legal-intake-chip ${values[field] === value ? "selected" : ""}`}
      onClick={() => updateValue(field, value)}
    >
      {label}
    </button>
  );

  const renderTextarea = (
    field: keyof LegalDemandIntakeFormValues,
    placeholder: string,
    rows = 3,
  ) => (
    <textarea
      className="legal-intake-textarea"
      rows={rows}
      value={String(values[field] || "")}
      placeholder={placeholder}
      onChange={(event) => updateValue(field, event.target.value)}
    />
  );

  const canSubmit = values.title.trim().length > 0;

  return (
    <section
      className="legal-intake-card"
      aria-label={t("conversationCard.legalIntake.demand.regionAria")}
      lang={language}
    >
      <header className="legal-intake-card-header">
        <div className="legal-intake-card-title">
          <FileText size={18} aria-hidden="true" />
          <span>{t("conversationCard.legalIntake.demand.regionAria")}</span>
        </div>
        <button
          type="button"
          className="legal-intake-dismiss"
          onClick={onDismiss}
          aria-label={t("conversationCard.legalIntake.demand.dismissAria")}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="legal-intake-card-body">
        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.titleLabel")}</span>
          {renderTextarea("title", t("conversationCard.legalIntake.demand.titlePlaceholder"), 2)}
        </label>

        <div className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.kindLabel")}</span>
          <div className="legal-intake-type-grid">
            {LEGAL_DEMAND_TYPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`legal-intake-type-option ${values.demandType === option.value ? "selected" : ""}`}
                onClick={() => updateValue("demandType", option.value)}
              >
                <span className="legal-intake-type-title">{t(option.titleKey)}</span>
                <span className="legal-intake-type-description">{t(option.descriptionKey)}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.demand.senderLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.sender}
            placeholder={t("conversationCard.legalIntake.demand.senderPlaceholder")}
            onChange={(event) => updateValue("sender", event.target.value)}
          />
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.demand.recipientLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.recipient}
            placeholder={t("conversationCard.legalIntake.demand.recipientPlaceholder")}
            onChange={(event) => updateValue("recipient", event.target.value)}
          />
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.relationshipLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.relationship}
            placeholder={t("conversationCard.legalIntake.demand.relationshipPlaceholder")}
            onChange={(event) => updateValue("relationship", event.target.value)}
          />
        </label>

        <div className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.toneLabel")}</span>
          <div className="legal-intake-chip-row">
            {LEGAL_DEMAND_TONE_OPTIONS.map((tone) =>
              renderChip("tone", tone, t(LEGAL_DEMAND_TONE_KEYS[tone])),
            )}
          </div>
          {renderTextarea(
            "toneRationale",
            t("conversationCard.legalIntake.demand.toneRationalePlaceholder"),
            2,
          )}
        </div>

        <div className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.responseWindowLabel")}</span>
          <div className="legal-intake-chip-row">
            {LEGAL_DEMAND_RESPONSE_WINDOWS.map((window) =>
              renderChip("responseWindow", window, t(LEGAL_DEMAND_RESPONSE_WINDOW_KEYS[window])),
            )}
          </div>
        </div>

        <div className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.markingLabel")}</span>
          <div className="legal-intake-chip-row">
            {LEGAL_DEMAND_MARKINGS.map((marking) =>
              renderChip("settlementMarking", marking, t(LEGAL_DEMAND_MARKING_KEYS[marking])),
            )}
          </div>
        </div>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.triggeringEventLabel")}</span>
          {renderTextarea(
            "triggeringEvent",
            t("conversationCard.legalIntake.demand.triggeringEventPlaceholder"),
            4,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.legalBasisLabel")}</span>
          {renderTextarea(
            "legalBasis",
            t("conversationCard.legalIntake.demand.legalBasisPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.desiredOutcomeLabel")}</span>
          {renderTextarea(
            "desiredOutcome",
            t("conversationCard.legalIntake.demand.desiredOutcomePlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.priorOutreachLabel")}</span>
          {renderTextarea(
            "priorOutreach",
            t("conversationCard.legalIntake.demand.priorOutreachPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.demand.deliveryLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.delivery}
            placeholder={t("conversationCard.legalIntake.demand.deliveryPlaceholder")}
            onChange={(event) => updateValue("delivery", event.target.value)}
          />
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.demand.signerLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.signer}
            placeholder={t("conversationCard.legalIntake.demand.signerPlaceholder")}
            onChange={(event) => updateValue("signer", event.target.value)}
          />
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.demand.copiesLabel")}</span>
          {renderTextarea("copies", t("conversationCard.legalIntake.demand.copiesPlaceholder"), 2)}
          {renderTextarea(
            "seedDocs",
            t("conversationCard.legalIntake.demand.seedDocsPlaceholder"),
            2,
          )}
          {renderTextarea(
            "strategicNotes",
            t("conversationCard.legalIntake.demand.strategicNotesPlaceholder"),
            3,
          )}
        </label>
      </div>

      <footer className="legal-intake-card-footer">
        <span className="legal-intake-footer-note">
          {t("conversationCard.legalIntake.demand.footerNote")}
        </span>
        <button
          type="button"
          className="legal-intake-submit"
          disabled={!canSubmit}
          onClick={() => onSubmit(buildLegalDemandIntakeFollowUp(values))}
        >
          {t("conversationCard.legalIntake.continueTask")}
        </button>
      </footer>
    </section>
  );
}

export function GenericLegalWorkflowPromptCard({
  invocation,
  onSubmit,
  onDismiss,
}: {
  invocation: LegalWorkflowInvocation;
  onSubmit: (message: string) => void;
  onDismiss: () => void;
}) {
  const { language, t } = useTranslation();
  const [values, setValues] = useState<GenericLegalWorkflowFormValues>(() =>
    buildGenericLegalWorkflowInitialValues(invocation),
  );

  useEffect(() => {
    setValues(buildGenericLegalWorkflowInitialValues(invocation));
  }, [invocation]);

  const updateValue = useCallback((field: keyof GenericLegalWorkflowFormValues, value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
  }, []);

  const renderTextarea = (
    field: keyof GenericLegalWorkflowFormValues,
    placeholder: string,
    rows = 3,
  ) => (
    <textarea
      className="legal-intake-textarea"
      rows={rows}
      value={String(values[field] || "")}
      placeholder={placeholder}
      onChange={(event) => updateValue(field, event.target.value)}
    />
  );

  const hasAnyContext = Object.values(values).some((value) => value.trim().length > 0);
  const commandLabel = invocation.commandName
    ? `/${invocation.commandName}`
    : t("conversationCard.legalIntake.workflow.fallbackName");

  return (
    <section
      className="legal-intake-card"
      aria-label={t("conversationCard.legalIntake.workflow.regionAria")}
      lang={language}
    >
      <header className="legal-intake-card-header">
        <div className="legal-intake-card-title">
          <FileText size={18} aria-hidden="true" />
          <span>{t("conversationCard.legalIntake.workflow.title")}</span>
          <span className="legal-intake-command-pill">{commandLabel}</span>
        </div>
        <button
          type="button"
          className="legal-intake-dismiss"
          onClick={onDismiss}
          aria-label={t("conversationCard.legalIntake.workflow.dismissAria")}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="legal-intake-card-body">
        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.matterTitleLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.matterTitle}
            placeholder={t("conversationCard.legalIntake.workflow.matterTitlePlaceholder")}
            onChange={(event) => updateValue("matterTitle", event.target.value)}
          />
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.workflow.jurisdictionLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.jurisdiction}
            placeholder={t("conversationCard.legalIntake.workflow.jurisdictionPlaceholder")}
            onChange={(event) => updateValue("jurisdiction", event.target.value)}
          />
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.workflow.roleLabel")}</span>
          <input
            className="legal-intake-input"
            value={values.roleOrSide}
            placeholder={t("conversationCard.legalIntake.workflow.rolePlaceholder")}
            onChange={(event) => updateValue("roleOrSide", event.target.value)}
          />
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.objectiveLabel")}</span>
          {renderTextarea(
            "objective",
            t("conversationCard.legalIntake.workflow.objectivePlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.keyFactsLabel")}</span>
          {renderTextarea(
            "keyFacts",
            t("conversationCard.legalIntake.workflow.keyFactsPlaceholder"),
            4,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.documentsLabel")}</span>
          {renderTextarea(
            "documents",
            t("conversationCard.legalIntake.workflow.documentsPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.workflow.deadlinesLabel")}</span>
          {renderTextarea(
            "deadlines",
            t("conversationCard.legalIntake.workflow.deadlinesPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field">
          <span>{t("conversationCard.legalIntake.workflow.stakeholdersLabel")}</span>
          {renderTextarea(
            "stakeholders",
            t("conversationCard.legalIntake.workflow.stakeholdersPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.constraintsLabel")}</span>
          {renderTextarea(
            "constraints",
            t("conversationCard.legalIntake.workflow.constraintsPlaceholder"),
            3,
          )}
        </label>

        <label className="legal-intake-field legal-intake-field-full">
          <span>{t("conversationCard.legalIntake.workflow.outputLabel")}</span>
          {renderTextarea(
            "outputPreferences",
            t("conversationCard.legalIntake.workflow.outputPlaceholder"),
            3,
          )}
        </label>
      </div>

      <footer className="legal-intake-card-footer">
        <span className="legal-intake-footer-note">
          {t("conversationCard.legalIntake.workflow.footerNote")}
        </span>
        <button
          type="button"
          className="legal-intake-submit"
          disabled={!hasAnyContext}
          onClick={() => onSubmit(buildGenericLegalWorkflowFollowUp(invocation, values))}
        >
          {t("conversationCard.legalIntake.continueTask")}
        </button>
      </footer>
    </section>
  );
}
