import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "../../components/MarkdownRenderer";
import { textDirection, titleDirection } from "../text-direction";

const render = (markdown: string) =>
  renderToStaticMarkup(React.createElement(MarkdownRenderer, { children: markdown }));

describe("textDirection", () => {
  it.each([
    ["an Arabic sentence", "تم إصلاح الخطأ.", "rtl"],
    ["a Hebrew sentence", "הבאג תוקן.", "rtl"],
    ["a Persian sentence", "خطا برطرف شد.", "rtl"],
    ["Arabic that opens with a product name", "React هي مكتبة لبناء الواجهات", "rtl"],
    ["Arabic with many English names", "استخدم React Testing Library و Vitest", "rtl"],
    ["Arabic in quotes and nothing else", "«أريد قهوة»", "rtl"],
    ["English that quotes Arabic", "Say: «أريد قهوة كبيرة بدون سكر، مع كأس ماء بارد»", "ltr"],
    ["English with an Arabic word", "The word سلام means peace.", "ltr"],
    ["Turkish", "Hata düzeltildi.", "ltr"],
    ["numbers only", "12:30", null],
  ])("reads %s", (_name, text, expected) => {
    expect(textDirection(text)).toBe(expected);
  });

  it("marks only right-to-left titles", () => {
    expect(titleDirection("إصلاح تسجيل الدخول")).toBe("rtl");
    expect(titleDirection("Fix sign-in")).toBeUndefined();
  });
});

describe("rehypeTextDirection", () => {
  it("leaves left-to-right text as it was", () => {
    expect(render("# Title\n\n- one\n- two\n\n> quote")).not.toMatch(/dir=|text-own-direction/);
  });

  it("turns paragraphs, headings and quotes", () => {
    expect(render("# العنوان\n\nتم الإصلاح.\n\nDone.")).toBe(
      '<h1 dir="rtl">العنوان</h1>\n<p dir="rtl">تم الإصلاح.</p>\n<p>Done.</p>',
    );
    expect(render("> تم الإصلاح.")).toBe('<blockquote dir="rtl">\n<p>تم الإصلاح.</p>\n</blockquote>');
  });

  it("turns a whole list, and keeps an item in another language by its marker", () => {
    expect(render("1. افتح الملف\n2. Run the tests\n3. احفظ التغييرات")).toBe(
      '<ol dir="rtl">\n<li>افتح الملف</li>\n<li class="text-own-direction text-in-right-to-left">Run the tests</li>\n<li>احفظ التغييرات</li>\n</ol>',
    );
  });

  it("keeps an English list that quotes Arabic left to right", () => {
    const html = render(
      "1. Open the shop page.\n2. Say: «أريد قهوة كبيرة بدون سكر»\n3. Say: «كم السعر اليوم؟»",
    );
    expect(html).not.toMatch(/dir=|text-own-direction/);
  });

  it("judges a nested list by its own items", () => {
    const html = render("- افتح الملف\n  - first\n  - second\n- احفظ التغييرات");
    expect(html).toContain('<ul dir="rtl">\n<li>افتح الملف\n<ul dir="ltr">');
  });

  it("turns a table and keeps code out of the decision", () => {
    expect(render("| الاسم | الحالة |\n| --- | --- |\n| الدخول | تم |")).toContain(
      '<table dir="rtl">',
    );
    expect(render("شغّل `npm run build --workspace app`")).toContain('<p dir="rtl">');
    expect(render('```\nconst name = "سلام";\n```')).not.toContain("dir=");
  });
});
