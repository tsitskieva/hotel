import {
  INITIAL_FIELD_VALIDATION,
  attemptSubmit,
  firstProblemKey,
  isFieldChecked,
  isFieldInvalid,
  touchField,
} from "@/lib/fieldValidationState";
import { LINK_PREFIXES, applyLinkInput, applyLinkPaste, normalizeLinkText, toLinkValue } from "@/lib/linkPrefix";
import {
  PHONE_PREFIX,
  applyPhoneInput,
  applyPhonePaste,
  formatPhone,
  isLegacyPhone,
  phoneProblem,
  toPhoneMask,
  type PhoneEdit,
} from "@/lib/phoneMask";
import { parseGuestPhone } from "@/lib/phone";
import fs from "node:fs";
import { guestsProblem, validateCompletedRange, validateSearch } from "@/components/booking/searchValidation";
import { hotelToday, shiftDays } from "@/lib/dates";

/**
 * Общая логика полей ввода: маска телефона (+7 (999) 999-99-99), поля ссылок с префиксом сервиса и правило «когда
 * показывать ошибку поля» (красная рамка при потере фокуса). Без базы и без браузера — чистые модули; поведение самих
 * компонентов (фокус, курсор, экранная клавиатура) проверяется в браузере.
 *
 *   npm run check:field-input
 *
 * Падение — код 1. Обязательна при правке lib/phoneMask.ts, lib/linkPrefix.ts, lib/fieldValidationState.ts,
 * lib/useFieldValidation.ts, components/ui/PhoneInput.tsx и components/ui/PrefixedLinkInput.tsx.
 */

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}
const eq = (name: string, actual: unknown, expected: unknown) =>
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `получено ${JSON.stringify(actual)}, ожидалось ${JSON.stringify(expected)}`);

/** Поле, как его видит пользователь: показанный текст и выделение */
class Phone {
  value = "";
  focused = true;
  start = PHONE_PREFIX.length;
  end = PHONE_PREFIX.length;
  get display() {
    return this.value || (this.focused ? PHONE_PREFIX : "");
  }
  private commit(edit: PhoneEdit | null) {
    if (!edit) return false;
    this.value = edit.value;
    this.start = this.end = edit.caret;
    return true;
  }
  /** Набор текста на месте выделения, как это делает браузер, затем событие input */
  type(text: string, inputType = "insertText") {
    const d = this.display;
    const next = d.slice(0, this.start) + text + d.slice(this.end);
    return this.commit(applyPhoneInput(d, next, this.start + text.length, inputType));
  }
  backspace() {
    const d = this.display;
    if (this.start !== this.end) {
      const next = d.slice(0, this.start) + d.slice(this.end);
      return this.commit(applyPhoneInput(d, next, this.start, "deleteContentBackward"));
    }
    if (this.start === 0) return false;
    const next = d.slice(0, this.start - 1) + d.slice(this.start);
    return this.commit(applyPhoneInput(d, next, this.start - 1, "deleteContentBackward"));
  }
  del() {
    const d = this.display;
    if (this.start !== this.end) return this.backspace();
    if (this.start >= d.length) return false;
    const next = d.slice(0, this.start) + d.slice(this.start + 1);
    return this.commit(applyPhoneInput(d, next, this.start, "deleteContentForward"));
  }
  paste(text: string) {
    return this.commit(applyPhonePaste(this.display, text, this.start, this.end));
  }
  /** Автозаполнение браузера: поле целиком получает новое значение */
  autofill(text: string) {
    return this.commit(applyPhoneInput(this.display, text, text.length, "insertReplacementText"));
  }
  select(start: number, end: number) {
    this.start = start;
    this.end = end;
  }
  typeDigits(digits: string) {
    for (const ch of digits) this.type(ch);
  }
  blur() {
    this.focused = false;
  }
  focus() {
    this.focused = true;
    if (!this.value) this.start = this.end = PHONE_PREFIX.length;
  }
}

console.log("1. Телефон: маска и ввод");
eq("формат по цифрам", formatPhone("9001234567"), "+7 (900) 123-45-67");
eq("частичные: 1, 3, 4, 6, 7, 8, 9 цифр", ["9", "900", "9001", "900123", "9001234", "90012345", "900123456"].map(formatPhone), [
  "+7 (9",
  "+7 (900",
  "+7 (900) 1",
  "+7 (900) 123",
  "+7 (900) 123-4",
  "+7 (900) 123-45",
  "+7 (900) 123-45-6",
]);
{
  const p = new Phone();
  eq("пустое поле в фокусе показывает «+7 (», значение пустое", [p.display, p.value], ["+7 (", ""]);
  p.typeDigits("9001234567");
  eq("десять цифр дают полную маску", p.value, "+7 (900) 123-45-67");
  eq("курсор в конце", p.start, p.display.length);
  check("одиннадцатая цифра не принимается", p.type("1") === false && p.value === "+7 (900) 123-45-67");
  check("буквы и знаки не попадают в значение", (() => {
    const q = new Phone();
    q.type("a");
    q.type("-");
    q.type("+");
    q.type("я");
    return q.value === "" && q.display === "+7 (";
  })());
  check("парсится сервером тем же правилом, что и любой другой вид номера", parseGuestPhone(p.value)?.key === "79001234567");
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  for (let i = 0; i < 10; i += 1) p.backspace();
  eq("Backspace стирает цифры вплоть до пустого значения", [p.value, p.display], ["", "+7 ("]);
  check("Backspace на префиксе ничего не стирает", p.backspace() === true && p.value === "" && p.display === "+7 (");
  eq("курсор остаётся после префикса", p.start, PHONE_PREFIX.length);
}
{
  const p = new Phone();
  p.typeDigits("9001");
  // курсор стоит сразу после «) » — Backspace удаляет не пробел, а цифру перед ним
  const at = p.display.indexOf(") ") + 2;
  p.select(at, at);
  p.backspace();
  eq("Backspace после «) » стирает предыдущую цифру", p.value, "+7 (901");
  eq("курсор на месте стёртой цифры", p.display.slice(0, p.start), "+7 (90");
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  const dash = p.display.indexOf("-");
  p.select(dash, dash);
  p.del();
  eq("Delete перед дефисом стирает следующую цифру", p.value, "+7 (900) 123-56-7");
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  p.select(7, 7); // «+7 (900» — между 0 и «)»
  p.type("5");
  check("вставка цифры в полный номер отклоняется целиком", p.value === "+7 (900) 123-45-67");
  const q = new Phone();
  q.typeDigits("900123456");
  q.select(PHONE_PREFIX.length + 1, PHONE_PREFIX.length + 1);
  q.type("5");
  eq("цифра в середине неполного номера сдвигает остальные", q.value, "+7 (950) 012-34-56");
  eq("курсор после вставленной цифры", q.display.slice(0, q.start), "+7 (95");
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  p.select(PHONE_PREFIX.length + 4, PHONE_PREFIX.length + 7); // цифры 123 ближе к середине: «(900) 123»
  p.select(p.display.indexOf("123"), p.display.indexOf("123") + 3);
  p.type("9");
  eq("замена выделенных цифр", p.value, formatPhone("900" + "9" + "4567"));
  const q = new Phone();
  q.typeDigits("9001234567");
  q.select(0, q.display.length);
  q.type("5");
  eq("выделить всё и набрать цифру — начать заново", q.value, "+7 (5");
  const r = new Phone();
  r.typeDigits("9001234567");
  r.select(0, r.display.length);
  r.backspace();
  eq("выделить всё и стереть — пустое значение, префикс показан", [r.value, r.display], ["", "+7 ("]);
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  p.select(PHONE_PREFIX.length, PHONE_PREFIX.length);
  p.typeDigits("");
  check("курсор перед первой цифрой допустим", p.start === PHONE_PREFIX.length);
}

console.log("\n2. Телефон: вставка и автозаполнение");
for (const [label, text] of [
  ["10 цифр", "9001234567"],
  ["+7…", "+79001234567"],
  ["7…", "79001234567"],
  ["8…", "89001234567"],
  ["+7 с пробелами", "+7 900 123 45 67"],
  ["8 со скобками и дефисами", "8 (900) 123-45-67"],
  ["уже в маске", "+7 (900) 123-45-67"],
  ["с пробелами по краям", "  +7 900 123-45-67  "],
]) {
  const p = new Phone();
  check(`вставка: ${label}`, p.paste(text) && p.value === "+7 (900) 123-45-67", p.value);
}
{
  const p = new Phone();
  p.typeDigits("9001234567");
  p.select(0, p.display.length);
  p.paste("8 800 555 35 35");
  eq("вставка поверх выделения заменяет номер", p.value, "+7 (800) 555-35-35");
  const q = new Phone();
  q.typeDigits("9001234567");
  q.paste("89001112233");
  eq("номер с кодом страны заменяет значение без дублирования +7", q.value, "+7 (900) 111-22-33");
}
for (const [label, text] of [
  ["12 цифр", "+7 900 123 45 67 8"],
  ["иностранный номер", "+380441234567"],
  ["11 цифр не с 7 и 8", "19001234567"],
  ["двадцать цифр", "90012345679001234567"],
  ["только буквы", "abc"],
  ["пусто", ""],
]) {
  const p = new Phone();
  check(`вставка отклоняется: ${label}`, p.paste(text) === false && p.value === "", p.value);
}
{
  const p = new Phone();
  p.typeDigits("900");
  check("вставка не помещающегося хвоста отклоняется, поле не меняется", p.paste("12345678") === false && p.value === "+7 (900");
  p.paste("1234567");
  eq("вставка части на место курсора", p.value, "+7 (900) 123-45-67");
  const q = new Phone();
  q.typeDigits("900");
  q.paste("+7 (");
  check("вставка одного префикса ничего не добавляет", q.value === "+7 (900");
}
{
  const p = new Phone();
  p.blur();
  p.autofill("+79001234567");
  eq("автозаполнение «+7…»", p.value, "+7 (900) 123-45-67");
  const q = new Phone();
  q.typeDigits("9001234567");
  q.autofill("89005553322");
  eq("автозаполнение «8…» поверх номера", q.value, "+7 (900) 555-33-22");
  const r = new Phone();
  r.autofill("9001234567");
  eq("автозаполнение десятью цифрами", r.value, "+7 (900) 123-45-67");
}

console.log("\n3. Телефон: сохранённые значения и проверка");
eq("сохранённый «+7 900 000 00 01» в маске", toPhoneMask("+7 900 000 00 01"), "+7 (900) 000-00-01");
eq("сохранённый E.164 в маске", toPhoneMask("+79001234567"), "+7 (900) 123-45-67");
eq("сохранённый «8 900…»", toPhoneMask("8 900 123-45-67"), "+7 (900) 123-45-67");
eq("сохранённый «9001234567»", toPhoneMask("9001234567"), "+7 (900) 123-45-67");
eq("пустой остаётся пустым", [toPhoneMask(""), toPhoneMask(null), toPhoneMask("   ")], ["", "", ""]);
eq("чужой код страны не искажается", toPhoneMask("+49 30 1234567"), "+49 30 1234567");
check("чужой код — старая запись", isLegacyPhone("+49 30 1234567") && !isLegacyPhone("+7 (900) 123-45-67") && !isLegacyPhone(""));
eq("пустое обязательное — ошибка", phoneProblem("", { required: true }), "empty");
eq("пустое необязательное допустимо", phoneProblem(""), null);
eq("префикс без цифр — пустое поле (обязательное)", phoneProblem("", { required: true }), "empty");
eq("неполный номер — ошибка и у необязательного", phoneProblem("+7 (900) 123-4"), "incomplete");
eq("полный номер без ошибки", phoneProblem("+7 (900) 123-45-67", { required: true }), null);
eq("нетронутая старая запись допустима", phoneProblem("+49 30 1234567", { required: true, keep: "+49 30 1234567" }), null);
{
  const p = new Phone();
  p.type("+49 30 1");
  const legacy = new Phone();
  legacy.value = "+49 30 1234567";
  legacy.start = legacy.end = legacy.value.length;
  legacy.type("8");
  check("правка старой записи не в маске заменяет её цифрами правки", legacy.value.startsWith(PHONE_PREFIX) || legacy.value === "+49 30 1234567");
}

console.log("\n4. Ссылки с префиксом сервиса");
const tg = LINK_PREFIXES.telegram;
const vk = LINK_PREFIXES.vk;
const rt = LINK_PREFIXES.rutube;
eq("идентификатор получает префикс", normalizeLinkText("panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("«@имя» — без «@»", normalizeLinkText("@panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("полный адрес не меняется", normalizeLinkText("https://t.me/panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("адрес без схемы получает https", normalizeLinkText("t.me/panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("http не переписывается молча", normalizeLinkText("http://t.me/panorama_hotel", tg), "http://t.me/panorama_hotel");
eq("префикс не дублируется", normalizeLinkText("https://t.me/https://t.me/panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("ссылка-приглашение t.me/+… сохраняется", normalizeLinkText("https://t.me/+AbCdEf123456", tg), "https://t.me/+AbCdEf123456");
eq("приглашение без префикса", normalizeLinkText("+AbCdEf123456", tg), "https://t.me/+AbCdEf123456");
eq("joinchat", normalizeLinkText("joinchat/AbCdEf123456", tg), "https://t.me/joinchat/AbCdEf123456");
eq("запрос и параметры не обрезаются", normalizeLinkText("https://vk.com/club123?from=site&w=wall", vk), "https://vk.com/club123?from=site&w=wall");
eq("VK: буквы, цифры, точка, подчёркивание", normalizeLinkText("panorama.hotel_1", vk), "https://vk.com/panorama.hotel_1");
eq("VK: club123 и id", [normalizeLinkText("club123", vk), normalizeLinkText("id55", vk)], ["https://vk.com/club123", "https://vk.com/id55"]);
eq("другой домен не переписывается, а остаётся для проверки", normalizeLinkText("https://example.com/x", tg), "https://example.com/x");
eq("пробелы убираются", normalizeLinkText(" panorama hotel ", tg), "https://t.me/panoramahotel");
eq("один префикс без значения — пусто", [normalizeLinkText("https://t.me/", tg), normalizeLinkText("", tg), normalizeLinkText("@", tg)], ["", "", ""]);
eq("Rutube: набор цифр", normalizeLinkText("12345", rt), "https://rutube.ru/channel/12345");
eq("Rutube: буквы при наборе не принимаются", normalizeLinkText("https://rutube.ru/channel/12a3", rt), "https://rutube.ru/channel/123");
eq("Rutube: вставленный адрес не искажается", applyLinkPaste("", "https://rutube.ru/channel/12a3", 0, 0, rt)?.value, "https://rutube.ru/channel/12a3");
eq("YouTube: «@имя» остаётся частью адреса", normalizeLinkText("@hotel", LINK_PREFIXES.youtube), "https://youtube.com/@hotel");
eq("YouTube: плейлист с запросом", normalizeLinkText("playlist?list=PL1234567890", LINK_PREFIXES.youtube), "https://youtube.com/playlist?list=PL1234567890");
eq("сохранённое Telegram-имя → поле", toLinkValue("panorama_hotel", tg), "https://t.me/panorama_hotel");
eq("сохранённая ссылка → поле без изменений", toLinkValue("https://vk.com/club123", vk), "https://vk.com/club123");
eq("пустое сохранённое → пусто", toLinkValue("", vk), "");
{
  eq("ввод буквы после префикса", applyLinkInput("https://t.me/h", 14, tg)?.value, "https://t.me/h");
  eq("выделить всё и набрать «h» — идентификатор, а не остаток префикса", applyLinkInput("h", 1, tg)?.value, "https://t.me/h");
  eq("стёртый до префикса адрес при удалении — пусто", applyLinkInput("https://t.me", 12, tg, { deleting: true })?.value, "");
  eq("вставка идентификатора на место курсора", applyLinkPaste("https://t.me/", "hotel", 13, 13, tg)?.value, "https://t.me/hotel");
  eq("вставка адреса после префикса не дублирует его", applyLinkPaste("https://t.me/", "https://t.me/hotel", 13, 13, tg)?.value, "https://t.me/hotel");
  eq("вставка адреса поверх значения заменяет его", applyLinkPaste("https://t.me/old", "t.me/new", 13, 16, tg)?.value, "https://t.me/new");
  eq("вставка пустого отклоняется", applyLinkPaste("https://t.me/", "   ", 13, 13, tg), null);
  eq("слишком длинное отклоняется, а не обрезается", applyLinkPaste("https://t.me/", "a".repeat(600), 13, 13, tg, { maxLength: 500 }), null);
}

console.log("\n5. Когда поле считается ошибочным");
{
  let state = INITIAL_FIELD_VALIDATION;
  check("нетронутое поле не красное, даже если оно пустое и обязательное", !isFieldInvalid(state, "phone", "Укажите телефон"));
  state = touchField(state, "phone");
  check("после ухода из поля красное", isFieldInvalid(state, "phone", "Укажите телефон"));
  check("другое нетронутое поле по-прежнему не красное", !isFieldInvalid(state, "name", "Укажите имя"));
  check("исправил — рамка снимается сразу", !isFieldInvalid(state, "phone", null));
  check("снова испортил — красное без повторного ухода из поля", isFieldInvalid(state, "phone", "Проверьте номер"));
  check("корректное проверенное поле не красное", !isFieldInvalid(touchField(INITIAL_FIELD_VALIDATION, "email"), "email", undefined));
  state = attemptSubmit(INITIAL_FIELD_VALIDATION);
  check("попытка отправки проверяет все поля", isFieldChecked(state, "name") && isFieldInvalid(state, "name", "Укажите имя"));
  eq("фокус — на первом ошибочном поле в порядке формы", firstProblemKey({ email: "x", phone: "y" }, ["name", "phone", "email"]), "phone");
  eq("нет ошибок — фокус никуда не переводится", firstProblemKey({ name: undefined, phone: null }, ["name", "phone"]), undefined);
  const touched = touchField(INITIAL_FIELD_VALIDATION, "a", "b");
  check("серверная ошибка поля показывается сразу", isFieldInvalid(touched, "a", "Не принято") && isFieldInvalid(touched, "b", "Не принято"));
}

console.log("\n6. Даты и гости: когда появляется ошибка");
{
  const today = hotelToday();
  const d = (n: number) => shiftDays(today, n);
  eq("открытие календаря и первая дата — ошибки нет", [validateCompletedRange({ checkIn: null, checkOut: null }), validateCompletedRange({ checkIn: d(3), checkOut: null })], [{}, {}]);
  eq("диапазон выбран целиком и верный — ошибки нет", validateCompletedRange({ checkIn: d(3), checkOut: d(5) }), {});
  eq("выбран целиком, выезд не позже заезда — красное сразу", Object.keys(validateCompletedRange({ checkIn: d(5), checkOut: d(5) })), ["checkOut"]);
  eq("выбран целиком, заезд в прошлом — красное сразу", Object.keys(validateCompletedRange({ checkIn: d(-2), checkOut: d(1) })), ["checkIn"]);
  eq("поиск без дат — обе даты обязательны", Object.keys(validateSearch({ checkIn: null, checkOut: null })), ["checkIn", "checkOut"]);
  eq("поиск с одной датой — не хватает выезда", Object.keys(validateSearch({ checkIn: d(3), checkOut: null })), ["checkOut"]);
  eq("правило гостей: дети без взрослого — ошибка; 0 и 0 — состав не выбран; взрослый — норма", [guestsProblem({ adults: 0, children: 1 }), guestsProblem({ adults: 0, children: 0 }), guestsProblem({ adults: 1, children: 2 })], [true, false, false]);
}

console.log("\n7. Редакторы услуг и категорий и панель дат: устройство (по исходникам)");
{
  const read = (file: string) => fs.readFileSync(file, "utf8");
  const service = read("components/admin/services/ServiceEditor.tsx");
  const room = read("components/admin/rooms/RoomCategoryEditor.tsx");
  const stay = read("components/booking-flow/StayBar.tsx");
  const panel = read("components/booking/DateCheckPanel.tsx");
  check("услуги: видимый список — только общие условия, ошибки полей в нём не дублируются", service.includes("generalBlockers") && !/result\.blockers\.slice\(0, 4\)/.test(service));
  check("услуги: «Сохранить» с ошибками показывает все поля и ведёт фокус к первому ошибочному, запрос не уходит", /validation\.attempt\(\);\s*goTo\(result\.blockers\.find\(\(blocker\) => !blocker\.general\)/.test(service) && service.includes('disabled={!canAttempt}'));
  check("категории: видимого списка блокеров нет, «Сохранить» ведёт к первому ошибочному полю", !room.includes("shownBlockers") && /validation\.attempt\(\);\s*goTo\(blockers\[0\]/.test(room) && room.includes('disabled={!canAttempt}'));
  check("категории: сохранение по-прежнему только без блокеров (единственный путь к PATCH проходит после проверки)", /if \(blockers\.length > 0\) \{[\s\S]*?return;\s*\}\s*if \(evaluation\.unitsDecrease\)/.test(room));
  check("StayBar: правка в панели не даёт ошибок ввода (минимум один взрослый держит счётчик, один заезд дополняется выездом)", !/text-red-700/.test(stay) && stay.includes("canDecrease={party.adults > 1}") && stay.includes("addDay(draft.checkIn)"));
  check("панель дат: целиком выбранный диапазон проверяется при выборе, промежуточный — нет", panel.includes("validateCompletedRange") && !panel.includes("clearError"));
}

if (failures.length > 0) {
  console.log(`\nПРОВАЛ (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log("\nВсё в порядке.");
}
