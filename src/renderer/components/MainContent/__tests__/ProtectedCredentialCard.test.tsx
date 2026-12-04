import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildProtectedCredentialQuestion,
  readProtectedCredentialTarget,
} from "../../../../shared/protected-credential-card";
import type { InputRequest } from "../../../../shared/types";
import { ProtectedCredentialCard } from "../ProtectedCredentialCard";
import { parseHostList } from "../../SecretsSettings/SecretsSettingsPanel";

const request = (name = "GitHub token"): InputRequest =>
  ({
    id: "req-1",
    taskId: "task-1",
    status: "pending",
    requestedAt: 1,
    questions: [
      buildProtectedCredentialQuestion({
        requestId: "cred-1",
        name,
        destinations: ["api.github.com", "uploads.github.com"],
      }),
    ],
  }) as InputRequest;

const render = (input = request()) =>
  renderToStaticMarkup(
    createElement(ProtectedCredentialCard, { request: input, onDecline: () => {} }),
  );

describe("ProtectedCredentialCard", () => {
  it("names the secret and every host it may be sent to, with a masked field", () => {
    const html = render();
    // The hosts lead; the name the agent chose comes second.
    expect(html).toMatch(/Add a secret for <span><code>api\.github\.com<\/code>/);
    expect(html).toContain("The task calls it “GitHub token”");
    expect(html).toContain("<code>api.github.com</code>");
    expect(html).toContain("<code>uploads.github.com</code>");
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain("the agent never sees it");
    expect(html).toContain("Not now");
  });

  it("flattens, shortens and cleans the name the agent chose", () => {
    const target = readProtectedCredentialTarget(request(`A\nvery ${"long ".repeat(40)}name`));
    expect(target?.name).not.toContain("\n");
    expect(target?.name.length).toBeLessThanOrEqual(80);
    // A right-to-left override can't flip how the name reads.
    const rlo = String.fromCharCode(0x202e);
    expect(readProtectedCredentialTarget(request(`moc.buhtig${rlo} token`))?.name).toBe(
      "moc.buhtig token",
    );
  });

  it("renders nothing for a request that is not a secret card", () => {
    expect(render({ ...request(), questions: [] } as InputRequest)).toBe("");
  });
});

describe("Secrets settings host list", () => {
  it("takes hosts from commas, spaces and addresses", () => {
    expect(parseHostList("api.github.com, https://Uploads.GitHub.com/x  api.github.com")).toEqual([
      "api.github.com",
      "uploads.github.com",
    ]);
    expect(parseHostList("  ")).toEqual([]);
  });
});
