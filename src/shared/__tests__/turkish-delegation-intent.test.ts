import { describe, expect, it } from "vitest";
import { hasAffirmativeDelegationAction, hasEnglishDelegationAction } from "../delegation-intent";

const LONG_REQUEST = [
  "Elimdeki dört saniyelik klibi 4K olarak render etmek istiyorum.",
  "Sahne dosyası proje klasöründe, adı 'gece-1.blend'.",
  "GPU 0'da ilk yarıyı, GPU 1'de ikinci yarıyı çalıştır.",
  "Kareleri render/ klasörüne yaz ve hiçbir dosyayı silme. Bozuk kare olursa yeniden üret.",
  "Kareleri kontrol etmek için iki alt ajan kullan, her GPU için bir tane.",
  "Sonunda kareleri birleştirip klip.mp4 olarak kaydet.",
].join(" ");

describe("asking for sub-agents in Turkish", () => {
  it.each([
    // The agent is what is started or used.
    "İki alt ajan başlat, her biri bir GPU'yu kullansın.",
    "Alt ajan kullan.",
    "Alt ajanları paralel olarak çalıştır.",
    "İki alt ajan daha başlat.",
    "İki alt ajan başlat, komutları onlara ver.",
    "Üç alt ajan görevlendirin.",
    "Yeni bir alt ajan aç ve logları ona okut.",
    "2 alt ajan oluştur, her GPU için bir tane.",
    "Her GPU'ya bir alt ajan ata.",
    "Üç ayrı ajan kullan.",
    "Bunun için ajan kullan.",
    LONG_REQUEST,
    // It receives the work.
    "Bu işi iki alt ajana böl.",
    "Bu araştırmayı alt ajanlara ver.",
    "Alt ajanlara işleri dağıt.",
    "Her alt ajana bir görev ver.",
    "Bir alt ajana log'ları kontrol etme görevini ver.",
    "Testleri bir alt ajana bırak.",
    "Kontrolü bir alt ajana yaptır.",
    "Kareleri iki alt ajana denetlet.",
    "Sonuçları bir alt ajana doğrulat.",
    "Raporu yaz, sonra bir alt ajana kontrol ettir.",
    "Bu görevi alt ajana devreder misin?",
    "İşi iki alt ajan arasında paylaştır.",
    "İşi ajanlara dağıt.",
    // The work is done with it, or by it.
    "Bunu alt ajanlarla yap.",
    "İki alt ajanla kareleri kontrol et.",
    "Bunu alt ajan kullanarak yap.",
    "İki alt ajan başlatıp işi aralarında böl.",
    "Alt ajanlardan yararlan.",
    "Bir alt ajandan testleri çalıştırmasını iste.",
    "Bu işi alt ajan yapsın.",
    "İki alt ajan kaynakları araştırsın, sen özetle.",
    // Polite forms.
    "Bana iki alt ajan başlatır mısın?",
    "Bu iş için alt ajan kullanabilir misin?",
    "Bu iş için iki alt ajan başlatmanı istiyorum.",
    "Hadi iki alt ajan kullanalım.",
  ])("counts as a request: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it.each([
    "Bunu iki sub-agent ile yap.",
    "Render'ı iki sub-agent'a böl: spawn two sub-agents, one per GPU.",
    "İşi subagent’lara dağıt.",
    "İşi subagentlara dağıt.",
    "sub-agent'ları kullan ve hızlıca bitir",
    "Bu işi iki agent'a böl.",
    "Please render the clip, sonra iki alt ajan kullan.",
  ])("knows English nouns with Turkish suffixes: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it.each([
    "İKİ ALT AJAN BAŞLAT.",
    "IKI ALT AJAN KULLAN",
    "iki alt ajan baslat, sonra sonuclari karsilastir",
    "Alt-ajan kullanarak yap.",
    "Altajanlara böl.",
    "İki **alt ajan** kullan.",
    "Kareleri çıkar\niki alt ajan\nkullan",
    "- Kareleri çıkar\n- İki alt ajan kullan\n- Sonucu yaz",
    "İki alt ajan başlat.".normalize("NFD"),
  ])("reads capitals, plain letters and line breaks: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it.each([
    "Alt ajan kullanma.",
    "Alt ajan başlatmadan yap.",
    "Alt ajan olmadan yap.",
    "Alt ajanlara gerek yok.",
    "Alt ajan istemiyorum.",
    "Alt ajan kullanmanı istemiyorum.",
    "Lütfen alt ajan kullanmayın.",
    "Bu işi alt ajanlara dağıtma.",
    "Bunu alt ajanlarla yapma.",
    "İki alt ajanla değil, kendin yap.",
    "Alt ajan yerine kendin yap.",
    "Alt ajan kullanmak yerine bir script çalıştır.",
    "Alt ajan kullanarak yapma, kendin yap.",
    "Alt ajan kullanıp işi bölme.",
    "İki alt ajan kullan ya da kullanma, fark etmez.",
    "Alt ajanlar çalışmasın.",
    // The model may decide, so nobody asked.
    "Gerekirse alt ajan kullan.",
  ])("does not count when refused: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    "Dosyaları silme, iki alt ajan kullan.",
    "Kendi başına yapma, alt ajanlara böl.",
    "Alt ajan kullanma demiştim. Şimdi iki alt ajan kullan.",
    "Alt ajan panelini boşver. İki alt ajan başlat.",
  ])("counts beside something else that is refused: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it.each([
    "Alt ajan nedir?",
    "Alt ajanlar nasıl çalışır?",
    "Alt ajanları nasıl başlatırım?",
    "Neden iki alt ajan başlattın?",
    "Alt ajan kullanalım mı?",
    "Alt ajan panelindeki hatayı düzelt.",
    "Alt ajanlar hakkında bir yazı yaz.",
    "Alt ajan listesini göster.",
    "alt ajan testini çalıştır",
    "Alt ajan panelini ikiye böl.",
    "Bir alt ajan testi yaz.",
    "Alt ajanlara yeni bir simge ver.",
    "Bir alt ajana ad ver.",
    "Alt ajanlarla ilgili testleri yaz.",
    "Bir alt ajan ile ana ajan arasındaki farkı araştır.",
    "Alt ajan başlat düğmesini mavi yap.",
    "Alt ajan kullan dediğimde hiçbir şey olmuyor.",
    "Alt ajan kullanıp kullanmadığını kontrol et.",
    "Bir alt ajan bittiğinde ana görev sonucu özetlesin.",
    "Bir alt ajan hata verirse kırmızı simge kullan.",
    "Her alt ajan kendi rengini kullansın.",
    "Alt ajana giden mesajı ikiye böl.",
    "Alt ajanlardan gelen sonuçları birleştir.",
  ])("does not count for questions and work on the feature: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    "Bu aracı kullan.",
    "Bir aracı kullan ve sonucu yaz.",
    "Ajandayı aç.",
    "Bir reklam ajansı kullan.",
    "Alt görevlere böl.",
    "Farklı bir user agent kullan.",
    "SSH agent başlat.",
    "Tek bir ajan kullan.",
    "Bir test yazıp ajanı çalıştır.",
    "Müşteri desteği için bir ajan oluştur.",
    "Quiero que el agente ver esto.",
  ])("does not take another word for a sub-agent: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    '"İki alt ajan kullan" cümlesini İngilizceye çevir.',
    "'Render'ı iki alt ajana böl' cümlesini çevir.",
    "“Alt ajan başlat” yazısını düzelt.",
    "`iki alt ajan başlat` komutunu açıkla.",
    "Bunu özetle.\n> iki alt ajan kullan",
    "Örneği incele.\n```text\niki alt ajan kullan\n```",
    "Bunu yapma: iki alt ajan başlat",
    "Şunu çevir:\niki alt ajan kullan",
  ])("does not count in quotes, code or after a colon: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(false);
  });

  it.each([
    // The quote rule for English would take 2'…' for a quotation.
    "GPU 2'yi iki sub-agent'a böl ve '/tmp/kareler' klasörüne yaz.",
    // "no" is short for "number" here.
    "GPU no 1 ve GPU no 2 için iki alt ajan kullan.",
  ])("is not cut short by the English rules: %s", (text) => {
    expect(hasAffirmativeDelegationAction(text)).toBe(true);
  });

  it("leaves the English check to English", () => {
    expect(hasEnglishDelegationAction("İki alt ajan başlat.")).toBe(false);
    expect(hasEnglishDelegationAction("Spawn two sub-agents.")).toBe(true);
  });
});
