import { describe, expect, it } from "vitest";
import { detectsCorrection, detectsCorrectionAfterAnswer } from "../correction-detection";

/** Corrections in any message. */
const CLEAR = [
  "No, use the staging server",
  "Nope, use day.month.year dates.",
  "That's wrong, the totals are in column F",
  "That’s wrong",
  "That is wrong. Use 05.11.2026.",
  "That's not right, the totals should be at the top.",
  "Hmm, that isn't right. Prices should include VAT.",
  "I didn’t ask for a summary",
  "Not what I meant. Keep the tables.",
  "this isnt what i meant at all",
  "You forgot to run the tests. Helpers go in src/lib.",
  "Thanks, but you forgot to run the tests",
  "You left out the third quarter.",
  "Wrong folder. Helpers go in src/lib.",
  "Wrong date format. Use 05.11.2026 and put the totals first.",
  "I told you to keep the old file",
  "Hayır, öyle değil. Tabloları koru.",
  "HAYIR, YANLIŞ",
  "hayir, virgul yerine noktali virgul kullan",
  "Bu yanlış.",
  "Bu doğru değil, toplam 1.250 olması lazım.",
  "Yanlış anladın, sadece özet istedim",
  "Yanlış klasör. Yardımcılar src/lib içinde.",
  "Olmamış, toplamlar başta olmalı.",
  "Kaynakları eklemeyi unutmuşsun.",
  "Bunu istemedim",
  "İstediğim bu değil",
  "Tarihleri gün.ay.yıl yazmalıydın",
  "Öyle yapma, önce bana sor",
  "Doğrusu şöyle: önce yedek al",
];

/** Corrections only once there is an answer they can be about. */
const AFTER_ANSWER = [
  // A "no" or "but" with something to change after it
  "No, please use day.month.year dates.",
  "No, put it in src/lib/ and run the tests before you finish.",
  "No. Put it in src/lib.",
  "No, shorter. Keep every bullet under ten words.",
  "no the logo goes on the left",
  "Close, but the invite was only meant for the four leads",
  "Hayır, önce toplamları koy, tarihleri de 05.11.2026 gibi yaz.",
  "hayır önce toplamları koy",
  "Yok, önce özet gelsin, sonra detaylar.",
  "Tamam ama önce toplamlar",
  // Something is wrong with the result
  "Dates are in the wrong format, I need 05.11.2026. Also the totals go first.",
  "Not quite, totals first and dates as 05.11.2026.",
  "Too long. Keep every bullet under ten words.",
  "This is too formal, write it the way I talk.",
  "You used the old template again.",
  "That's the wrong template.",
  "This isn't the format we use.",
  "Bu bizim formatımız değil.",
  "the totals in column F don't add up",
  "I asked for a one-page summary, this is three pages.",
  "Tarih formatı yanlış, 05.11.2026 gibi yaz.",
  "Tablo eksik, mart ayı yok.",
  "Çok resmi olmuş, daha samimi bir dil kullan.",
  "Yine eski şablonu kullanmışsın",
  "Güzel ama testleri çalıştırmadın",
  "Ben tek sayfa istemiştim",
  // What holds from now on, or always
  "Next time put the totals first and use 05.11.2026 for dates.",
  "I want the sources in every report",
  "Kaynakları her raporda istiyorum",
  "From now on, save the exports in the reports folder.",
  "In my reports the totals always come first, and dates are 05.11.2026.",
  "We never use exclamation marks in customer emails.",
  "When I say summary, I mean half a page",
  "Bir dahaki sefere toplamları başa koy.",
  "Bundan sonra dosyaları reports klasörüne kaydet.",
  "Bizim raporlarda grafikler hep sağda durur.",
  "Müşteri maillerinde ünlem kullanmıyoruz.",
  // How the result should be
  "The dates should be like 05.11.2026. And totals first please.",
  "Helpers belong in src/lib, one file each.",
  "Don't put helpers in src.",
  "I'd rather have the sources at the end",
  "Tarihler 05.11.2026 şeklinde olmalı, toplamlar da en başta.",
  "Toplamlar en başta olsun",
  "Toplamlar başa gelecekti",
  "Ürün adlarını çevirme.",
];

const FOLLOW_UPS = [
  "Thanks, now send it to the team",
  "No.",
  "No thanks",
  "No, that's all",
  "no thats fine",
  "Nope, that's all",
  "No, not yet",
  "No, both.",
  "No, the first one is fine",
  "No, go ahead.",
  "No, leave it as it is.",
  "No, keep it.",
  "No, I'll do that myself.",
  "No, can you check the other file first?",
  "No problem, take your time.",
  "Thanks, but no need",
  "Now make a chart from it",
  "Should I send it?",
  "should i send it",
  "Is this wrong?",
  "What should be in the report?",
  "Tell me if anything is wrong",
  "Can you also add a summary?",
  "Find the mistakes in my draft",
  "Send me the file you made",
  "You created a nice chart, thanks",
  "Great, you fixed it",
  "Looks good. Next time I'll bring the numbers myself",
  "Perfect, exactly what I wanted",
  "I should go now",
  "We need to be done by Friday",
  "I still have to finish my part",
  "Anna has read it",
  "Don't send it yet",
  "See you next time!",
  "Let's go on with the next chapter",
  "Now translate it. The German version should be formal.",
  "Write an email to Anna. It should be short.",
  "Teşekkürler, şimdi gönder",
  "Teşekkürler ama gerek yok",
  "Hayır, teşekkürler",
  "Hayır, gerek yok",
  "Hayır, bu kadar",
  "Hayır, ikincisi iyi",
  "Hayır, böyle kalsın.",
  "Hayır, bunu ben hallederim.",
  "Hayır kurumları için de bir liste yap",
  "Bu yanlış mı?",
  "bu yanlış mı",
  "Çok güzel olmuş, teşekkürler",
  "Güzel yazmışsın",
  "Yanlış yazılmış kelimeleri düzelt",
  "Yapılması gereken işleri listele",
  "Evet, ikinci seçenek olsun",
  "Ayşe'ye bir e-posta yaz. Kısa olsun.",
  "Kolay gelsin!",
  "Bir daha dene",
  "",
];

/** The person wants the result different, but says neither that it is wrong nor what is right. */
const PLAIN_CHANGES = [
  "Make it shorter",
  "Put the totals first",
  "Please use dates like 05.11.2026 and put the totals first.",
  "Can you put the totals first?",
  "Use a bar chart instead of a pie",
  "Kısalt",
  "Toplamları en başa al, tarihleri de gün.ay.yıl yaz.",
  "Toplamları başa alır mısın?",
  "Pasta yerine çubuk grafik yap",
];

const FIRST_MESSAGES = [
  "Is there no way to use the API?",
  "In my reports the totals always come first. Make one for October.",
  "The dates should be like 05.11.2026. Create a table of our holidays.",
  "Next time I travel to Berlin, which hotel should I take?",
  "Write to a customer whose order went to the wrong address",
  "Wrong password error when I log in, what can I do?",
  'Answer Tom: "you forgot to attach the invoice"',
  "Reply to this mail: Hi, that's not right, we agreed on 400 euros. Thanks, Bob",
  "Create a report. Don't use tables.",
  "The totals in my file are wrong, find out why",
  "Bu yanlış anlaşılmayı anlatan bir e-posta yaz",
  "Hayır kurumları için bir liste yap",
  "Olmamış bir olayı anlatan kısa bir hikâye yaz",
  'Ayşe\'ye "raporu eklemeyi unuttun" diye yaz',
  "Raporda önce toplamlar olsun, sonra detaylar",
  "Tarihler 05.11.2026 şeklinde olmalı. Tatil listesi hazırla.",
  "Dosyamdaki tarih formatı yanlış, düzelt",
  "Bir dahaki sefere hazırlıklı olmak için kontrol listesi yap",
  "Fiyat öyle değil mi?",
  "Bunu istiyorum",
];

describe("detectsCorrection", () => {
  it.each(CLEAR)("takes %j as a correction", (text) => {
    expect(detectsCorrection(text)).toBe(true);
  });

  it.each([...FIRST_MESSAGES, ...AFTER_ANSWER, ...FOLLOW_UPS, ...PLAIN_CHANGES])(
    "leaves %j alone",
    (text) => {
      expect(detectsCorrection(text)).toBe(false);
    },
  );
});

describe("detectsCorrectionAfterAnswer", () => {
  it.each([...CLEAR, ...AFTER_ANSWER])("takes %j as a correction", (text) => {
    expect(detectsCorrectionAfterAnswer(text)).toBe(true);
  });

  it.each([...FOLLOW_UPS, ...PLAIN_CHANGES])("leaves %j alone", (text) => {
    expect(detectsCorrectionAfterAnswer(text)).toBe(false);
  });

  it("reads only what a long message opens with", () => {
    const article = "The city reports the numbers of March.\n".repeat(50);
    const rule = "The totals should be at the top.";
    expect(detectsCorrectionAfterAnswer(`${rule}\n${article}`)).toBe(true);
    expect(detectsCorrectionAfterAnswer(`Summarize this:\n${article}${rule}`)).toBe(false);
  });
});

it.each(["stop ", "a", "no, ", "ok ", "hayır, ", "my reports ", ". ", " \n"])(
  "answers quickly for a message of 100,000 characters made of %j",
  (part) => {
    const text = part.repeat(100_000 / part.length);
    const start = performance.now();
    detectsCorrection(text);
    detectsCorrectionAfterAnswer(text);
    expect(performance.now() - start).toBeLessThan(500);
  },
);
