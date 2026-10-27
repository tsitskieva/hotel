"use client";

import { useId, useState } from "react";
import { fieldClass, primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { NETWORK_ERROR, SectionHeader, useUnsavedGuard } from "@/components/admin/services/ui";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";
import { HOURS_ERROR_TEXT, HOURS_MAX, HOURS_PLACEHOLDERS, checkHoursField, hoursLength, isOverLimit, normalizeHoursText, type HoursKey } from "@/lib/restaurantHours";

interface Snapshot {
  restaurant: string;
  breakfast: string;
  version: string;
}

type Notice = { kind: "ok" | "error"; text: string };
type Draft = Record<HoursKey, string>;

const LABELS: Record<HoursKey, string> = { restaurant: "Часы работы ресторана", breakfast: "Часы завтрака" };

const toDraft = (snapshot: Snapshot): Draft => ({ restaurant: snapshot.restaurant, breakfast: snapshot.breakfast });
const normalizeDraft = (draft: Draft, keys: HoursKey[]) => JSON.stringify(keys.map((key) => normalizeHoursText(draft[key])));

/**
 * Часы работы ресторана и завтрака — два обычных однострочных текстовых поля. Текст не интерпретируется: что введено, то и увидят гости.
 * Пустое поле допустимо (на сайте этой строки нет). Не больше 80 символов — проверка тут и на сервере; значение, перенесённое из
 * прежнего расписания и длиннее лимита, показано целиком и проходит, пока его не меняют.
 *
 * ОДИН ЧЕРНОВИК и явное сохранение: ввод меняет только черновик, на сервер ничего не уходит, пока владелец не нажмёт «Сохранить часы»
 * (POST /api/admin/restaurant/hours) с версией, с которой открыт экран. Отказ введённого не стирает. «Устарело» (поля уже изменили в другой
 * вкладке): конфликт не затирает ни сохранённое, ни черновик — владелец выбирает «Показать сохранённые часы» или «Заменить сохранённые
 * часы моими»; замена идёт с версией из ответа, и сервер проверяет её заново: если между конфликтом и заменой были ещё правки, замены
 * нет, черновик остаётся. Часы завтрака показываются, только если завтрак включила студия.
 */
export function HoursEditor({ initial, breakfastEnabled }: { initial: Snapshot; breakfastEnabled: boolean }) {
  const headingId = useId();
  const [saved, setSaved] = useState<Snapshot>(initial);
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Актуальные значения другой вкладки, когда наш экран устарел
  const [stale, setStale] = useState<Snapshot | null>(null);
  const [serverErrors, setServerErrors] = useState<Partial<Record<HoursKey, string>>>({});

  const validation = useFieldValidation();
  const keys: HoursKey[] = breakfastEnabled ? ["restaurant", "breakfast"] : ["restaurant"];
  const dirty = normalizeDraft(draft, keys) !== normalizeDraft(toDraft(saved), keys);
  useUnsavedGuard(dirty && !busy);

  // Ошибки по полям — те же правила, что на сервере: слишком длинное изменённое значение
  const errors: Partial<Record<HoursKey, string>> = { ...serverErrors };
  for (const key of keys) {
    if (!checkHoursField(draft[key], saved[key]).ok) errors[key] = HOURS_ERROR_TEXT;
  }

  function change(key: HoursKey, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice(null);
    setServerErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  }

  async function save(version = saved.version) {
    // Замена по версии, полученной вместе с актуальными значениями другой вкладки. Сервер всё равно сверяет её с базой: если поля
    // изменили ещё раз, будет `stale` — без записи
    const replacing = version !== saved.version;
    // Слишком длинное значение: красное поле и фокус на нём, запроса нет
    if (!validation.submit(errors, keys, (key) => `restaurant-hours-${key}`)) return;
    setBusy(true);
    setNotice(null);
    setServerErrors({});
    try {
      const res = await sendJson("/api/admin/restaurant/hours", "POST", {
        version,
        restaurant: draft.restaurant,
        ...(breakfastEnabled ? { breakfast: draft.breakfast } : {}),
      });
      // null — сессия кончилась, браузер уходит на вход
      if (!res) return;
      const data = res.data as Partial<Snapshot> & { error?: string; fields?: Partial<Record<HoursKey, string>> };
      if (res.status === 200 && typeof data.restaurant === "string" && typeof data.breakfast === "string" && data.version) {
        const next = { restaurant: data.restaurant, breakfast: data.breakfast, version: data.version };
        setSaved(next);
        setDraft(toDraft(next));
        setStale(null);
        setNotice({ kind: "ok", text: "Часы сохранены — они уже на сайте." });
        return;
      }
      if (res.status === 409 && data.error === "stale" && typeof data.restaurant === "string" && typeof data.breakfast === "string" && data.version) {
        // Черновик не трогается ни здесь, ни при повторном отказе. Версия в ответе — актуальная на этот момент; замена, запрошенная
        // по прежней версии, не выполнена (`replacing`)
        setStale({ restaurant: data.restaurant, breakfast: data.breakfast, version: data.version });
        setNotice({
          kind: "error",
          text: replacing
            ? "Часы изменили ещё раз, пока вы выбирали, — замена не выполнена, сохранённые часы не тронуты. Ниже — их новое состояние; ваш черновик остался в окне."
            : "Часы уже изменили — в другой вкладке или другой администратор. Ваш черновик не сохранён и остался в окне. Выберите, что делать, ниже.",
        });
        return;
      }
      if (res.status === 400 && data.error === "invalid_fields") {
        setServerErrors(Object.fromEntries(Object.keys(data.fields ?? {}).map((key) => [key, HOURS_ERROR_TEXT])));
        validation.reveal(...Object.keys(data.fields ?? {}));
        setNotice({ kind: "error", text: "Проверьте отмеченные поля. Ничего не сохранено." });
        return;
      }
      setNotice({
        kind: "error",
        text: data.error === "bad_origin" ? "Запрос отклонён: откройте админку по обычному адресу сайта и повторите. Ничего не сохранено." : "Не удалось сохранить. Ничего не изменилось — попробуйте ещё раз.",
      });
    } catch {
      setNotice({ kind: "error", text: `${NETWORK_ERROR} Ничего не сохранено.` });
    } finally {
      setBusy(false);
    }
  }

  function showSaved() {
    if (!stale) return;
    setSaved(stale);
    setDraft(toDraft(stale));
    setStale(null);
    setServerErrors({});
    setNotice({ kind: "ok", text: "Показаны актуальные сохранённые часы. Ваш прежний черновик заменён." });
  }

  const shown = (value: string) => (normalizeHoursText(value) || "не указано");

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-sm md:p-6">
      <SectionHeader id={headingId} title="Часы работы">
        Укажите часы работы ресторана и время завтрака так, как их должны видеть гости на сайте.
      </SectionHeader>

      <div className="flex flex-col gap-4">
        {keys.map((key) => {
          const id = `restaurant-hours-${key}`;
          const length = hoursLength(draft[key]);
          const error = errors[key];
          // Значение длиннее лимита, перенесённое из прежнего расписания и ещё не изменённое
          const migrated = isOverLimit(saved[key]) && normalizeHoursText(draft[key]) === saved[key];
          return (
            <div key={key} className="flex flex-col gap-1.5">
              <label htmlFor={id} className="text-sm font-medium">
                {LABELS[key]}
              </label>
              <input
                id={id}
                type="text"
                value={draft[key]}
                placeholder={HOURS_PLACEHOLDERS[key]}
                autoComplete="off"
                spellCheck={false}
                readOnly={busy}
                onBlur={() => validation.touch(key)}
                aria-invalid={validation.invalid(key, error)}
                aria-describedby={`${id}-help`}
                onChange={(event) => change(key, event.target.value)}
                className={fieldClass}
              />
              <p id={`${id}-help`} className="flex flex-wrap justify-between gap-x-3 text-xs">
                <span className="opacity-60">
                  {migrated ? `Значение перенесено из прежнего расписания и длиннее ${HOURS_MAX} символов — оно показано полностью. При изменении действует обычный лимит.` : ""}
                  <FieldProblem id={`${id}-problem`} text={validation.checked(key) ? error : undefined} />
                </span>
                <span className="tabular-nums opacity-60">
                  {length} / {HOURS_MAX}
                </span>
              </p>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-black/5 pt-3">
        <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={primaryButton}>
          {busy ? "Сохраняем…" : "Сохранить часы"}
        </button>
        {dirty && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(toDraft(saved));
              setServerErrors({});
              setNotice(null);
              validation.reset();
            }}
            className={secondaryButton}
          >
            Отменить изменения
          </button>
        )}
        {dirty && !busy && <span className="text-sm opacity-70">Есть несохранённые изменения часов.</span>}
      </div>

      {stale && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>
            Другая вкладка сохранила часы. Сейчас сохранено — ресторан: <strong>{shown(stale.restaurant)}</strong>
            {breakfastEnabled && (
              <>
                ; завтрак: <strong>{shown(stale.breakfast)}</strong>
              </>
            )}
            .
          </p>
          <p>
            «Заменить сохранённые часы моими» запишет ваш вариант — ресторан: <strong>{shown(draft.restaurant)}</strong>
            {breakfastEnabled && (
              <>
                ; завтрак: <strong>{shown(draft.breakfast)}</strong>
              </>
            )}
            . Запись проверит, что с этого момента часы никто не менял; если изменили, замены не будет, а ваш вариант останется в окне.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={showSaved} className={secondaryButton}>
              Показать сохранённые часы
            </button>
            <button type="button" disabled={busy} onClick={() => void save(stale.version)} className={secondaryButton}>
              Заменить сохранённые часы моими
            </button>
          </div>
        </div>
      )}

      <div aria-live="polite">{notice && <p className={notice.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{notice.text}</p>}</div>
    </section>
  );
}
