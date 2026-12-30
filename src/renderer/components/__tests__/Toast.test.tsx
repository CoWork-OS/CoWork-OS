import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ToastNotification } from "../../../shared/types";
import { ToastContainer } from "../Toast";

const draw = (toast: Omit<ToastNotification, "id">) =>
  renderToStaticMarkup(<ToastContainer toasts={[{ id: "a", ...toast }]} onDismiss={vi.fn()} />);

describe("ToastContainer", () => {
  it.each(["success", "error", "warning", "info"] as const)("draws an icon for %s", (type) => {
    const html = draw({ type, title: "Saved" });
    expect(html).toMatch(new RegExp(`<svg[^>]*toast-icon-${type}"`));
    // The status was once a typed character, and a warning showed "?".
    expect(html.replace(/<[^>]*>/g, "")).toBe("Saved");
  });

  it("draws the star instead of the status icon when asked", () => {
    const html = draw({ type: "info", icon: "star", title: "Enjoying CoWork OS?" });
    expect(html).toMatch(/<svg[^>]*lucide-star[^>]*toast-icon-star"/);
    expect(html).not.toContain("toast-icon-info");
  });

  it("always offers a labelled close button and marks a secondary action", () => {
    const html = draw({
      type: "info",
      title: "Two files were created",
      actions: [
        { label: "Open", callback: vi.fn() },
        { label: "Show in Finder", callback: vi.fn(), variant: "secondary" },
      ],
    });
    expect(html).toContain('aria-label="Dismiss notification"');
    expect(html).toMatch(/toast-action-btn-primary">Open</);
    expect(html).toMatch(/toast-action-btn-secondary">Show in Finder</);
  });
});
