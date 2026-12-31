import { describe, expect, it } from "vitest";
import { detectsCorrection } from "../correction-detection";

describe("detectsCorrection", () => {
  it.each([
    "No, use the staging server",
    "That's wrong, the totals are in column F",
    "That’s wrong",
    "I didn’t ask for a summary",
    "Not what I meant. Keep the tables.",
    "Hayır, öyle değil. Tabloları koru.",
    "HAYIR, YANLIŞ",
    "hayir, virgul yerine noktali virgul kullan",
    "Bu yanlış.",
    "Yanlış anladın, sadece özet istedim",
    "Bunu istemedim",
    "İstediğim bu değil",
    "Tarihleri gün.ay.yıl yazmalıydın",
    "Öyle yapma, önce bana sor",
    "Doğrusu şöyle: önce yedek al",
  ])("takes %j as a correction", (text) => {
    expect(detectsCorrection(text)).toBe(true);
  });

  it.each([
    "Thanks, now send it to the team",
    "Is there no way to use the API?",
    "Teşekkürler, şimdi gönder",
    "Yanlış yazılmış kelimeleri düzelt",
    "Bu yanlış anlaşılmayı anlatan bir e-posta yaz",
    "Bu yanlış mı?",
    "Hayır kurumları için bir liste yap",
    "Fiyat öyle değil mi?",
    "Bunu istiyorum",
    "",
  ])("leaves %j alone", (text) => {
    expect(detectsCorrection(text)).toBe(false);
  });
});
