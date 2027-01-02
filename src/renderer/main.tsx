import React from "react";
import ReactDOM from "react-dom/client";
import "./react-refresh-ignored-exports";
import { App } from "./App";
import { startInSavedLanguage } from "./i18n/language";
import { AttentionSnapshotProvider } from "./hooks/useAttentionSnapshot";
import { acceptLocalDigits } from "./utils/forgiving-input";
import "./styles/index.css";
import "./styles/browser-workbench.css";
import "./components/right-panel.css";
import "./styles/calm-theme.css";
import "./styles/text-direction.css";
import "./styles/color-themes.css";

acceptLocalDigits(document);

startInSavedLanguage(() =>
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      {/* One shared needs-you queue for Today, Work, Team, the bell and the sidebar. */}
      <AttentionSnapshotProvider>
        <App />
      </AttentionSnapshotProvider>
    </React.StrictMode>,
  ),
);
