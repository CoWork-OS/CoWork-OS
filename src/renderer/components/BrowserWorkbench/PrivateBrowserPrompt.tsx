import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LockKeyhole } from "lucide-react";
import type {
  BrowserVaultAnswer,
  BrowserVaultFields,
  BrowserVaultKind,
  BrowserVaultPrompt,
} from "../../../shared/browser-vault";
import "./private-browser-prompt.css";
import { hasHostMethod } from "../../host/browser-capabilities";
import { getLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

const SECRET_FIELDS = new Set(["password", "otpSecret", "cardNumber", "cvc", "code"]);

const FIELD_LABEL_KEYS: Record<BrowserVaultKind, Record<string, CatalogStringKey>> = {
  login: {
    username: "browserWorkbench.vault.fields.emailOrUsername",
    password: "browserWorkbench.vault.fields.password",
    otpSecret: "browserWorkbench.vault.fields.otpSecret",
  },
  payment: {
    cardholder: "browserWorkbench.vault.fields.cardholder",
    cardNumber: "browserWorkbench.vault.fields.cardNumber",
    expMonth: "browserWorkbench.vault.fields.expMonth",
    expYear: "browserWorkbench.vault.fields.expYear",
    cvc: "browserWorkbench.vault.fields.securityCode",
    postalCode: "browserWorkbench.vault.fields.billingPostalCode",
  },
  address: {
    name: "browserWorkbench.vault.fields.fullName",
    addressLine1: "browserWorkbench.vault.fields.addressLine1",
    addressLine2: "browserWorkbench.vault.fields.addressLine2",
    city: "browserWorkbench.vault.fields.city",
    state: "browserWorkbench.vault.fields.stateOrRegion",
    postalCode: "browserWorkbench.vault.fields.postalCode",
    country: "browserWorkbench.vault.fields.countryCode",
  },
};

export function PrivateBrowserPromptDialog({
  prompt,
  onRespond,
  onDismiss,
}: {
  prompt: BrowserVaultPrompt;
  onRespond: (answer: BrowserVaultAnswer | null) => Promise<boolean>;
  onDismiss?: () => void;
}) {
  const { language, t } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  const [fields, setFields] = useState<BrowserVaultFields>({});
  const canRemember = prompt.canRemember !== false;
  const [remember, setRemember] = useState(canRemember);
  const shouldRemember = canRemember && remember;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const host = new URL(prompt.origin).host;
  const labels: Record<string, string> =
    prompt.kind === "unlock"
      ? { password: t("browserWorkbench.vault.fields.masterPassword") }
      : prompt.kind === "code"
        ? { code: t("browserWorkbench.vault.fields.verificationCode") }
        : prompt.kind === "card_code"
          ? { cvc: t("browserWorkbench.vault.fields.securityCode") }
          : Object.fromEntries(
              Object.entries(FIELD_LABEL_KEYS[prompt.kind]).map(([field, key]) => [field, t(key)]),
            );
  const manager = prompt.source === "onepassword" ? "1Password" : "Bitwarden";
  const title =
    prompt.kind === "unlock"
      ? t("browserWorkbench.vault.titleUnlock", { manager })
      : prompt.kind === "code"
        ? t("browserWorkbench.vault.titleVerification", { host })
        : prompt.kind === "card_code"
          ? t("browserWorkbench.vault.titleCardCode", { host })
          : prompt.kind === "login"
            ? t("browserWorkbench.vault.titleSignIn", { host })
            : prompt.kind === "payment"
              ? t("browserWorkbench.vault.titlePayment", { host })
              : t("browserWorkbench.vault.titleAddress", { host });
  const send = async (answer: BrowserVaultAnswer | null) => {
    flushSync(() => {
      setFields({});
      setBusy(true);
      setError("");
    });
    try {
      const accepted = await onRespond(answer);
      if (!accepted) {
        setError(translate(getLanguage(), "browserWorkbench.vault.expiredError"));
      }
    } catch {
      setError(translate(getLanguage(), "browserWorkbench.vault.submitError"));
    } finally {
      setFields({});
      setBusy(false);
    }
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        void send(null);
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, []);
  useEffect(
    () => () => {
      // Acknowledge only after the cleared UI has had a chance to paint. The main-process
      // privacy lease remains active across IPC response, unmount, and compositor work.
      requestAnimationFrame(() => requestAnimationFrame(() => onDismiss?.()));
    },
    [prompt.id],
  );
  return (
    <div
      className="modal-overlay browser-private-overlay"
      data-private-input="true"
      lang={language}
    >
      <form
        ref={formRef}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const nodes = formRef.current?.querySelectorAll<HTMLElement>(
            "input:not(:disabled), button:not(:disabled)",
          );
          if (!nodes?.length) return;
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        className="browser-private-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="browser-private-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void send({ fields: { ...fields }, remember: shouldRemember });
        }}
      >
        <LockKeyhole size={22} aria-hidden="true" />
        <h2 id="browser-private-title">{title}</h2>
        <p>
          {t("browserWorkbench.vault.destination")} <strong>{prompt.origin}</strong>
        </p>
        <p>{t("browserWorkbench.vault.securityNote")}</p>
        {prompt.kind === "login" && <p>{t("browserWorkbench.vault.savedUsernames")}</p>}
        {prompt.kind === "unlock" && prompt.source === "onepassword" && (
          <p>{t("browserWorkbench.vault.onePasswordEmpty")}</p>
        )}
        {Object.entries(labels).map(([field, label], index) => (
          <label key={field}>
            <span>{label}</span>
            <input
              autoFocus={index === 0}
              aria-label={label}
              type={SECRET_FIELDS.has(field) ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
              required={
                prompt.kind === "login"
                  ? ["username", "password"].includes(field)
                  : prompt.kind === "code" ||
                      prompt.kind === "card_code" ||
                      (prompt.kind === "unlock" && prompt.source === "bitwarden")
                    ? true
                    : prompt.kind === "payment"
                      ? ["cardNumber", "expMonth", "expYear", "cvc"].includes(field)
                      : prompt.kind === "address"
                        ? ["addressLine1", "city", "postalCode", "country"].includes(field)
                        : false
              }
              value={fields[field] || ""}
              disabled={busy}
              onChange={(event) =>
                setFields((current) => ({ ...current, [field]: event.target.value }))
              }
            />
          </label>
        ))}
        {["login", "payment", "address"].includes(prompt.kind) && canRemember && (
          <label className="browser-private-remember">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            {t("browserWorkbench.vault.remember")}
          </label>
        )}
        {["login", "payment", "address"].includes(prompt.kind) && !canRemember && (
          <p>{t("browserWorkbench.vault.oneUseNotice")}</p>
        )}
        {prompt.kind === "unlock" && <p>{t("browserWorkbench.vault.managerCliHint")}</p>}
        {prompt.kind === "payment" && <p>{t("browserWorkbench.vault.paymentHint")}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="browser-private-actions">
          <button type="button" disabled={busy} onClick={() => void send(null)}>
            {t("browserWorkbench.common.cancel")}
          </button>
          <button type="submit" disabled={busy}>
            {busy
              ? t("browserWorkbench.vault.continuing")
              : prompt.kind === "unlock"
                ? t("browserWorkbench.common.unlock")
                : prompt.kind === "login"
                  ? shouldRemember
                    ? t("browserWorkbench.vault.saveAndSignIn")
                    : t("browserWorkbench.vault.signInOnce")
                  : t("browserWorkbench.vault.continuePrivately")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Mounted outside chat: no composer, task message, draft persistence, or analytics path. */
export function PrivateBrowserPrompts() {
  const [prompts, setPrompts] = useState<BrowserVaultPrompt[]>([]);
  useEffect(() => {
    if (!hasHostMethod("listBrowserVaultPrompts")) return;
    let disposed = false;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const next = await window.electronAPI.listBrowserVaultPrompts?.();
        if (!disposed && request === revision) setPrompts(next || []);
      } catch {
        if (!disposed) setPrompts([]);
      }
    };
    const unsubscribe = hasHostMethod("onBrowserVaultPromptChanged")
      ? window.electronAPI.onBrowserVaultPromptChanged?.(() => void refresh())
      : undefined;
    void refresh();
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);
  const prompt = prompts[0];
  return prompt ? (
    <PrivateBrowserPromptDialog
      key={prompt.id}
      prompt={prompt}
      onDismiss={() => {
        void window.electronAPI.dismissBrowserVaultPrompt(prompt.id);
      }}
      onRespond={async (answer) => {
        const result = await window.electronAPI.respondBrowserVaultPrompt(prompt.id, answer);
        if (result.success)
          setPrompts((current) => current.filter((item) => item.id !== prompt.id));
        return result.success;
      }}
    />
  ) : null;
}
