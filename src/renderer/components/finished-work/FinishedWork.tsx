import { useEffect, useId, useState } from "react";
import {
  ArrowsInIcon,
  ArrowsOutIcon,
  ArrowUpLeftIcon,
  BooksIcon,
  CodeIcon,
  DownloadSimpleIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  FlowArrowIcon,
  GlobeIcon,
  PresentationChartIcon,
  TableIcon,
} from "@phosphor-icons/react";
import { useTranslation } from "../../i18n/useTranslation";
import { examples, type ExampleId } from "./examples";
import { Email, emailText, Research, researchText } from "./Correspondence";
import { Software, Automation } from "./InteractiveExamples";
import { Document, Presentation, Spreadsheet } from "./OfficeExamples";
import deck from "./samples/april-order.pptx?url";
import book from "./samples/studio-sales.xlsx?url";
import doc from "./samples/door-team.docx?url";
import page from "./samples/ondas.html?raw";
import bill from "./samples/split-bill.ts?raw";
import log from "./samples/door-log.ts?raw";
import "./finished-work.css";

function Website() {
  // This is a fixed, bundled page. Scripts and navigation stay disabled.
  // Same-origin access lets the surrounding dialog handle Escape inside the frame.
  return (
    <iframe
      title="Ondas listening nights"
      sandbox="allow-same-origin"
      srcDoc={page}
      onLoad={({ currentTarget: frame }) => {
        frame.contentDocument?.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            frame.closest("dialog")?.requestClose();
          }
        });
      }}
    />
  );
}

const previews = {
  presentation: {
    icon: PresentationChartIcon,
    render: Presentation,
    file: "april-order.pptx",
    url: deck,
  },
  spreadsheet: { icon: TableIcon, render: Spreadsheet, file: "studio-sales.xlsx", url: book },
  website: { icon: GlobeIcon, render: Website, file: "ondas.html", text: page },
  research: { icon: BooksIcon, render: Research, file: "workshop.md", text: researchText },
  document: { icon: FileTextIcon, render: Document, file: "door-team.docx", url: doc },
  email: { icon: EnvelopeSimpleIcon, render: Email, file: "delivery-quote.txt", text: emailText },
  software: { icon: CodeIcon, render: Software, file: "split-bill.ts", text: bill },
  automation: { icon: FlowArrowIcon, render: Automation, file: "door-log.ts", text: log },
};

function Download({ kind }: { kind: ExampleId }) {
  const { t } = useTranslation();
  const sample = previews[kind];
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    let href: string | undefined;
    async function prepare() {
      // Electron can read files in app.asar but Chromium's download manager
      // cannot copy them by path. Offer the bytes of just the selected example.
      let blob: Blob;
      if ("url" in sample) {
        const response = await fetch(sample.url, { signal: controller.signal });
        if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
          throw new Error("Missing example");
        }
        blob = await response.blob();
      } else {
        blob = new Blob([sample.text], { type: "text/plain;charset=utf-8" });
      }
      if (controller.signal.aborted) return;
      href = URL.createObjectURL(blob);
      setUrl(href);
    }
    void prepare().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (href) URL.revokeObjectURL(href);
    };
  }, [sample, failed]);
  if (failed) {
    return (
      <button type="button" onClick={() => setFailed(false)}>
        {t("home.finishedWork.retryFile")}
      </button>
    );
  }
  return (
    <a
      className="fw-download"
      download={sample.file}
      href={url}
      aria-label={t("home.finishedWork.download", { file: sample.file })}
    >
      <DownloadSimpleIcon size={16} aria-hidden="true" />
      {sample.file.endsWith(".ts")
        ? t("home.finishedWork.logicType", { ext: "TS" })
        : sample.file.split(".").at(-1)?.toUpperCase()}
    </a>
  );
}

interface FinishedWorkProps {
  onDraft?: (prompt: string) => void;
  expanded: boolean;
  onToggleSize: () => void;
}

function Detail({
  example,
  onDraft,
  expanded,
  onToggleSize,
}: FinishedWorkProps & { example: (typeof examples)[number] }) {
  const { t } = useTranslation();
  const [showDraft, setShowDraft] = useState(false);
  const { id, brief, format, lesson, draft } = example;
  const Preview = previews[id].render;
  const heading = useId();
  return (
    <section className="fw-detail" aria-labelledby={heading}>
      <div className="fw-heading">
        <h3 id={heading}>{brief}</h3>
        <Download kind={id} />
        {!showDraft && (
          <button
            type="button"
            className="fw-size"
            onClick={onToggleSize}
            aria-label={
              expanded
                ? t("home.finishedWork.backToExamples")
                : t("home.finishedWork.expandExample")
            }
            title={
              expanded
                ? t("home.finishedWork.backToExamples")
                : t("home.finishedWork.expandExample")
            }
          >
            {expanded ? (
              <ArrowsInIcon size={18} aria-hidden="true" />
            ) : (
              <ArrowsOutIcon size={18} aria-hidden="true" />
            )}
          </button>
        )}
      </div>
      <div
        hidden={showDraft}
        className={"fw-preview fw-preview-" + id}
        role="region"
        aria-label={t("home.finishedWork.formatExampleAria", { format })}
        tabIndex={0}
      >
        <Preview />
      </div>
      {showDraft && (
        <div
          className="fw-draft"
          role="region"
          aria-label={t("home.finishedWork.promptRegionAria")}
          aria-live="polite"
          tabIndex={0}
        >
          <h4>{t("home.finishedWork.yourDraft")}</h4>
          <p>{draft}</p>
          <details>
            <summary>{t("home.finishedWork.originalBrief")}</summary>
            <p>{example.assignment}</p>
          </details>
        </div>
      )}
      <p className="fw-lesson">{showDraft ? t("home.finishedWork.draftLesson") : lesson}</p>
      <div className="fw-actions">
        <button type="button" className="fw-toggle" onClick={() => setShowDraft(!showDraft)}>
          {showDraft ? t("home.finishedWork.backToExample") : t("home.finishedWork.viewPrompt")}
        </button>
        {onDraft && (
          <button type="button" className="fw-start" onClick={() => onDraft(draft)}>
            <ArrowUpLeftIcon size={17} aria-hidden="true" />
            {t("home.finishedWork.startDraft")}
          </button>
        )}
      </div>
    </section>
  );
}

export default function FinishedWork(props: FinishedWorkProps) {
  const { language, t } = useTranslation();
  const [example, setExample] = useState<(typeof examples)[number]>(examples[0]);
  const name = useId();
  return (
    <div className="finished-work" lang={language}>
      <div className="fw-navigation">
        <fieldset>
          <legend>{t("home.finishedWork.format")}</legend>
          {examples.map((item) => {
            const Icon = previews[item.id].icon;
            return (
              <label key={item.id}>
                <input
                  type="radio"
                  name={name}
                  value={item.id}
                  checked={item === example}
                  onChange={() => setExample(item)}
                />
                <Icon size={19} aria-hidden="true" />
                {item.format}
              </label>
            );
          })}
        </fieldset>
        <select
          aria-label={t("home.finishedWork.format")}
          value={example.id}
          onChange={(event) => setExample(examples[event.target.selectedIndex])}
        >
          {examples.map(({ id, format }) => (
            <option key={id} value={id}>
              {format}
            </option>
          ))}
        </select>
        <p>{t("home.finishedWork.allFictional")}</p>
      </div>
      <Detail key={example.id} example={example} {...props} />
    </div>
  );
}
