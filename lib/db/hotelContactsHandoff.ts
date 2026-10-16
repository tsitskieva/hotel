import type Database from "better-sqlite3";
import { hotelContactsSeed } from "@/config/site.config";
import {
  hotelContactsToRow,
  insertHotelContactsRow,
  readHotelContactsRow,
  sameHotelContactsRow,
} from "@/lib/db/hotelContacts";
import { readHandoff, writeHandoff } from "@/lib/db/roomCategoriesHandoff";
import { checkHotelContacts, parseTelegram, parseWhatsapp } from "@/lib/hotelContactFields";
import { parseSocialUrl } from "@/lib/socialLinkFields";
import type { HotelContacts, HotelContactsSeed } from "@/types";

/**
 * Перенос контактов и расположения отеля из конфига в базу (таблица hotel_contacts). Вызывается
 * из lib/db.ts при каждом открытии базы и по той же причине, что соседние переходы, НЕ ИМПОРТИРУЕТ
 * `@/lib/db`: соединение — параметр.
 *
 * Метка — строка 'hotel_contacts' в legacy_handoff. Она решает, сделан ли перенос:
 * - метка есть — функция выходит, конфиг (hotelContactsSeed) не читается. Правки владельца
 *   в базе перенос не трогает никогда;
 * - метки нет и строки нет (новая база или первый запуск этого кода) — один раз, одной транзакцией
 *   BEGIN IMMEDIATE с повторной проверкой метки под блокировкой (базу разом открывают воркеры
 *   сборки и `db:ensure-admin`): строка из конфига, затем метка;
 * - метки нет, а строка есть (метку потеряли) — конфиг не переписывает базу. Строка совпадает
 *   с тем, что дал бы перенос, — метка восстанавливается, больше ничего не пишется. Отличается
 *   (её правил владелец) или конфиг противоречив — не пишется ничего: сайт продолжает показывать
 *   строку из базы, а в журнал при каждом открытии уходит ошибка, пока человек не разберётся.
 *   Самовосстановление, которое перетёрло бы правки владельца, намеренно не сделано.
 *
 * Отказ переноса (противоречие или недопустимое значение в конфиге при пустой таблице) —
 * исключение: транзакция откатывается целиком (ни строки, ни метки), открытие базы падает с
 * перечнем причин. Молча выбрать одно из двух значений нельзя: на сайте окажется не тот контакт.
 */

const MARKER_KEY = "hotel_contacts";

export class HotelContactsHandoffRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(
      `[contacts] перенос контактов отеля в базу остановлен, ничего не записано:\n${reasons.map((r) => `  - ${r}`).join("\n")}`
    );
  }
}

const SOCIAL_LABELS = ["Telegram", "WhatsApp", "VK"] as const;
type SocialLabel = (typeof SOCIAL_LABELS)[number];

/**
 * Прежняя страница ВКонтакте из footerSocials конфига. В HotelContacts её больше нет (соцсети — отдельный список,
 * lib/hotelSocialLinks.ts): значение пишется в устаревшую колонку vk_url, откуда его один раз переносит
 * lib/db/hotelSocialLinksHandoff.ts. Пустая — null.
 */
export function legacyVkFromSeed(seed: HotelContactsSeed): { ok: true; value: string | null } | { ok: false; error: string } {
  const raw = seed.footerSocials.find((social) => social.label === "VK")?.href ?? "";
  if (!raw.trim()) return { ok: true, value: null };
  const parsed = parseSocialUrl("vk", raw);
  return parsed.ok ? { ok: true, value: parsed.value } : { ok: false, error: `footerSocials VK «${raw}»: ${parsed.error}` };
}

/**
 * Контакты из исходных значений конфига — в том виде, в каком их показывал сайт до переноса.
 * Telegram и WhatsApp в конфиге могут быть указаны дважды (contact и footerSocials): одно и то же
 * имя или номер в разном написании — одно значение, разные — отказ.
 */
export function deriveHotelContacts(seed: HotelContactsSeed): HotelContacts {
  const reasons: string[] = [];

  const socials = new Map<SocialLabel, string>();
  for (const social of seed.footerSocials) {
    if (!(SOCIAL_LABELS as readonly string[]).includes(social.label)) {
      reasons.push(`footerSocials: сеть «${social.label}» не переносится (только ${SOCIAL_LABELS.join(", ")}) — она пропала бы с сайта`);
      continue;
    }
    const label = social.label as SocialLabel;
    if (socials.has(label)) reasons.push(`footerSocials: ${label} указан дважды`);
    socials.set(label, social.href);
  }

  /** Один канал из двух мест конфига: значение или null; противоречие — в reasons */
  function merge(
    name: string,
    parse: (input: string) => { ok: true; value: string | null } | { ok: false; error: string },
    fromContact: string | undefined,
    fromSocials: string | undefined,
    same: (a: string, b: string) => boolean
  ): string | null {
    const a = parse(fromContact ?? "");
    const b = parse(fromSocials ?? "");
    if (!a.ok) reasons.push(`contact.${name.toLowerCase()} «${fromContact}»: ${a.error}`);
    if (!b.ok) reasons.push(`footerSocials ${name} «${fromSocials}»: ${b.error}`);
    if (!a.ok || !b.ok) return null;
    if (a.value !== null && b.value !== null && !same(a.value, b.value)) {
      reasons.push(
        `${name} указан в конфиге дважды и по-разному: contact.${name.toLowerCase()} = «${fromContact}», ` +
          `footerSocials ${name} = «${fromSocials}». Оставьте одно значение или сделайте их одинаковыми`
      );
      return null;
    }
    return a.value ?? b.value;
  }

  // Имена в Telegram не различают регистр: «@Panorama» и t.me/panorama — один канал
  const telegram = merge("Telegram", parseTelegram, seed.contact.telegram, socials.get("Telegram"), (a, b) => a.toLowerCase() === b.toLowerCase());
  const whatsapp = merge("WhatsApp", parseWhatsapp, seed.contact.whatsapp, socials.get("WhatsApp"), (a, b) => a === b);

  const vk = legacyVkFromSeed(seed);
  if (!vk.ok) reasons.push(vk.error);

  const checked = checkHotelContacts({
    phone: seed.contact.phone,
    email: seed.contact.email,
    telegram: telegram ?? "",
    whatsapp: whatsapp ?? "",
    address: seed.location.address,
    coordinates: seed.location.coordinates,
    yandexPlaceUrl: seed.location.mapUrl,
  });
  if (!checked.ok) {
    for (const [field, error] of Object.entries(checked.errors)) reasons.push(`${field}: ${error}`);
  }

  if (reasons.length > 0 || !checked.ok) throw new HotelContactsHandoffRefusal([...new Set(reasons)]);
  return checked.value;
}

/** Перенос сделан: метка есть */
export function hotelContactsSwitched(database: Database.Database): boolean {
  return readHandoff(database, MARKER_KEY) !== undefined;
}

type HandoffOutcome =
  | { kind: "imported"; contacts: HotelContacts }
  | { kind: "restored" }
  | { kind: "kept"; reason: string };

/**
 * Перенести контакты в базу, если это ещё не сделано. `seed` — источник для первого переноса;
 * по умолчанию конфиг этого отеля (параметр — для `npm run check:contacts`).
 */
export function handoffHotelContacts(database: Database.Database, seed: HotelContactsSeed = hotelContactsSeed): void {
  if (hotelContactsSwitched(database)) return;

  const outcome = database
    .transaction((): HandoffOutcome | null => {
      // Повторно под блокировкой: другой процесс мог сделать это раньше
      if (hotelContactsSwitched(database)) return null;
      const existing = readHotelContactsRow(database);

      if (!existing) {
        // Отказ — исключение: транзакция откатывается, ни строки, ни метки
        const contacts = deriveHotelContacts(seed);
        const vk = legacyVkFromSeed(seed);
        insertHotelContactsRow(database, hotelContactsToRow(contacts), vk.ok ? vk.value : null);
        writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString() });
        return { kind: "imported", contacts };
      }

      // Метки нет, строка есть: восстановить метку можно, только если строка — ровно результат переноса
      let desired: HotelContacts;
      try {
        desired = deriveHotelContacts(seed);
      } catch (error) {
        return { kind: "kept", reason: error instanceof Error ? error.message : String(error) };
      }
      if (!sameHotelContactsRow(existing, hotelContactsToRow(desired))) {
        return { kind: "kept", reason: "строка в базе отличается от исходных значений конфига" };
      }
      writeHandoff(database, MARKER_KEY, { switchedAt: new Date().toISOString(), restored: true });
      return { kind: "restored" };
    })
    .immediate();

  if (!outcome) return;
  if (outcome.kind === "imported") {
    const channels = (["telegram", "whatsapp"] as const).filter((key) => outcome.contacts[key] !== null);
    console.info(
      `[contacts] контакты и расположение отеля перенесены из конфига в базу; каналы: ${channels.join(", ") || "нет"}; ` +
        `точка: ${outcome.contacts.coordinates ? "есть" : "нет"}`
    );
  } else if (outcome.kind === "restored") {
    console.info("[contacts] метка переноса контактов восстановлена: строка в базе совпадает с исходными значениями конфига");
  } else {
    console.error(
      `[contacts] метки переноса контактов нет, а в базе уже есть контакты отеля. Перенос не повторяется и ничего ` +
        `не пишет — сайт показывает контакты из базы. Причина: ${outcome.reason}. Сверьте строку hotel_contacts; ` +
        `если она верна, поставьте метку 'hotel_contacts' в legacy_handoff.`
    );
  }
}
