"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { fieldClass, primaryButton, secondaryButton } from "@/components/admin/rooms/roomAdmin";

/**
 * Общее для трёх экранов «Услуг» (частичная перестройка UX, 14 октября): плотные строки, чипы,
 * последовательные действия, черновики текста и выбор существующей услуги. Только для этих
 * экранов — глобальные стили админки и сайта не меняются.
 */

// ── Вид ──────────────────────────────────────────────────────────────────────────────────────

export type ChipTone = "ok" | "muted" | "warn" | "accent";

const CHIP_TONE: Record<ChipTone, string> = {
  ok: "bg-green-100 text-green-800",
  muted: "bg-black/5 text-black/70",
  warn: "bg-amber-100 text-amber-900",
  accent: "bg-accent-soft text-accent-deep",
};

export function Chip({ tone = "muted", title, children }: { tone?: ChipTone; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${CHIP_TONE[tone]}`}>
      {children}
    </span>
  );
}

/** Счётчик секции: «На сайте: 3 из 4» */
export function CounterChip({ children }: { children: ReactNode }) {
  return <span className="inline-block whitespace-nowrap rounded-full border border-black/10 px-2.5 py-0.5 text-xs font-medium">{children}</span>;
}

export const rowClass = "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 sm:flex-nowrap";
export const smallButton =
  "inline-flex min-h-8 items-center justify-center rounded-lg border border-black/10 px-3 text-sm transition hover:bg-accent-soft/60 disabled:opacity-50 disabled:hover:bg-transparent";
const iconButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 text-sm transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

export function SectionHeader({ id, title, counter, children }: { id: string; title: string; counter?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {counter}
      </div>
      {children && <p className="text-sm opacity-60 max-w-3xl">{children}</p>}
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-black/15 px-4 py-4 text-center text-sm opacity-70">{children}</p>;
}

/** Две кнопки порядка. Каждое нажатие — отдельное сохранение, пока оно идёт, кнопки выключены */
export function MoveButtons({
  title,
  index,
  count,
  busy,
  onMove,
  upId,
  downId,
}: {
  title: string;
  index: number;
  count: number;
  busy: boolean;
  onMove: (delta: -1 | 1) => void;
  /** Необязательные id кнопок — чтобы вернуть на них фокус после перестановки */
  upId?: string;
  downId?: string;
}) {
  return (
    <span className="inline-flex shrink-0 gap-1">
      <button id={upId} type="button" onClick={() => onMove(-1)} disabled={busy || index === 0} aria-label={`Выше: «${title}»`} className={iconButton}>
        ↑
      </button>
      <button id={downId} type="button" onClick={() => onMove(1)} disabled={busy || index === count - 1} aria-label={`Ниже: «${title}»`} className={iconButton}>
        ↓
      </button>
    </span>
  );
}

export function EditLink({ id, title, label = "Править" }: { id: string; title: string; label?: string }) {
  return (
    <Link href={`/admin/services/${id}`} className={smallButton}>
      {label}
      <span className="sr-only"> «{title}»</span>
    </Link>
  );
}

/** Порядковый номер ряда — одинаковая ширина, чтобы заголовки стояли ровно */
export function RowIndex({ n }: { n: number | null }) {
  return <span className="w-5 shrink-0 text-sm tabular-nums opacity-50">{n ?? ""}</span>;
}

// ── Сообщения ────────────────────────────────────────────────────────────────────────────────

export interface Notice {
  kind: "ok" | "error";
  text: string;
}

export function NoticeLine({ notice }: { notice: Notice | null }) {
  return (
    <div aria-live="polite" className="min-h-0">
      {notice && (
        <p role={notice.kind === "error" ? "alert" : undefined} className={notice.kind === "error" ? "text-sm text-red-700" : "text-sm opacity-70"}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

export const NETWORK_ERROR = "Нет связи с сервером. Ничего не изменилось — попробуйте ещё раз.";

// ── Действия, которые сохраняются сразу ───────────────────────────────────────────────────────

export interface ActionResponse {
  status: number;
  data: Record<string, unknown>;
}

/**
 * Одно действие за раз. Пока запрос идёт И пока страница после него обновляется (router.refresh в
 * переходе), `busy` истинно, а повторный вызов отбрасывается — иначе быстрые ↑/↓ и переключатели
 * отправили бы порядок, собранный из устаревшего списка. Блокировка стоит и в ref: два клика в один
 * кадр до перерисовки тоже не пройдут. «Сохранено» ставится только после успешного ответа; ответ
 * сервера, а не догадка браузера, определяет, что будет на экране (список приходит после refresh).
 * `stale` (409) — состав изменили в другой вкладке: список обновляется сам, открытые черновики
 * текста остаются (useServerDraft).
 */
export function useDiscreteAction() {
  const router = useRouter();
  const lock = useRef(false);
  const [running, setRunning] = useState(false);
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice | null>(null);

  const run = useCallback(
    async (action: {
      send: () => Promise<ActionResponse | null>;
      ok: string | ((data: Record<string, unknown>) => string);
      error: (data: Record<string, unknown>) => string;
      /** Что делать после успеха, кроме обновления страницы (закрыть выбор и т. п.) */
      after?: () => void;
    }): Promise<boolean> => {
      if (lock.current) return false;
      lock.current = true;
      setRunning(true);
      setNotice(null);
      try {
        const res = await action.send();
        // null — сессия кончилась, отправили на вход
        if (!res) return false;
        if (res.status >= 200 && res.status < 300) {
          setNotice({ kind: "ok", text: typeof action.ok === "function" ? action.ok(res.data) : action.ok });
          action.after?.();
          startTransition(() => router.refresh());
          return true;
        }
        setNotice({ kind: "error", text: action.error(res.data) });
        if (res.status === 409 || res.data.error === "stale") startTransition(() => router.refresh());
        return false;
      } catch {
        setNotice({ kind: "error", text: NETWORK_ERROR });
        return false;
      } finally {
        lock.current = false;
        setRunning(false);
      }
    },
    [router]
  );

  return { busy: running || pending, notice, setNotice, run };
}

// ── Черновики текста ─────────────────────────────────────────────────────────────────────────

/**
 * Локальный черновик поля или набора полей. Сервер прислал другое значение (после обновления
 * страницы, правки в другой вкладке): если пользователь ничего не менял — показываем новое; если
 * печатал — черновик остаётся как есть, а `changedRemotely` подсказывает, что на сервере уже другое.
 * Сравнение по значению, не по ссылке: обновление страницы от соседнего действия создаёт новые
 * объекты с тем же содержимым и черновик не трогает.
 */
export function useServerDraft<T>(server: T) {
  const key = JSON.stringify(server);
  const [draft, setDraft] = useState<T>(server);
  const [base, setBase] = useState(key);
  const [changedRemotely, setChangedRemotely] = useState(false);

  if (base !== key) {
    const draftKey = JSON.stringify(draft);
    setBase(key);
    if (draftKey === key) {
      setChangedRemotely(false);
    } else if (draftKey === base) {
      setDraft(server);
      setChangedRemotely(false);
    } else {
      setChangedRemotely(true);
    }
  }

  const dirty = JSON.stringify(draft) !== key;
  const reset = () => {
    setDraft(server);
    setChangedRemotely(false);
  };
  return { draft, setDraft, dirty, changedRemotely, reset };
}

// ── Несохранённый текст ──────────────────────────────────────────────────────────────────────

export const UNSAVED_TEXT = "Есть несохранённые изменения текста. Если уйти, они пропадут. Уйти без сохранения?";

const dirtyIds = new Set<string>();
let listenersOn = false;

function onBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

/** Переход по внутренней ссылке при несохранённом тексте: один вопрос на все открытые черновики */
function onLinkClick(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return;
  if (url.pathname === window.location.pathname && url.search === window.location.search) return;
  if (!window.confirm(UNSAVED_TEXT)) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function syncListeners() {
  const wanted = dirtyIds.size > 0;
  if (wanted === listenersOn) return;
  listenersOn = wanted;
  if (wanted) {
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onLinkClick, true);
  } else {
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("click", onLinkClick, true);
  }
}

/**
 * Пока есть несохранённый текст — предупреждение при закрытии вкладки, обновлении и переходе по
 * ссылкам приложения (меню, «Править»). Системная кнопка «Назад» браузера App Router перехватить
 * не даёт — это известное ограничение.
 */
export function useUnsavedGuard(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    if (dirty) dirtyIds.add(id);
    else dirtyIds.delete(id);
    syncListeners();
    return () => {
      dirtyIds.delete(id);
      syncListeners();
    };
  }, [dirty, id]);
}

// ── Выбор существующей услуги ────────────────────────────────────────────────────────────────

export interface PickerItem {
  id: string;
  title: string;
  /** Как услуга выглядит сейчас — одной строкой */
  sub: string;
  /** Нельзя добавить: причина и переход в редактор */
  blockedReason?: string;
  /** Добавление меняет представление или перемещает услугу — объяснение, которое нужно подтвердить */
  confirm?: string;
  /** Подпись кнопки этой строки вместо общей («Добавить» / «Перенести сюда») */
  actionLabel?: string;
}

/**
 * Список существующих услуг с поиском: «Добавить» работает с готовой услугой и не создаёт новую.
 * Если добавление что-то меняет у услуги (представление, категорию), объяснение показывается в
 * строке и применяется только после «Подтвердить». Esc закрывает панель и возвращает фокус.
 */
export function ServicePicker({
  label,
  items,
  actionLabel = "Добавить",
  emptyText,
  busy,
  onAdd,
  onClose,
}: {
  label: string;
  items: PickerItem[];
  actionLabel?: string;
  emptyText: string;
  busy: boolean;
  /** true — добавлено, панель закрывается; false — остаётся с сообщением секции */
  onAdd: (id: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const headingId = useId();

  useEffect(() => {
    search.current?.focus();
  }, []);

  const needle = query.trim().toLocaleLowerCase("ru-RU");
  const shown = needle ? items.filter((item) => item.title.toLocaleLowerCase("ru-RU").includes(needle)) : items;

  async function add(id: string) {
    const done = await onAdd(id);
    setConfirming(null);
    if (done) onClose();
  }

  return (
    <div
      role="group"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className="rounded-xl border border-black/10 bg-background p-3 flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={headingId} className="text-sm font-medium">
          {label}
        </p>
        <button type="button" onClick={onClose} className={smallButton}>
          Закрыть
        </button>
      </div>
      {items.length === 0 ? (
        <p className="text-sm opacity-70">{emptyText}</p>
      ) : (
        <>
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Поиск по названию"
            aria-label="Поиск по названию"
            className={fieldClass}
          />
          {shown.length === 0 ? (
            <p className="text-sm opacity-70">Ничего не найдено.</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto divide-y divide-black/5">
              {shown.map((item) => (
                <li key={item.id} className="flex flex-col gap-1.5 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0">
                      <p className="text-sm font-medium break-words">{item.title}</p>
                      <p className="text-xs opacity-60">{item.sub}</p>
                    </div>
                    {item.blockedReason ? null : confirming === item.id ? null : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => (item.confirm ? setConfirming(item.id) : void add(item.id))}
                        className={smallButton}
                      >
                        {item.actionLabel ?? actionLabel}
                        <span className="sr-only"> «{item.title}»</span>
                      </button>
                    )}
                  </div>
                  {item.blockedReason && (
                    <p className="text-xs text-amber-900">
                      {item.blockedReason}{" "}
                      <Link href={`/admin/services/${item.id}`} className="underline underline-offset-2 hover:no-underline">
                        Открыть услугу
                      </Link>
                    </p>
                  )}
                  {confirming === item.id && item.confirm && (
                    <div role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm flex flex-col gap-2">
                      <p>{item.confirm}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={busy} onClick={() => void add(item.id)} className={primaryButton}>
                          Подтвердить
                        </button>
                        <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={secondaryButton}>
                          Назад
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Кнопка, открывающая панель, и возврат фокуса на неё при закрытии. Кнопке задают `id={triggerId}`:
 * фокус ищется по адресу, а не через ref, чтобы объект панели можно было свободно передавать в разметку
 */
export function usePanel(): { open: boolean; show: () => void; hide: () => void; triggerId: string } {
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => {
    setOpen(false);
    // Фокус возвращается после того, как панель исчезла из разметки
    requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
  }, [triggerId]);
  return { open, show, hide, triggerId };
}
