"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { dangerButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";
import { EmptyNote, SectionHeader } from "@/components/admin/services/ui";
import { siteConfig } from "@/config/site.config";
import { MAX_DOCUMENT_BYTES, formatDocumentSize } from "@/lib/documentFile";
import { menuUrl, type MenuSlotState, type RestaurantMenuSlot } from "@/lib/restaurantMenu";

const subscribeNothing = () => () => {};

type Failure = Record<string, unknown>;
type Slot = MenuSlotState & { label: string };

const FALLBACK: Record<string, string> = {
  stale: "Эту позицию уже изменили — в другой вкладке или другой администратор. Показано актуальное состояние; ваше действие не выполнено, повторите его.",
  empty: "Файла у этой позиции уже нет — его удалили в другой вкладке. Показано актуальное состояние.",
  not_found: "Такой позиции нет. Обновите страницу.",
};

const failText = (data: Failure): string =>
  typeof data.message === "string" && data.message ? data.message : (FALLBACK[String(data.error)] ?? "Не удалось выполнить действие. Прежний файл не изменён. Попробуйте ещё раз.");

/** Дата изменения для владельца — по часовому поясу отеля, одинаково на сервере и в браузере */
const formatUpdated = (value: string): string => {
  const date = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", { timeZone: siteConfig.business.timezone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
};

/** Заведомо негодный файл отсекаем до запроса (сервер всё равно проверит заново) */
function preflight(file: File): string | null {
  if (file.size === 0) return `«${file.name}»: файл пустой.`;
  if (file.size > MAX_DOCUMENT_BYTES) return `«${file.name}»: файл больше ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} МБ.`;
  return null;
}

/** Отправка PDF (тело запроса — сам файл); отказ разбирается так же, как у JSON-ручек */
async function sendFile(url: string, file: File, signal: AbortSignal): Promise<{ status: number; data: Failure } | null> {
  let res: Response;
  try {
    res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: file, signal });
  } catch (error) {
    if ((error as Error).name === "AbortError") return { status: 0, data: { error: "client_aborted", message: "Загрузка отменена. Прежний файл не изменён." } };
    return { status: 0, data: { error: "network", message: "Нет связи с сервером. Прежний файл не изменён — проверьте интернет и повторите." } };
  }
  if (res.status === 401) {
    window.location.assign("/admin/login");
    return null;
  }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Failure };
}

/**
 * PDF-меню ресторана: три позиции (какие есть у отеля и как называются, задаёт студия). Загрузить файл, заменить его, открыть,
 * удалить с подтверждением. Отдельного переключателя публикации нет: позиция с файлом показывается на сайте, без файла — нет.
 * После замены файл открывается по тому же адресу; неудачная замена оставляет прежний PDF. Каждое действие несёт версию позиции;
 * если её уже изменили в другой вкладке, действие не выполняется, строка показывает актуальное состояние. Пока идёт запрос,
 * позиции заперты.
 */
export function MenuManager({ initial }: { initial: Slot[] }) {
  const headingId = useId();
  const [slots, setSlots] = useState<Slot[]>(initial);
  const [busy, setBusy] = useState<RestaurantMenuSlot | null>(null);
  const [confirming, setConfirming] = useState<RestaurantMenuSlot | null>(null);
  const [message, setMessage] = useState<{ slot: RestaurantMenuSlot | null; kind: "ok" | "error"; text: string } | null>(null);
  const upload = useRef<AbortController | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  // Кнопка «Загрузить» оживает только после гидратации: до неё выбранный файл некому принять
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);

  const apply = (state: MenuSlotState) => setSlots((current) => current.map((slot) => (slot.slot === state.slot ? { ...slot, ...state } : slot)));

  async function put(slot: Slot, file: File) {
    const problem = preflight(file);
    if (problem) {
      setMessage({ slot: slot.slot, kind: "error", text: problem });
      return;
    }
    const replacing = slot.bytes !== null;
    const controller = new AbortController();
    upload.current = controller;
    setBusy(slot.slot);
    setConfirming(null);
    setMessage(null);
    try {
      const res = await sendFile(`/api/admin/restaurant/menu/${slot.slot}?revision=${slot.revision}`, file, controller.signal);
      if (!res) return;
      const menu = res.data.menu as MenuSlotState | undefined;
      if (res.status === 200 && menu) {
        apply(menu);
        setMessage({ slot: slot.slot, kind: "ok", text: replacing ? `Файл «${slot.label}» заменён. Адрес на сайте прежний, открывается новая версия.` : `Файл «${slot.label}» загружен — позиция уже на сайте.` });
        return;
      }
      if (menu) apply(menu);
      setMessage({ slot: slot.slot, kind: "error", text: failText(res.data) });
    } finally {
      upload.current = null;
      setBusy(null);
    }
  }

  async function remove(slot: Slot) {
    setBusy(slot.slot);
    setMessage(null);
    try {
      const res = await sendJson(`/api/admin/restaurant/menu/${slot.slot}?revision=${slot.revision}`, "DELETE");
      if (!res) return;
      const menu = res.data.menu as MenuSlotState | undefined;
      if (menu) apply(menu);
      if (res.status === 200) setMessage({ slot: slot.slot, kind: "ok", text: `Файл «${slot.label}» удалён — позиция больше не показывается на сайте.` });
      else setMessage({ slot: slot.slot, kind: "error", text: failText(res.data) });
      setConfirming(null);
    } catch {
      setMessage({ slot: slot.slot, kind: "error", text: "Нет связи с сервером. Файл не удалён — попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  const loaded = slots.filter((slot) => slot.bytes !== null).length;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-sm md:p-6">
      <SectionHeader id={headingId} title="Меню (PDF)">
        До 3 PDF-файлов. Они отображаются на странице ресторана и открываются в браузере. Если файлов нет, блок «Меню» скрывается.
      </SectionHeader>

      {slots.length === 0 ? (
        <EmptyNote>Студия не предусмотрела позиций меню для этого отеля.</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {slots.map((slot) => {
            const has = slot.bytes !== null;
            const mine = busy === slot.slot;
            const inputId = `menu-file-${slot.slot}`;
            const note = message && message.slot === slot.slot ? message : null;
            return (
              <li key={slot.slot} className="flex flex-col gap-2 rounded-xl border border-black/10 bg-background px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium">{slot.label}</p>
                    <p className="text-sm opacity-70">
                      {has ? (
                        <>
                          Файл загружен · PDF · {formatDocumentSize(slot.bytes!)}
                          {slot.updatedAt && formatUpdated(slot.updatedAt) ? ` · изменён ${formatUpdated(slot.updatedAt)}` : ""}
                        </>
                      ) : (
                        "Файла нет — позиция на сайте не показывается."
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={(node) => {
                        inputs.current[slot.slot] = node;
                      }}
                      id={inputId}
                      type="file"
                      accept="application/pdf,.pdf"
                      tabIndex={-1}
                      aria-hidden="true"
                      disabled={busy !== null}
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        // Тот же файл можно выбрать снова (после отмены или ошибки): без сброса change не сработает
                        event.target.value = "";
                        if (file) void put(slot, file);
                      }}
                    />
                    <button type="button" data-menu-upload={slot.slot} disabled={!ready || busy !== null} onClick={() => inputs.current[slot.slot]?.click()} className={secondaryButton}>
                      {mine ? "Загружаем…" : has ? "Заменить файл" : "Загрузить PDF"}
                      <span className="sr-only"> — {slot.label}</span>
                    </button>
                    {mine && (
                      <button type="button" onClick={() => upload.current?.abort()} className={secondaryButton}>
                        Отмена
                      </button>
                    )}
                    {has && (
                      <a href={menuUrl(slot.slot)} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                        Открыть<span className="sr-only"> «{slot.label}» (PDF, в новой вкладке)</span>
                      </a>
                    )}
                    {has && confirming !== slot.slot && (
                      <button type="button" disabled={busy !== null} onClick={() => setConfirming(slot.slot)} className={secondaryButton}>
                        Удалить<span className="sr-only"> файл «{slot.label}»</span>
                      </button>
                    )}
                  </div>
                </div>
                {confirming === slot.slot && (
                  <div role="group" aria-label={`Удалить файл «${slot.label}»?`} className="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
                    <span>Удалить файл «{slot.label}»? Позиция исчезнет с сайта; загрузить файл можно будет снова.</span>
                    <button type="button" disabled={busy !== null} onClick={() => void remove(slot)} className={dangerButton}>
                      {mine ? "Удаляем…" : "Да, удалить"}
                    </button>
                    <button type="button" disabled={busy !== null} onClick={() => setConfirming(null)} className={secondaryButton}>
                      Не удалять
                    </button>
                  </div>
                )}
                <div aria-live="polite">{note && <p className={note.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>{note.text}</p>}</div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-sm opacity-70">
        {loaded === 0 ? "Сейчас на сайте меню нет." : `На сайте показано позиций: ${loaded} из ${slots.length}.`}
      </p>
    </section>
  );
}
