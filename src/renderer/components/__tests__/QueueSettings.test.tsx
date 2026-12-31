import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { showLanguage } from "../../i18n/language";
import { WatchdogSettingsSection } from "../WatchdogSettingsSection";
import { QueueSettingsLoadFailure, QueueSettingsSaveFeedback } from "../QueueSettings";

describe("QueueSettings load errors", () => {
  it("renders a visible retryable error instead of queue defaults when the host read fails", () => {
    const markup = renderToStaticMarkup(
      React.createElement(QueueSettingsLoadFailure, {
        message: "Queue settings could not be read.",
        onRetry: () => {},
      }),
    );

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Could not load queue settings: Queue settings could not be read.");
    expect(markup).toContain(">Retry</button>");
  });

  it("renders save failures as an alert and only shows saved state after confirmation", () => {
    const failure = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, {
        error: "The host could not save these values.",
        saved: false,
      }),
    );
    expect(failure).toContain('role="alert"');
    expect(failure).toContain("The host could not save these values.");

    const success = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, { error: null, saved: true }),
    );
    expect(success).toContain('role="status"');
    expect(success).toContain("Queue settings saved.");
  });
});

describe("QueueSettings text catalog", () => {
  afterEach(async () => {
    await showLanguage("en");
    vi.unstubAllGlobals();
  });

  it("reads its text from the catalog, so the test language brackets it", async () => {
    vi.stubGlobal("window", {
      electronAPI: { getWatchdogSettings: () => {}, saveWatchdogSettings: () => {} },
      localStorage: { getItem: () => null, setItem: () => {} },
    });
    await showLanguage("en-XA");

    const failure = renderToStaticMarkup(
      React.createElement(QueueSettingsLoadFailure, { message: "boom", onRetry: () => {} }),
    );
    expect(failure).toContain("[Çöüld ñöt löád qüéüé šéttíñgš: boom");
    expect(failure).not.toContain(">Retry</button>");

    const saved = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, { error: null, saved: true }),
    );
    expect(saved).toContain("[Qüéüé šéttíñgš šávéd.");

    const watchdog = renderToStaticMarkup(React.createElement(WatchdogSettingsSection));
    expect(watchdog).toContain("[Prögréšš Wátçhdög");
    expect(watchdog).not.toContain("<h3>Progress Watchdog</h3>");
  });
});
