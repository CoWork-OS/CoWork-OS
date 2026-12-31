import { useState } from "react";
import { setUsageLimits, useUsageLimits } from "../../state/usage-limit-store";
import { plainError } from "../PullRequestFollowUp/PullRequestWatchControl";

/** Settings > AI & Models: what happens to sessions that stop at a plan's usage limit. */
export function UsageLimitSetting() {
  const { available, always } = useUsageLimits();
  const [error, setError] = useState("");
  if (!available) return null;
  const change = (on: boolean) => {
    setError("");
    void Promise.resolve(window.electronAPI.setAlwaysContinueAfterLimit(on))
      .then(setUsageLimits)
      .catch((reason: unknown) => setError(plainError(reason, "Couldn't save this.")));
  };
  return (
    <div className="settings-section">
      <h3>Usage limits</h3>
      <label className="settings-label" style={{ display: "flex", gap: "8px" }}>
        <input
          type="checkbox"
          checked={always}
          onChange={(event) => change(event.target.checked)}
        />
        Continue sessions after a usage limit resets
      </label>
      <p className="settings-hint">
        Off by default. When a plan runs out, the session waits and then goes on with the same model
        while CoWork OS is open. This works only if the provider says when its limit resets. Claude
        Code and agents you added never continue by themselves.
      </p>
      {error && (
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
