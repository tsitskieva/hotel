"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { dangerButton, fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import {
  COMPANY_FORM_DEFAULT,
  LEGAL_LIMITS,
  checkLegalDetails,
  legalToFormValues,
  type LegalField,
  type LegalFormValues,
} from "@/lib/legalDetailsFields";
import type { LegalDetails } from "@/types";

type TextKey = Exclude<keyof LegalFormValues, "form">;

const same = (a: LegalFormValues, b: LegalFormValues) =>
  a.form === b.form && (Object.keys(a) as (keyof LegalFormValues)[]).every((key) => a[key].trim() === b[key].trim());

function errorText(data: Record<string, unknown>): string {
  switch (data.error) {
    case "stale":
      return "Реквизиты уже изменили или очистили — в другой вкладке или другой администратор. Ваши правки не сохранены (они остались в форме): обновите страницу и внесите их заново.";
    case "invalid_fields":
      return "Проверьте отмеченные поля.";
    case "storage_error":
      return typeof data.message === "string" ? data.message : "Не удалось сохранить. Прежние данные не изменены.";
    default:
      return "Не удалось сохранить. Попробуйте ещё раз.";
  }
}

/**
 * Редактор реквизитов организации. Пишет в ту же строку, из которой их читают подвал и блок «Реквизиты» на
 * страницах «Гостям» и «Контакты» (PUT /api/admin/legal-details). Форма лишь подсказывает: правила и приведение к единому
 * виду — на сервере (lib/legalDetailsFields.ts). При отказе введённое остаётся в форме. Очистка — отдельное
 * действие с подтверждением: реквизиты исчезают отовсюду, а конфиг их не вернёт.
 */
export function LegalDetailsEditor({ legal, version }: { legal: LegalDetails | null; version: number }) {
  const router = useRouter();
  const initial = legalToFormValues(legal);
  const [seen, setSeen] = useState({ legal, version });
  const [values, setValues] = useState<LegalFormValues>(initial);
  const [serverErrors, setServerErrors] = useState<Partial<Record<LegalField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; stale?: boolean } | null>(null);
  const locked = busy || refreshing;
  const validation = useFieldValidation();

  // Сервер прислал новую версию (router.refresh после записи) — форма берёт её
  if (seen.legal !== legal || seen.version !== version) {
    setSeen({ legal, version });
    setValues(legalToFormValues(legal));
    setServerErrors({});
    setConfirmClear(false);
    validation.reset();
  }

  const changed = !same(values, initial);
  const company = values.form === "company";
  // Правила — те же функции, что на сервере (lib/legalDetailsFields.ts): обязательность, длина, цифры нужной длины, ссылка.
  // Поле красное после ухода из него или попытки сохранить; ответ сервера — сразу
  const checked = checkLegalDetails(values);
  const problems: Partial<Record<LegalField, string>> = { ...(checked.ok ? {} : checked.errors), ...serverErrors };
  const ORDER: LegalField[] = [
    "formShort",
    "formLabel",
    "name",
    "inn",
    "kpp",
    "ogrn",
    "ogrnip",
    "legalAddress",
    "registryNumber",
    "registryHref",
    "category",
    "account",
    "corrAccount",
    "bankName",
    "bik",
  ];

  function set(key: TextKey, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setServerErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setMessage((current) => (current?.stale ? current : null));
  }

  function setForm(form: "company" | "entrepreneur") {
    setValues((current) => ({ ...current, form }));
    setServerErrors({});
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await sendJson("/api/admin/legal-details", "PUT", { version, ...values });
      if (!res) return;
      if (res.status !== 200) {
        const fields = (res.data.fields ?? {}) as Partial<Record<LegalField, string>>;
        setServerErrors(fields);
        validation.reveal(...Object.keys(fields));
        setMessage({ kind: "error", text: errorText(res.data), stale: res.data.error === "stale" });
        return;
      }
      setMessage({ kind: "ok", text: "Сохранено, новые реквизиты уже на сайте." });
      startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Введённое сохранено в форме — попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await sendJson(`/api/admin/legal-details?revision=${version}`, "DELETE");
      if (!res) return;
      if (res.status !== 200) {
        setMessage({ kind: "error", text: errorText(res.data), stale: res.data.error === "stale" });
        return;
      }
      setConfirmClear(false);
      setMessage({ kind: "ok", text: "Реквизиты очищены: на сайте их больше нет." });
      startRefresh(() => router.refresh());
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером. Попробуйте ещё раз." });
    } finally {
      setBusy(false);
    }
  }

  const input = (key: TextKey, props: { max: number; placeholder?: string; inputMode?: "numeric" | "url" }) => (
    <input
      id={`legal-${key}`}
      onBlur={() => validation.touch(key)}
      value={values[key]}
      maxLength={props.max}
      inputMode={props.inputMode}
      placeholder={props.placeholder}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => set(key, e.target.value)}
      aria-invalid={validation.invalid(key, problems[key])}
      aria-describedby={`legal-${key}-hint`}
      className={fieldClass}
    />
  );

  return (
    <section aria-labelledby="legal-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="legal-heading" className="text-xl font-semibold">
          Реквизиты организации
        </h2>
        {!legal && (
          <p role="note" className="mt-2 max-w-3xl rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Реквизиты не указаны: строки в подвале и блока «Реквизиты» на страницах «Гостям» и «Контакты» сейчас нет. Заполните
            форму — они появятся.
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || locked || message?.stale) return;
          if (!validation.submit(problems, ORDER, (key) => `legal-${key}`)) return;
          void save();
        }}
        noValidate
        className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-sm md:p-6"
      >
        <fieldset disabled={locked} aria-busy={locked} className="flex min-w-0 flex-col gap-4">
          <legend className="sr-only">Реквизиты организации</legend>

          <div role="radiogroup" aria-label="Кто оказывает услуги" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {(
              [
                ["company", "Организация (ООО, АО…)"],
                ["entrepreneur", "Индивидуальный предприниматель"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" name="legal-form" checked={values.form === value} onChange={() => setForm(value)} />
                {label}
              </label>
            ))}
          </div>

          {company && (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
              <Field id="legal-formShort" label="Форма" hint="Коротко — для строки в подвале." problem={validation.checked("formShort") ? problems.formShort : undefined}>
                {input("formShort", { max: LEGAL_LIMITS.formShort, placeholder: COMPANY_FORM_DEFAULT.short })}
              </Field>
              <Field id="legal-formLabel" label="Форма полностью" hint="Для полного наименования в блоке «Реквизиты»." problem={validation.checked("formLabel") ? problems.formLabel : undefined}>
                {input("formLabel", { max: LEGAL_LIMITS.formLabel, placeholder: COMPANY_FORM_DEFAULT.label })}
              </Field>
            </div>
          )}

          <Field
            id="legal-name"
            label={company ? "Наименование (без формы)" : "Фамилия, имя, отчество"}
            hint={company ? "Например, «Панорама» — форма добавится сама." : "Форма «ИП» добавится сама."}
            problem={validation.checked("name") ? problems.name : undefined}
          >
            {input("name", { max: LEGAL_LIMITS.name })}
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="legal-inn" label="ИНН" hint={company ? "10 цифр." : "12 цифр."} problem={validation.checked("inn") ? problems.inn : undefined}>
              {input("inn", { max: 20, inputMode: "numeric" })}
            </Field>
            {company ? (
              <>
                <Field id="legal-kpp" label="КПП" hint="Необязательно. 9 цифр." problem={validation.checked("kpp") ? problems.kpp : undefined}>
                  {input("kpp", { max: 20, inputMode: "numeric" })}
                </Field>
                <Field id="legal-ogrn" label="ОГРН" hint="Необязательно. 13 цифр." problem={validation.checked("ogrn") ? problems.ogrn : undefined}>
                  {input("ogrn", { max: 20, inputMode: "numeric" })}
                </Field>
              </>
            ) : (
              <Field id="legal-ogrnip" label="ОГРНИП" hint="Необязательно. 15 цифр." problem={validation.checked("ogrnip") ? problems.ogrnip : undefined}>
                {input("ogrnip", { max: 20, inputMode: "numeric" })}
              </Field>
            )}
          </div>

          <Field
            id="legal-legalAddress"
            label="Юридический адрес"
            hint="Необязательно. Не связан с адресом отеля: адрес отеля вместо него не подставляется (его меняют в «Контактах и расположении»)."
            problem={validation.checked("legalAddress") ? problems.legalAddress : undefined}
          >
            {input("legalAddress", { max: LEGAL_LIMITS.address })}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="legal-registryNumber" label="Номер в реестре средств размещения" hint="Необязательно." problem={validation.checked("registryNumber") ? problems.registryNumber : undefined}>
              {input("registryNumber", { max: LEGAL_LIMITS.registryNumber })}
            </Field>
            <Field id="legal-registryHref" label="Ссылка на запись в реестре" hint="Необязательно, нужен номер записи." problem={validation.checked("registryHref") ? problems.registryHref : undefined}>
              {input("registryHref", { max: LEGAL_LIMITS.url, inputMode: "url", placeholder: "https://…" })}
            </Field>
          </div>

          <Field id="legal-category" label="Категория объекта" hint="Необязательно, например «Три звезды»." problem={validation.checked("category") ? problems.category : undefined}>
            {input("category", { max: LEGAL_LIMITS.category })}
          </Field>

          <div className="flex flex-col gap-3 border-t border-black/10 pt-4">
            <div>
              <h3 className="text-base font-semibold">Банковские реквизиты</h3>
              <p className="mt-1 max-w-3xl text-xs opacity-60">
                Необязательно. Показываются на страницах «Гостям» и «Контакты» и входят в «Скопировать реквизиты» — только заполненные
                поля; в подвале сайта их нет. Номера вводятся цифрами (пробелы и дефисы уберутся), ведущие нули сохраняются.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="legal-account" label="Расчётный счёт" hint="20 цифр." problem={validation.checked("account") ? problems.account : undefined}>
                {input("account", { max: 30, inputMode: "numeric" })}
              </Field>
              <Field id="legal-corrAccount" label="Корреспондентский счёт" hint="20 цифр." problem={validation.checked("corrAccount") ? problems.corrAccount : undefined}>
                {input("corrAccount", { max: 30, inputMode: "numeric" })}
              </Field>
              <Field id="legal-bankName" label="Банк" hint="Название банка, как в договоре." problem={validation.checked("bankName") ? problems.bankName : undefined}>
                {input("bankName", { max: LEGAL_LIMITS.bankName + 20 })}
              </Field>
              <Field id="legal-bik" label="БИК" hint="9 цифр." problem={validation.checked("bik") ? problems.bik : undefined}>
                {input("bik", { max: 20, inputMode: "numeric" })}
              </Field>
            </div>
          </div>
        </fieldset>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={locked || !changed || message?.stale} className={primaryButton}>
              {busy ? "Сохраняем…" : "Сохранить реквизиты"}
            </button>
            {changed && !message?.stale && (
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setValues(initial);
                  setServerErrors({});
                  setMessage(null);
                  validation.reset();
                }}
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
            {legal && !confirmClear && (
              <button type="button" disabled={locked} onClick={() => setConfirmClear(true)} className={`${secondaryButton} sm:ml-auto`}>
                Очистить реквизиты…
              </button>
            )}
          </div>

          {confirmClear && (
            <div role="alertdialog" aria-labelledby="legal-clear-title" className="flex max-w-3xl flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4">
              <p id="legal-clear-title" className="text-sm text-red-900">
                Очистить реквизиты целиком? Они исчезнут из подвала сайта, блок «Реквизиты» пропадёт со страниц «Гостям» и «Контакты».
                Вернуть их можно, заполнив форму заново — из настроек сайта они не восстановятся.
              </p>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={locked} onClick={() => void clear()} className={dangerButton}>
                  {busy ? "Очищаем…" : "Да, очистить"}
                </button>
                <button type="button" disabled={locked} onClick={() => setConfirmClear(false)} className={secondaryButton}>
                  Отмена
                </button>
              </div>
            </div>
          )}

          <div aria-live="polite">
            {message && <p className={message.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{message.text}</p>}
          </div>
        </div>
      </form>
    </section>
  );
}

function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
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
