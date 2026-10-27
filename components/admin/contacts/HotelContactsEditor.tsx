"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent, type ReactNode } from "react";
import { LocationPicker } from "@/components/admin/contacts/LocationPicker";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import type { MapPoint } from "@/components/map/yandexLeaflet";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { PrefixedLinkInput } from "@/components/ui/PrefixedLinkInput";
import { EMAIL_PATTERN } from "@/lib/bookingDraft";
import type { HotelContactField } from "@/lib/hotelContactFields";
import { HOTEL_CONTACT_LIMITS } from "@/lib/hotelContactLimits";
import { parseTelegram, parseYandexPlaceUrl } from "@/lib/hotelLinkRules";
import { LINK_PREFIXES, toLinkValue } from "@/lib/linkPrefix";
import { phoneProblem, toPhoneMask } from "@/lib/phoneMask";
import { PHONE_EMPTY_ERROR, PHONE_ERROR } from "@/lib/phoneMessages";
import { useFieldValidation } from "@/lib/useFieldValidation";
import type { PostalAddress } from "@/types";

/**
 * Значения основной формы — строки, как их видит владелец; пустое необязательное поле — «канала нет». Точки здесь нет
 * (её ставит отдельное действие на карте), района и страницы ВКонтакте тоже: район из админки убран (значение в базе
 * сохраняется), соцсети — отдельный список.
 */
export interface HotelContactsFormValues {
  phone: string;
  email: string;
  telegram: string;
  whatsapp: string;
  address: Omit<PostalAddress, "district">;
  yandexPlaceUrl: string;
}

type AddressKey = keyof HotelContactsFormValues["address"];
type TextKey = Exclude<keyof HotelContactsFormValues, "address">;
type FieldKey = TextKey | AddressKey;

const ADDRESS_KEYS: AddressKey[] = ["postalCode", "city", "street"];

/** Ключ ошибки сервера (HotelContactField) → поле формы; у адреса ключи совпадают */
const SERVER_FIELD: Partial<Record<HotelContactField, FieldKey>> = {
  phone: "phone",
  email: "email",
  telegram: "telegram",
  whatsapp: "whatsapp",
  postalCode: "postalCode",
  city: "city",
  street: "street",
  yandexPlaceUrl: "yandexPlaceUrl",
};

const same = (a: string, b: string) => a.trim() === b.trim();

/** Только поля формы: на сервер уходит ровно они (лишний ключ — отказ), точка и версия — отдельно */
function formOf(source: HotelContactsFormValues): HotelContactsFormValues {
  return {
    phone: source.phone,
    email: source.email,
    telegram: source.telegram,
    whatsapp: source.whatsapp,
    address: { postalCode: source.address.postalCode, city: source.address.city, street: source.address.street },
    yandexPlaceUrl: source.yandexPlaceUrl,
  };
}

/**
 * Значения для полей: телефон и WhatsApp — в маске +7, Telegram — адресом t.me/имя (хранится имя, а в поле префикс сервиса).
 * На сервер уходит то же, что показано: он приводит и то и другое к прежнему виду хранения.
 */
function displayForm(source: HotelContactsFormValues): HotelContactsFormValues {
  const form = formOf(source);
  return {
    ...form,
    phone: toPhoneMask(form.phone),
    whatsapp: toPhoneMask(form.whatsapp),
    telegram: toLinkValue(form.telegram, LINK_PREFIXES.telegram),
  };
}

function sameValues(a: HotelContactsFormValues, b: HotelContactsFormValues): boolean {
  return (
    same(a.phone, b.phone) &&
    same(a.email, b.email) &&
    same(a.telegram, b.telegram) &&
    same(a.whatsapp, b.whatsapp) &&
    same(a.yandexPlaceUrl, b.yandexPlaceUrl) &&
    ADDRESS_KEYS.every((key) => same(a.address[key], b.address[key]))
  );
}

/** Отказ ручки словами владельца */
function errorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "stale":
      return "Контакты уже изменили — в другой вкладке или другой администратор. Ваши правки не сохранены: обновите страницу и внесите их заново.";
    case "invalid_fields":
      return "Проверьте отмеченные поля.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

/**
 * Редактор контактов, адреса и точки отеля на карте. Поля формы пишутся в ту же строку hotel_contacts, из которой их читает
 * весь сайт, — весь набор разом (PUT /api/admin/hotel-contacts). Форма лишь подсказывает: правила и приведение к единому
 * виду — на сервере (lib/hotelContactFields.ts).
 *
 * ТОЧКА НА КАРТЕ — отдельное действие (LocationPicker): «Изменить точку» → метка → «Сохранить точку» пишет ТОЛЬКО координаты
 * (POST /api/admin/hotel-contacts/point), форма и её несохранённые поля не затрагиваются. Версия строки (`version`) у формы и
 * у точки общая: успешная запись точки обновляет её здесь же, без обновления страницы, поэтому следующее «Сохранить» формы
 * не получит отказ и не вернёт старые координаты (форма их не пишет), а запись из другой вкладки по-прежнему даёт `stale`.
 * Адрес, точка и ссылка на карточку в Яндекс Картах независимы: ни одно не меняет другое.
 */
export function HotelContactsEditor({
  initial,
  tilesApiKey,
  markerLabel,
}: {
  initial: HotelContactsFormValues & { updatedAt: string; /** Сохранённая точка отеля; null — точки нет */ coordinates: MapPoint | null };
  /** Ключ API Тайлов Яндекса для карты выбора точки (lib/mapTiles.ts); пустой — карты нет */
  tilesApiKey: string;
  /** Подпись метки отеля — как на карте главной */
  markerLabel: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState<HotelContactsFormValues>(() => displayForm(initial));
  // Версия строки, с которой работает экран, и сохранённая точка: меняются записью точки без обновления страницы
  const [version, setVersion] = useState(initial.updatedAt);
  const [point, setPoint] = useState<MapPoint | null>(initial.coordinates);
  const [pointSaved, setPointSaved] = useState(false);
  const [serverErrors, setServerErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [busy, setBusy] = useState(false);
  // Пока страница получает новую версию после сохранения, форма заперта — как в редакторе услуг
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; stale?: boolean } | null>(null);
  const locked = busy || refreshing;
  const validation = useFieldValidation();
  // Прежняя запись телефона не в маске (чужой код страны) остаётся допустимой, пока её не меняли
  const initialForm = displayForm(initial);
  const initialPhones = { phone: toPhoneMask(initial.phone), whatsapp: toPhoneMask(initial.whatsapp) };

  const saveBar = useRef<HTMLDivElement>(null);
  function keepAboveSaveBar(event: FocusEvent) {
    const bar = saveBar.current;
    if (!bar || bar.contains(event.target)) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap > -8) window.scrollBy({ top: overlap + 16 });
  }

  // Сервер прислал новую версию строки (router.refresh после сохранения формы) — форма берёт её. Сравнение по версии
  // (updatedAt), а не по объекту: страница может обновиться без смены контактов, и черновик при этом не сбрасывается. Версия,
  // которую экран уже знает (запись точки), черновик формы тоже не сбрасывает
  if (saved.updatedAt !== initial.updatedAt) {
    setSaved(initial);
    if (initial.updatedAt !== version) {
      setValues(displayForm(initial));
      setServerErrors({});
      validation.reset();
    }
    setVersion(initial.updatedAt);
    setPoint(initial.coordinates);
  }

  const changed = !sameValues(values, initialForm);
  const addressChanged = ADDRESS_KEYS.some((key) => !same(values.address[key], initial.address[key]));

  // Правила: телефон, почта и улица обязательны; номера — полная маска; Telegram и ссылка на карточку — теми же функциями,
  // что и на сервере (lib/hotelLinkRules.ts). Поле красное после ухода из него или попытки сохранить; ответ сервера — сразу
  const phoneIssue = phoneProblem(values.phone, { required: true, keep: initialPhones.phone });
  const whatsappIssue = phoneProblem(values.whatsapp, { keep: initialPhones.whatsapp });
  const telegram = values.telegram.trim() ? parseTelegram(values.telegram) : null;
  const yandex = values.yandexPlaceUrl.trim() ? parseYandexPlaceUrl(values.yandexPlaceUrl) : null;
  const email = values.email.trim();
  const own: Partial<Record<FieldKey, string>> = {};
  if (phoneIssue) own.phone = phoneIssue === "empty" ? PHONE_EMPTY_ERROR : PHONE_ERROR;
  if (!email) own.email = "Укажите почту отеля";
  else if (!EMAIL_PATTERN.test(email)) own.email = "Проверьте адрес почты";
  if (whatsappIssue) own.whatsapp = PHONE_ERROR;
  if (telegram && !telegram.ok) own.telegram = telegram.error;
  if (yandex && !yandex.ok) own.yandexPlaceUrl = yandex.error;
  if (!values.address.street.trim()) own.street = "Укажите улицу и дом";
  const problems: Partial<Record<FieldKey, string>> = { ...own, ...serverErrors };
  const FIELD_ORDER: FieldKey[] = ["phone", "email", "telegram", "whatsapp", "street", "city", "postalCode", "yandexPlaceUrl"];

  function clearProblem(key: FieldKey) {
    setServerErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    // «Контакты уже изменили» держится до обновления страницы: сохранить эту форму всё равно нельзя
    setMessage((current) => (current?.stale ? current : null));
  }

  function set(key: TextKey, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    clearProblem(key);
  }

  function setAddress(key: AddressKey, value: string) {
    setValues((current) => ({ ...current, address: { ...current.address, [key]: value } }));
    clearProblem(key);
  }

  /** К карте из предупреждения про адрес: прокрутка и фокус на заголовок группы (без анимации при reduced-motion) */
  function goToMap() {
    const group = document.getElementById("hotel-location-group");
    if (!group) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    group.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
    group.focus({ preventScroll: true });
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const addressOnly = addressChanged && point !== null;
    try {
      const res = await sendJson("/api/admin/hotel-contacts", "PUT", { ...formOf(values), updatedAt: version });
      if (!res) return;
      if (res.status !== 200) {
        const fields = (res.data.fields ?? {}) as Partial<Record<HotelContactField, string>>;
        const mapped: Partial<Record<FieldKey, string>> = {};
        for (const [field, text] of Object.entries(fields)) {
          const key = SERVER_FIELD[field as HotelContactField];
          if (key && text) mapped[key] = text;
        }
        setServerErrors(mapped);
        validation.reveal(...Object.keys(mapped));
        setMessage({ kind: "error", text: errorText(res.data), stale: res.data.error === "stale" });
        return;
      }
      setMessage({
        kind: "ok",
        text: addressOnly
          ? "Сохранено, новые данные уже на сайте. Точка на карте осталась прежней."
          : "Сохранено, новые данные уже на сайте.",
      });
      startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Сохранить только точку (null — убрать). Форма не затрагивается: на сервер уходит версия строки и координаты. Успех —
   * экран получает новую версию и точку; отказ (`stale`, неверные данные, нет связи) ничего не меняет — окно карты
   * остаётся как было, а сообщение называет причину.
   */
  async function savePoint(coordinates: MapPoint | null): Promise<{ ok: true } | { ok: false; text: string }> {
    setBusy(true);
    try {
      const res = await sendJson("/api/admin/hotel-contacts/point", "POST", { updatedAt: version, coordinates });
      if (!res) return { ok: false, text: "Сессия закончилась." };
      if (res.status !== 200) {
        const stale = res.data.error === "stale";
        const text = stale
          ? "Контакты уже изменили — в другой вкладке или другой администратор. Точка не записана. Обновите страницу: несохранённые поля формы выше при этом пропадут, скопируйте их."
          : res.data.error === "bad_origin"
            ? "Запрос отклонён: откройте админку по обычному адресу сайта и повторите."
            : res.data.error === "invalid_fields"
              ? "Точка не принята: проверьте, что она выбрана на карте."
              : "Не удалось сохранить точку. Ничего не изменилось — попробуйте ещё раз.";
        if (stale) setMessage({ kind: "error", text, stale: true });
        return { ok: false, text };
      }
      setVersion(res.data.updatedAt as string);
      setPoint((res.data.coordinates as MapPoint | null) ?? null);
      setPointSaved(true);
      return { ok: true };
    } catch {
      return { ok: false, text: "Нет связи с сервером. Точка не записана — попробуйте ещё раз." };
    } finally {
      setBusy(false);
    }
  }

  const bind = (key: FieldKey) => ({
    id: `field-${key}`,
    onBlur: () => validation.touch(key),
    "aria-invalid": validation.invalid(key, problems[key]),
    "aria-describedby": `field-${key}-hint`,
  });
  const shown = (key: FieldKey) => (validation.checked(key) ? problems[key] : undefined);

  const input = (
    key: TextKey,
    props: { max: number; inputMode?: "email" | "url"; placeholder?: string; className?: string }
  ) => (
    <input
      {...bind(key)}
      value={values[key]}
      maxLength={props.max}
      inputMode={props.inputMode}
      placeholder={props.placeholder}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => set(key, e.target.value)}
      className={props.className ?? fieldClass}
    />
  );

  const addressInput = (key: AddressKey, placeholder?: string) => (
    <input
      {...bind(key)}
      value={values.address[key]}
      maxLength={HOTEL_CONTACT_LIMITS[key]}
      placeholder={placeholder}
      autoComplete="off"
      onChange={(e) => setAddress(key, e.target.value)}
      className={fieldClass}
    />
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed || locked || message?.stale) return;
        if (!validation.submit(problems, FIELD_ORDER, (key) => `field-${key}`)) return;
        void save();
      }}
      onFocus={keepAboveSaveBar}
      className="flex flex-col gap-6 pb-2"
      noValidate
    >
      <fieldset disabled={locked} aria-busy={locked} className="flex flex-col gap-6 min-w-0">
        <Group title="Контакты" intro="Основной телефон и почта отеля.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="field-phone"
              label="Телефон"
              hint="В шапке, подвале, письмах и на странице заявки."
              problem={shown("phone")}
            >
              <PhoneInput {...bind("phone")} value={values.phone} onValueChange={(value) => set("phone", value)} autoComplete="off" className={fieldClass} />
            </Field>
            <Field
              id="field-email"
              label="Почта"
              hint="В подвале и реквизитах. На неё же приходят ответы гостей на письма о заявке."
              problem={shown("email")}
            >
              {input("email", { max: HOTEL_CONTACT_LIMITS.email, inputMode: "email", placeholder: "info@hotel.ru" })}
            </Field>
          </div>
        </Group>

        <Group
          title="Мессенджеры для связи"
          intro="Необязательно. Если поле пустое, этого мессенджера на сайте не будет. Страницы отеля в соцсетях — в отдельном блоке «Социальные сети» ниже."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="field-telegram"
              label="Telegram"
              hint="Имя аккаунта отеля в Telegram. Можно вставить ссылку t.me/… или только имя — сохранится имя."
              problem={shown("telegram")}
            >
              <PrefixedLinkInput
                {...bind("telegram")}
                service={LINK_PREFIXES.telegram}
                value={values.telegram}
                onValueChange={(value) => set("telegram", value)}
                maxLength={HOTEL_CONTACT_LIMITS.url}
                placeholder="https://t.me/panorama_hotel"
                autoComplete="off"
                className={fieldClass}
              />
            </Field>
            <Field
              id="field-whatsapp"
              label="Номер WhatsApp"
              hint="Номер, к которому подключён WhatsApp. Ссылка wa.me на этот номер строится сама."
              problem={shown("whatsapp")}
            >
              <PhoneInput {...bind("whatsapp")} value={values.whatsapp} onValueChange={(value) => set("whatsapp", value)} autoComplete="off" className={fieldClass} />
            </Field>
          </div>
        </Group>

        <Group
          title="Адрес отеля"
          intro="Адрес здания, куда приезжают гости: блок «Расположение», подвал, страница заявки и «Фактический адрес» в реквизитах. Юридический адрес компании здесь не меняется."
        >
          <Field id="field-street" label="Улица и дом" hint="Так адрес показывается на сайте, например «ул. Ирчи Казака, 41»." problem={shown("street")}>
            {addressInput("street")}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="field-city" label="Город" hint="Необязательно. Нужен для полного адреса в реквизитах и на странице заявки." problem={shown("city")}>
              {addressInput("city")}
            </Field>
            <Field id="field-postalCode" label="Индекс" hint="Необязательно. Только для полного адреса в реквизитах." problem={shown("postalCode")}>
              {addressInput("postalCode")}
            </Field>
          </div>
          {addressChanged && point && (
            <div role="note" className="rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm max-w-3xl flex flex-col items-start gap-2">
              <p>
                Адрес изменён, а точка на карте осталась прежней — сама она не переезжает. Если отель переехал,
                уточните точку на карте ниже.
              </p>
              <button type="button" onClick={goToMap} className={secondaryButton}>
                Перейти к карте
              </button>
            </div>
          )}
        </Group>

        <Group
          id="hotel-location-group"
          title="Точка на карте"
          intro="По этой точке показывается карта на главной странице, странице «Об отеле» и в «Контактах». Адрес и точка не связаны: изменение одного не меняет другое."
        >
          <LocationPicker apiKey={tilesApiKey} saved={point} markerLabel={markerLabel} disabled={locked} onSave={savePoint} />
        </Group>

        <Group id="hotel-yandex-group" title="Яндекс Карты" intro="Куда ведут «Построить маршрут» на главной странице, странице «Об отеле» и в «Контактах» и кнопка Яндекс Карт в подвале. На сами карты эта ссылка не влияет.">
          <Field
            id="field-yandexPlaceUrl"
            label="Ссылка на карточку объекта в Яндекс Картах"
            hint="Необязательно. Если не заполнено, ссылка будет построена по точке отеля."
            problem={shown("yandexPlaceUrl")}
          >
            {input("yandexPlaceUrl", { max: HOTEL_CONTACT_LIMITS.url, inputMode: "url", placeholder: "https://yandex.ru/maps/-/…" })}
          </Field>
          {pointSaved && values.yandexPlaceUrl.trim() !== "" && (
            <p role="note" className="rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm max-w-3xl">
              Ссылка на карточку не меняется вместе с точкой. Если она вела на прежнее место, обновите её — или
              очистите поле, и ссылка будет построена по новой точке.
            </p>
          )}
        </Group>
      </fieldset>

      {/* Сохранение — внизу экрана, чтобы не листать форму */}
      <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 rounded-2xl bg-card/95 backdrop-blur shadow-md p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={locked || !changed || message?.stale} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
          {changed && !message?.stale && (
            <button
              type="button"
              onClick={() => {
                setValues(initialForm);
                setServerErrors({});
                setMessage(null);
                validation.reset();
              }}
              disabled={locked}
              className={secondaryButton}
            >
              Отменить изменения
            </button>
          )}
          {message?.stale && (
            <button type="button" onClick={() => window.location.reload()} className={secondaryButton}>
              Обновить страницу
            </button>
          )}
        </div>
        <div aria-live="polite">
          {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        </div>
      </div>
    </form>
  );
}

function Group({ id, title, intro, children }: { id?: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4 outline-none scroll-mt-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {intro && <p className="mt-1 text-sm opacity-60 max-w-3xl">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {/* Пояснение остаётся всегда; ошибка поля на экране не пишется (красная рамка), для скринридера — в том же описании */}
      <p id={`${id}-hint`} className={hint ? "text-xs opacity-60" : "sr-only"}>
        {hint}
        <FieldProblem id={`${id}-problem`} text={problem} />
      </p>
    </div>
  );
}
