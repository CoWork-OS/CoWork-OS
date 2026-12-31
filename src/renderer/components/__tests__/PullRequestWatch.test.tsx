import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizePullRequest, type PullRequestRef } from "../../../shared/pull-request-follow-up";
import { newPullRequestWatch, type PullRequestWatch } from "../../../shared/pull-request-watch";
import { PullRequestDetails } from "../PullRequestFollowUp/PullRequestChips";
import { plainError } from "../PullRequestFollowUp/PullRequestWatchControl";
import { PullRequestWatchList } from "../work/PullRequestWatchList";

const PR: PullRequestRef = {
  url: "https://github.com/acme/widgets/pull/42",
  owner: "acme",
  repo: "widgets",
  number: 42,
};
const status = (conclusion: string, body: Record<string, unknown> = {}) =>
  summarizePullRequest(
    {
      number: 42,
      url: PR.url,
      title: "Add widgets",
      state: "OPEN",
      mergeable: "MERGEABLE",
      headRefOid: "a".repeat(40),
      baseRefName: "main",
      statusCheckRollup: [{ name: "unit", status: "COMPLETED", conclusion }],
      comments: [],
      reviews: [],
      ...body,
    },
    PR,
    Date.now(),
  )!;
const watch = (changes: Partial<PullRequestWatch>): PullRequestWatch => ({
  ...newPullRequestWatch("task-1", PR, 0),
  ...changes,
});
const details = (props: Partial<Parameters<typeof PullRequestDetails>[0]>) =>
  renderToStaticMarkup(
    <PullRequestDetails
      taskId="task-1"
      pr={PR}
      result={{ ok: true, status: status("FAILURE") }}
      loading={false}
      canWatch
      onRefresh={() => undefined}
      onClose={() => undefined}
      {...props}
    />,
  );
const withApi = () =>
  vi.stubGlobal("window", {
    electronAPI: {
      sendMessage: vi.fn(),
      mergePullRequest: vi.fn(),
      removeMergedCheckout: vi.fn(),
    },
  });

afterEach(() => vi.unstubAllGlobals());

describe("watching from the pull request's details", () => {
  it("offers to watch, and says who fixes problems", () => {
    withApi();
    expect(details({})).toContain("Watch until it can merge");
    expect(details({})).toContain("asks this session to fix problems");
    expect(details({ askable: false })).toContain("This session only takes messages from you");
    expect(details({ canWatch: false })).not.toContain("Watch until it can merge");
    expect(
      details({ result: { ok: true, status: status("SUCCESS", { state: "MERGED" }) } }),
    ).not.toContain("Watch until it can merge");
  });

  it("doesn't offer a second repair while the session is on it", () => {
    withApi();
    const fixing = details({ watch: watch({ phase: "fixing", problems: ["failing_checks"] }) });
    expect(fixing).toContain("The session is on it: checks are failing.");
    expect(fixing).toContain("Stop watching");
    expect(fixing).not.toContain("Fix failing checks");
    const stuck = details({
      watch: watch({ phase: "needs_you", reason: "not_fixed", problems: ["failing_checks"] }),
    });
    expect(stuck).toContain("Keep going");
    expect(stuck).toContain("Fix failing checks");
    const failed = details({
      watch: watch({ phase: "needs_you", reason: "session_failed", problems: ["failing_checks"] }),
    });
    expect(failed).toContain("Open it to continue.");
    expect(failed).not.toContain("Keep going");
  });

  it("offers Merge only when nothing stands in the way", () => {
    withApi();
    expect(details({})).not.toContain("Merge…");
    expect(details({ result: { ok: true, status: status("SUCCESS") } })).toContain("Merge…");
    const unknown = status("SUCCESS", { mergeable: "UNKNOWN" });
    expect(details({ result: { ok: true, status: unknown } })).not.toContain("Merge…");
    // A guest's window can't watch or merge.
    expect(
      details({ result: { ok: true, status: status("SUCCESS") }, canWatch: false }),
    ).not.toContain("Merge…");
  });

  it("says what became of the checkout after the merge, and asks only where it must", () => {
    withApi();
    const merged = status("SUCCESS", { state: "MERGED" });
    const kept = {
      state: "kept" as const,
      text: "Checkout kept: dist/ exists only there.",
      removal: "a".repeat(64),
    };
    const shown = details({ result: { ok: true, status: merged, checkout: kept } });
    expect(shown).toContain("dist/ exists only there");
    expect(shown).toContain("Remove checkout…");
    const busy = { state: "kept" as const, text: "Checkout kept: in use.", busy: true as const };
    expect(details({ result: { ok: true, status: merged, checkout: busy } })).not.toContain(
      "Remove checkout…",
    );
    // A guest's window neither sees nor removes the owner's checkout.
    expect(
      details({ result: { ok: true, status: merged, checkout: kept }, canWatch: false }),
    ).not.toContain("dist/");
  });

  it("shows the app's own words of a refused request", () => {
    const error = new Error(
      "Error invoking remote method 'pull-request-watch:start': Error: This session is archived.",
    );
    expect(plainError(error, "Couldn't start.")).toBe("This session is archived.");
    expect(plainError(null, "Couldn't start.")).toBe("Couldn't start.");
  });
});

describe("the list in Work", () => {
  it("puts what needs the person first", () => {
    withApi();
    const other = { ...PR, number: 7, url: "https://github.com/acme/gears/pull/7", repo: "gears" };
    const html = renderToStaticMarkup(
      <PullRequestWatchList
        watches={[
          watch({ status: status("SUCCESS") }),
          watch({ pr: other, phase: "needs_you", reason: "session_waiting" }),
        ]}
        tasks={[]}
        onOpenTask={() => undefined}
      />,
    );
    expect(html.indexOf("acme/gears #7")).toBeLessThan(html.indexOf("acme/widgets #42"));
    expect(html).toContain("The session is waiting for your answer.");
  });
});
