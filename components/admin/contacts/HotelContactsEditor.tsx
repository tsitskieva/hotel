"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FocusEvent, type ReactNode } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import type { HotelContactField } from "@/lib/hotelContactFields";
import { HOTEL_CONTACT_LIMITS } from "@/lib/hotelContactLimits";
import type { PostalAddress } from "@/types";

/** Значения формы — строки, как их видит владелец; пустое необязательное поле — «канала нет» */
export interface HotelContactsFormValues {
  phone: string;
  email: string;
  telegram: string;
  whatsapp: string;
  vkUrl: string;
  address: PostalAddress;
  yandexPlaceUrl: string;
}

type AddressKey = keyof PostalAddress;
type FieldKey = Exclude<keyof HotelContactsFormValues, "address"> | AddressKey;

const ADDRESS_KEYS: AddressKey[] = ["postalCode", "city", "street", "district"];

/** Ключ ошибки сервера (HotelContactField) → поле формы; у адреса ключи совпадают */
const SERVER_FIELD: Record<HotelContactField, FieldKey | null> = {
  phone: "phone",
  email: "email",
  telegram: "telegram",
  whatsapp: "whatsapp",
  vkUrl: "vkUrl",
  postalCode: "postalCode",
  city: "city",
  street: "street",
  district: "district",
  yandexPlaceUrl: "yandexPlaceUrl",
  coordinates: null,
};

const same = (a: string, b: string) => a.trim() === b.trim();

function sameValues(a: HotelContactsFormValues, b: HotelContactsFormValues): boolean {
  return (
    same(a.phone, b.phone) &&
    same(a.email, b.email) &&
    same(a.telegram, b.telegram) &&
    same(a.whatsapp, b.whatsapp) &&
    same(a.vkUrl, b.vkUrl) &&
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
 * Редактор контактов и адреса отеля. Пишет в ту же строку hotel_contacts, из которой их читает
 * весь сайт, — весь набор разом (PUT /api/admin/hotel-contacts). Форма лишь подсказывает:
 * правила и приведение к единому виду — на сервере (lib/hotelContactFields.ts). Точку на карте
 * форма не меняет — только показывает, где она.
 */
export function HotelContactsEditor({
  initial,
  pointUrl,
  phoneExample,
}: {
  initial: HotelContactsFormValues & { updatedAt: string };
  /** Ссылка на точку отеля в Яндекс Картах; null — точки нет */
  pointUrl: string | null;
  phoneExample: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState<HotelContactsFormValues>(initial);
  const [serverErrors, setServerErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [busy, setBusy] = useState(false);
  // Пока страница получает новую версию после сохранения, форма заперта — как в редакторе услуг
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; stale?: boolean } | null>(null);
  const locked = busy || refreshing;

  const saveBar = useRef<HTMLDivElement>(null);
  function keepAboveSaveBar(event: FocusEvent) {
    const bar = saveBar.current;
    if (!bar || bar.contains(event.target)) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap > -8) window.scrollBy({ top: overlap + 16 });
  }

  // Сервер прислал новую версию (router.refresh после сохранения) — форма берёт её
  if (saved !== initial) {
    setSaved(initial);
    setValues(initial);
    setServerErrors({});
  }

  const changed = !sameValues(values, initial);
  const addressChanged = ADDRESS_KEYS.some((key) => !same(values.address[key], initial.address[key]));

  // Обязательные поля — подсказка сразу; остальное проверяет сервер
  const problems: Partial<Record<FieldKey, string>> = { ...serverErrors };
  if (!values.phone.trim()) problems.phone = "Укажите телефон отеля";
  if (!values.email.trim()) problems.email = "Укажите почту отеля";
  if (!values.address.street.trim()) problems.street = "Укажите улицу и дом";
  const hasProblems = Object.keys(problems).length > 0;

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

  function set(key: Exclude<FieldKey, AddressKey>, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    clearProblem(key);
  }

  function setAddress(key: AddressKey, value: string) {
    setValues((current) => ({ ...current, address: { ...current.address, [key]: value } }));
    clearProblem(key);
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const addressWasChanged = addressChanged;
    try {
      const res = await sendJson("/api/admin/hotel-contacts", "PUT", { ...values, updatedAt: initial.updatedAt });
      if (!res) return;
      if (res.status !== 200) {
        const fields = (res.data.fields ?? {}) as Partial<Record<HotelContactField, string>>;
        const mapped: Partial<Record<FieldKey, string>> = {};
        for (const [field, text] of Object.entries(fields)) {
          const key = SERVER_FIELD[field as HotelContactField];
          if (key && text) mapped[key] = text;
        }
        setServerErrors(mapped);
        setMessage({ kind: "error", text: errorText(res.data), stale: res.data.error === "stale" });
        return;
      }
      setMessage({
        kind: "ok",
        text:
          addressWasChanged && pointUrl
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

  const input = (
    key: Exclude<FieldKey, AddressKey>,
    props: { max: number; inputMode?: "tel" | "email" | "url"; placeholder?: string; className?: string }
  ) => (
    <input
      id={`field-${key}`}
      value={values[key]}
      maxLength={props.max}
      inputMode={props.inputMode}
      placeholder={props.placeholder}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={key in problems ? true : undefined}
      aria-describedby={`field-${key}-hint`}
      className={props.className ?? fieldClass}
    />
  );

  const addressInput = (key: AddressKey, placeholder?: string) => (
    <input
      id={`field-${key}`}
      value={values.address[key]}
      maxLength={HOTEL_CONTACT_LIMITS[key]}
      placeholder={placeholder}
      autoComplete="off"
      onChange={(e) => setAddress(key, e.target.value)}
      aria-invalid={key in problems ? true : undefined}
      aria-describedby={`field-${key}-hint`}
      className={fieldClass}
    />
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed || hasProblems || locked || message?.stale) return;
        void save();
      }}
      onFocus={keepAboveSaveBar}
      className="flex flex-col gap-6 pb-24"
      noValidate
    >
      <fieldset disabled={locked} aria-busy={locked} className="flex flex-col gap-6 min-w-0">
        <Group title="Контакты" intro="Основной телефон и почта отеля.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="field-phone"
              label="Телефон"
              hint={`В шапке, подвале, письмах и на странице заявки. Можно в любом виде — сохранится как «${phoneExample}».`}
              problem={problems.phone}
            >
              {input("phone", { max: 40, inputMode: "tel", placeholder: phoneExample })}
            </Field>
            <Field
              id="field-email"
              label="Почта"
              hint="В подвале и реквизитах. На неё же приходят ответы гостей на письма о заявке."
              problem={problems.email}
            >
              {input("email", { max: HOTEL_CONTACT_LIMITS.email, inputMode: "email", placeholder: "info@hotel.ru" })}
            </Field>
          </div>
        </Group>

        <Group
          title="Мессенджеры и соцсети"
          intro="Необязательно. Если поле пустое, значка этой сети на сайте не будет."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="field-telegram"
              label="Telegram"
              hint="Имя аккаунта отеля в Telegram. Если удобнее, вставьте ссылку t.me/… — сохранится имя."
              problem={problems.telegram}
            >
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm opacity-50">
                  @
                </span>
                {input("telegram", { max: HOTEL_CONTACT_LIMITS.url, placeholder: "panorama_hotel", className: `${fieldClass} pl-7` })}
              </div>
            </Field>
            <Field
              id="field-whatsapp"
              label="Номер WhatsApp"
              hint={`Номер, к которому подключён WhatsApp, в любом виде — например, ${phoneExample}.`}
              problem={problems.whatsapp}
            >
              {input("whatsapp", { max: 40, inputMode: "tel", placeholder: phoneExample })}
            </Field>
          </div>
          <Field id="field-vkUrl" label="Страница ВКонтакте" hint="Ссылка на страницу отеля, например vk.com/panorama_hotel." problem={problems.vkUrl}>
            {input("vkUrl", { max: HOTEL_CONTACT_LIMITS.url, inputMode: "url", placeholder: "vk.com/…" })}
          </Field>
        </Group>

        <Group
          title="Адрес отеля"
          intro="Адрес здания, куда приезжают гости: блок «Расположение», подвал, страница заявки и «Фактический адрес» в реквизитах. Юридический адрес компании здесь не меняется."
        >
          <Field id="field-street" label="Улица и дом" hint="Так адрес показывается на сайте, например «ул. Ирчи Казака, 41»." problem={problems.street}>
            {addressInput("street")}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="field-city" label="Город" hint="Необязательно. Нужен для полного адреса в реквизитах и на странице заявки." problem={problems.city}>
              {addressInput("city")}
            </Field>
            <Field id="field-postalCode" label="Индекс" hint="Необязательно. Только для полного адреса в реквизитах." problem={problems.postalCode}>
              {addressInput("postalCode")}
            </Field>
          </div>
          <Field id="field-district" label="Район" hint="Необязательно. Строка под улицей в «Расположении» и подвале." problem={problems.district}>
            {addressInput("district")}
          </Field>
          {addressChanged && pointUrl && (
            <p role="note" className="rounded-xl bg-amber-50 text-amber-900 px-4 py-3 text-sm max-w-3xl">
              Адрес изменён, а точка на карте пока осталась прежней. Если отель переехал, положение точки можно будет
              изменить отдельно.
            </p>
          )}
        </Group>

        <Group title="Яндекс Карты" intro="Куда ведут «Построить маршрут» и адрес в подвале.">
          <Field
            id="field-yandexPlaceUrl"
            label="Ссылка на карточку объекта в Яндекс Картах"
            hint="Необязательно. Если не заполнено, ссылка будет построена по точке отеля."
            problem={problems.yandexPlaceUrl}
          >
            {input("yandexPlaceUrl", { max: HOTEL_CONTACT_LIMITS.url, inputMode: "url", placeholder: "https://yandex.ru/maps/-/…" })}
          </Field>
          <div className="flex flex-col gap-1 text-sm">
            <p className="font-medium">Точка на карте</p>
            {pointUrl ? (
              <p className="opacity-70">
                Задана при настройке сайта —{" "}
                <a href={pointUrl} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
                  посмотреть на Яндекс Картах<span className="sr-only"> (откроется в новой вкладке)</span>
                </a>
                . Изменить её здесь пока нельзя.
              </p>
            ) : (
              <p className="opacity-70">Не задана — карты на главной нет. Задать точку здесь пока нельзя.</p>
            )}
          </div>
        </Group>
      </fieldset>

      {/* Сохранение — внизу экрана, чтобы не листать форму */}
      <div ref={saveBar} className="sticky bottom-0 z-10 -mx-1 rounded-2xl bg-card/95 backdrop-blur shadow-md p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={locked || !changed || hasProblems || message?.stale} className={primaryButton}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
          {changed && !message?.stale && (
            <button
              type="button"
              onClick={() => {
                setValues(initial);
                setServerErrors({});
                setMessage(null);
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
          {hasProblems && changed && !message && <span className="text-sm text-red-600">Исправьте отмеченные поля</span>}
        </div>
        <div aria-live="polite">
          {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
        </div>
      </div>
    </form>
  );
}

function Group({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6 flex flex-col gap-4">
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
      {/* Есть всегда: на него ссылается aria-describedby поля */}
      <p id={`${id}-hint`} className={problem ? "text-xs text-red-600" : hint ? "text-xs opacity-60" : "sr-only"}>
        {problem ?? hint}
      </p>
    </div>
  );
}
