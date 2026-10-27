import "./requireScratchDb";
import { db } from "@/lib/db";
import { fillExpandedContent } from "./expandedFixture";
import { createService, updateService, type ServicePatch } from "@/lib/db/services";
import { getKeyServiceCards, getOrdinaryServiceCatalog, type ServicePopup } from "@/lib/showcase";

/**
 * Сценарии окна подробностей услуги (шаг C6) на копии новой базы после переноса C2. Запускает
 * scripts/service-popup-check.ts с DATABASE_PATH копии; сценарии идут по порядку на одной базе.
 * Результат — JSON-строка в stdout.
 */

const results: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  results.push({ name, ok, ...(ok || detail === undefined ? {} : { detail: JSON.stringify(detail).slice(0, 700) }) });
}

function update(id: string, patch: ServicePatch) {
  const result = updateService(id, patch);
  if (!result.ok) throw new Error(`${id}: ${JSON.stringify(result)}`);
}
const keyCard = (id: string) => getKeyServiceCards().find((c) => c.id === id);
const row = (id: string) => getOrdinaryServiceCatalog().flatMap((c) => c.items).find((i) => i.id === id);
const anywhere = (id: string): ServicePopup | undefined => row(id)?.popup;

function scenarios() {
  // ── 1. исходно подробности выключены ──
  check("исходно ни у одной ключевой нет окна", getKeyServiceCards().every((c) => !("popup" in c)));
  check(
    "исходно строки списка статичные: только id и заголовок",
    getOrdinaryServiceCatalog().every((c) => c.items.every((i) => JSON.stringify(Object.keys(i)) === '["id","title"]'))
  );

  // ── 2. у ключевой окна нет ──
  const before = keyCard("breakfast")!;
  const popupRefused = updateService("breakfast", { public: { popupEnabled: true, popupDescription: "Полный рассказ о завтраке.", popupAction: "contact" } });
  check("включить подробности у ключевой — отказ, ничего не записано", !popupRefused.ok && popupRefused.error === "popup_not_for_key" && !("popup" in keyCard("breakfast")!), popupRefused);
  check(
    "настроить текст или кнопку подробностей у ключевой — тоже отказ",
    [{ popupDescription: "Текст" }, { popupAction: "contact" as const }].every((public_) => {
      const r = updateService("breakfast", { public: public_ });
      return !r.ok && r.error === "popup_not_for_key";
    })
  );
  // Прежние подробности ключевой (колонки остались от времени, когда окно у ключевой было)
  db.prepare("UPDATE services SET popup_enabled = 1, popup_description = 'Прежний рассказ о завтраке.', popup_action = 'contact' WHERE id = 'breakfast'").run();
  const legacy = keyCard("breakfast")!;
  check("прежние подробности ключевой: карточка прежняя, окна нет", !("popup" in legacy) && JSON.stringify(legacy) === JSON.stringify(before), legacy);
  update("breakfast", { description: "Правка другого поля" });
  check(
    "правка другого поля не трогает прежние подробности",
    JSON.stringify(db.prepare("SELECT popup_enabled AS e, popup_description AS d, popup_action AS a FROM services WHERE id = 'breakfast'").get()) ===
      JSON.stringify({ e: 1, d: "Прежний рассказ о завтраке.", a: "contact" })
  );
  // Сделали обычной — подробности на месте и работают (ничего не потеряно)
  update("breakfast", { public: { representation: "ordinary", category: "food" } });
  check("сделали обычной — прежние подробности возвращаются в окне", row("breakfast")?.popup?.description === "Прежний рассказ о завтраке.", row("breakfast"));
  update("breakfast", { public: { representation: "key" } });
  update("breakfast", { public: { popupEnabled: false } });

  // ── 3. обычная: без фото, без статуса, без фактов, без действия ──
  const laundry = "svc_amenity_laundry";
  update(laundry, { public: { popupEnabled: true, popupDescription: "Стирка и глажка за сутки.", popupAction: "none" } });
  const plain = row(laundry)!.popup!;
  check(
    "обычная: окно без фото, статуса и фактов — этих полей нет",
    plain !== undefined && !("image" in plain) && !("status" in plain) && plain.facts.length === 0 && plain.action === "none" && plain.title === "Прачечная",
    plain
  );
  check("строка списка — по-прежнему только заголовок, плюс окно", JSON.stringify(Object.keys(row(laundry)!)) === '["id","title","popup"]');
  check("соседние строки без подробностей — статичные", getOrdinaryServiceCatalog().flatMap((c) => c.items).filter((i) => i.id !== laundry).every((i) => !("popup" in i)));

  // ── 4. заголовок, статус, 4 факта по порядку, длинное значение ──
  const long = "Только по предварительной записи у стойки, не позднее чем за сутки до нужного дня";
  update(laundry, {
    showcase: { displayName: "Прачечная и глажка", cardStatus: "on_request" },
    facts: [
      { key: "restriction", value: long.slice(0, 80) },
      { key: "hours", value: "Ежедневно 9:00–18:00" },
      { key: "location", value: "Цокольный этаж" },
      { key: "price", value: "от 300 ₽ за вещь" },
    ],
  });
  const full = row(laundry)!.popup!;
  check("заголовок окна — заголовок на сайте", full.title === "Прачечная и глажка" && row(laundry)!.title === "Прачечная и глажка");
  check("статус окна — статус услуги", full.status === "on_request");
  check("4 факта в порядке владельца", JSON.stringify(full.facts.map((f) => f.key)) === '["restriction","hours","location","price"]', full.facts);
  check(
    "факт — системная подпись и иконка, значение владельца",
    full.facts[1]!.label === "Время работы" && full.facts[1]!.icon === "clock" && full.facts[1]!.value === "Ежедневно 9:00–18:00"
  );
  check("«Стоимость» непредлагаемой услуги — ручное значение владельца", full.facts[3]!.value === "от 300 ₽ за вещь");

  // ── 5. «Стоимость» предлагаемой: бесплатно и платно ──
  const free = createService({ name: "Утюг в номер", description: "", price: 0, unit: "once" });
  update(free.id, {
    isActive: true,
    price: 0,
    public: { visible: true, representation: "ordinary", category: "hotel", popupEnabled: true, popupDescription: "Принесём утюг.", popupAction: "none" },
    facts: [{ key: "price", value: null }],
  });
  check("бесплатная предлагаемая — «Бесплатно», не «0 ₽»", anywhere(free.id)?.facts[0]?.value === "Бесплатно", anywhere(free.id));
  update(free.id, { price: 1500, unit: "per_night" });
  const paid = anywhere(free.id)?.facts[0]?.value;
  check("платная предлагаемая — цена из заявки тем же форматом", paid !== undefined && /1\s?500\s₽/.test(paid) && paid !== "Бесплатно", paid);

  // ── 6. исключения ──
  fillExpandedContent(db, free.id); // C8: показанной расширенной нужно готовое содержимое страницы
  update(free.id, { public: { representation: "expanded" } });
  check("расширенная с подробностями — ни в ключевых, ни в списке", anywhere(free.id) === undefined && !getOrdinaryServiceCatalog().some((c) => c.items.some((i) => i.id === free.id)));
  update(free.id, { public: { representation: "ordinary", visible: false } });
  check("скрытая с сайта — окна нет", anywhere(free.id) === undefined);

  // ── 7. запись: включить без текста нельзя; неизвестное действие — «ничего» ──
  const refused = updateService(laundry, { public: { popupDescription: null } });
  check("включённые подробности без текста — отказ записи", !refused.ok && refused.error === "popup_description_required", refused);
  db.prepare("UPDATE services SET popup_action = 'call_me' WHERE id = ?").run(laundry);
  check("неизвестное действие в базе — кнопки нет (none)", row(laundry)!.popup!.action === "none");
  db.prepare("UPDATE services SET popup_description = '   ' WHERE id = ?").run(laundry);
  check("текст из одних пробелов (ручная правка базы) — окна нет", !("popup" in row(laundry)!));
}

scenarios();
console.log(`@@${JSON.stringify(results)}`);
