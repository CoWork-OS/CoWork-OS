import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { splitForMiddleTruncation, TruncatedText } from "../TruncatedText";

describe("splitForMiddleTruncation", () => {
  it("keeps the last word and the extension of a hyphenated file name", () => {
    expect(splitForMiddleTruncation("Northwind-services-agreement-signed.pdf")).toEqual({
      head: "Northwind-services-agreement",
      tail: "-signed.pdf",
    });
  });

  it("keeps the last characters when the last word is long", () => {
    expect(splitForMiddleTruncation("quarterlyreportfinalversion.docx")).toEqual({
      head: "quarterlyreportfinalv",
      tail: "ersion.docx",
    });
  });

  it("treats a long or leading dot part as no extension", () => {
    expect(splitForMiddleTruncation(".env.production-overrides")).toEqual({
      head: ".env.production",
      tail: "-overrides",
    });
    expect(splitForMiddleTruncation("archive.backupcopyofthings")).toEqual({
      head: "archive.backupcopyof",
      tail: "things",
    });
  });

  it("leaves a short name whole", () => {
    expect(splitForMiddleTruncation("a.pdf")).toEqual({ head: "a.pdf", tail: "" });
    expect(splitForMiddleTruncation("package.json")).toEqual({ head: "package.json", tail: "" });
  });
});

describe("TruncatedText", () => {
  it("renders the middle mode as a shrinking head and a fixed tail", () => {
    const html = renderToStaticMarkup(
      <TruncatedText mode="middle" text="Acme-services-redline.docx" className="tile-name" />,
    );
    expect(html).toBe(
      '<span class="truncated-text truncated-text-middle tile-name" title="Acme-services-redline.docx">' +
        '<span class="truncated-text-head">Acme-services</span>' +
        '<span class="truncated-text-tail">-redline.docx</span></span>',
    );
  });

  it("isolates a path left to right inside the start-cut box", () => {
    const html = renderToStaticMarkup(<TruncatedText mode="start" text="/Users/me/src/app.tsx" />);
    expect(html).toBe(
      '<span class="truncated-text truncated-text-start" title="/Users/me/src/app.tsx">' +
        '<bdi dir="ltr">/Users/me/src/app.tsx</bdi></span>',
    );
  });

  it("keeps a given tooltip and can omit it", () => {
    expect(renderToStaticMarkup(<TruncatedText mode="end" text="Title" title="Full" />)).toContain(
      'title="Full"',
    );
    expect(
      renderToStaticMarkup(<TruncatedText mode="end" text="Title" title={null} />),
    ).not.toContain("title=");
  });
});
