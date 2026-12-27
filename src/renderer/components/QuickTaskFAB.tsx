import { useTranslation } from "../i18n/useTranslation";
import { useState, useRef, useEffect } from "react";

interface QuickTaskFABProps {
  onCreateTask: (prompt: string) => void;
  disabled?: boolean;
}

export function QuickTaskFAB({ onCreateTask, disabled }: QuickTaskFABProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const { language, t } = useTranslation();

  useEffect(() => {
    if (isOpen && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isOpen]);

  const handleSubmit = () => {
    if (prompt.trim()) {
      onCreateTask(prompt.trim());
      setPrompt("");
      setIsOpen(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    } else if (e.key === "Escape") {
      setIsOpen(false);
      setPrompt("");
    }
  };

  return (
    <div className="quick-task-fab-container" lang={language}>
      {isOpen && (
        <div className="quick-task-input-popup">
          <input
            ref={inputRef}
            type="text"
            className="quick-task-input"
            placeholder={t("taskStart.placeholder")}
            aria-label={t("taskStart.placeholder")}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button
            className="quick-task-submit"
            onClick={handleSubmit}
            disabled={!prompt.trim()}
            aria-label={t("taskStart.submitLabel")}
          >
            +
          </button>
        </div>
      )}
      <button
        className={`quick-task-fab ${isOpen ? "open" : ""}`}
        onClick={() => setIsOpen(!isOpen)}
        disabled={disabled}
        title={t("taskStart.title")}
        aria-label={t("taskStart.title")}
        aria-expanded={isOpen}
      >
        <span className="fab-icon" aria-hidden="true">
          {isOpen ? "x" : "+"}
        </span>
      </button>
    </div>
  );
}

export default QuickTaskFAB;
