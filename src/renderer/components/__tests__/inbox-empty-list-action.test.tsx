import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyListAction } from "../InboxAgentPanel";

const nothing = () => {};

describe("the button under an empty inbox list", () => {
  it("offers to connect a mailbox, not to sync, when there is none", () => {
    const html = renderToStaticMarkup(
      <EmptyListAction noMailbox onConnectMailbox={nothing} onSync={nothing} />,
    );
    expect(html).toContain("Connect a mailbox");
    expect(html).not.toContain("Sync now");
  });

  it("still offers to sync a connected mailbox", () => {
    const html = renderToStaticMarkup(
      <EmptyListAction noMailbox={false} onConnectMailbox={nothing} onSync={nothing} />,
    );
    expect(html).toContain("Sync now");
    expect(html).not.toContain("Connect a mailbox");
  });
});
