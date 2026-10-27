"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { fieldClass, secondaryButton } from "@/components/admin/rooms/roomAdmin";
import { DragHandle, RowMenu, useDragReorder, type MenuItem } from "@/components/admin/services/reorder";
import { reorderByIds } from "@/lib/reorderList";
import type { PhotoForm } from "@/lib/serviceMedia";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { preflightProblem, UPLOAD_ACCEPT, uploadImage } from "@/lib/media/uploadClient";

/**
 * Список фото одной сущности в админке (задача C7, M4): загрузка (готовая ручка M2), замена, «убрать», порядок,
 * подпись. Ничего не сохраняет: любые правки остаются в форме родителя до его «Сохранить». «Убрать» снимает фото
 * с этой сущности и не удаляет файл — он может быть нужен другим, а ненужные файлы убирает уборка.
 *
 * Один компактный вид для всех списков — плитки (media-grid). У упорядочиваемого списка (`ordered`, по умолчанию) на
 * плитке есть явная ручка перетаскивания (общий механизм `useDragReorder` в режиме сетки, порядок меняет только черновик
 * родителя), номер места и меню «⋯»: «Изменить описание», «Заменить», «Переместить выше / ниже» (перемещение на одно
 * место для клавиатуры и пальца), «Убрать». Метка «Главное» — только у первого фото списка, у которого первое действительно
 * обложка (`cover`, по умолчанию как `ordered`). У места на одно фото (`ordered={false}`: первый экран, «Об услуге»,
 * промо, пункт) нет ни ручки, ни номера, ни метки — только меню без перемещения.
 *
 * Загрузки идут по одному (сервер принимает ограниченно), у каждой видно состояние; ошибка остаётся на экране, пока её
 * не закроют, и в список фото не попадает. Родитель узнаёт, что идёт загрузка (`onBusyChange`), и не даёт сохранить форму,
 * пока она не закончилась. Меню открывается нажатием и с клавиатуры — наведение не нужно.
 *
 * Тексты про владельца списка (`texts`) по умолчанию — для услуги; номера передают свои.
 * `confirmRemove` включает двухшаговое «Убрать»: «Убрать? Да / Нет» на плитке. Выключено
 * по умолчанию — у услуг «Убрать» остаётся одним нажатием (правка всё равно уходит только по
 * «Сохранить»).
 */

/** Что в подписях относится к владельцу списка (услуга, категория номера) */
export interface MediaListTexts {
  /** «…не больше N фото на услугу» */
  limit: (max: number) => string;
  /** Пояснение под полем подписи после «Пусто — на сайте будет …» */
  altScope: string;
  /** aria-label кнопки «Убрать» */
  removeLabel: (position: number) => string;
  /** Что даёт первое фото — в строке под кнопкой «Добавить» */
  primaryNote: string;
}

const SERVICE_TEXTS: MediaListTexts = {
  limit: (max) => `можно не больше ${max} фото на услугу.`,
  altScope: "Описание относится только к этой услуге.",
  removeLabel: (position) => `Убрать фото ${position} из услуги`,
  primaryNote: "Первое фото — главное: оно показывается на карточке и в окне подробностей.",
};

interface Job {
  key: number;
  name: string;
  file: File;
  status: "queued" | "uploading";
  /** Заменяемое фото; не задано — добавление */
  replaceId?: number;
  controller: AbortController;
}

interface Notice {
  key: number;
  kind: "error" | "info";
  text: string;
}

interface Props {
  id: string;
  label: string;
  hint?: string;
  items: PhotoForm[];
  /** Родитель применяет функцию к своему актуальному списку (загрузки приходят асинхронно) */
  onChange: (update: (items: PhotoForm[]) => PhotoForm[]) => void;
  /** Что подставится на сайте, если подпись пустая */
  fallbackAlt: string;
  max: number;
  altMax: number;
  problem?: string;
  onBusyChange?: (busy: boolean) => void;
  texts?: MediaListTexts;
  /** «Убрать» просит подтверждение прямо в строке фото */
  confirmRemove?: boolean;
  /**
   * Список упорядочен и первое фото — главное (по умолчанию). Выключено — для места на одно фото
   * (C8: первый экран, «Об услуге», промо, пункт): без метки «Главное» и кнопок «Выше/Ниже»
   */
  ordered?: boolean;
  /** Первое фото списка — обложка: плитка помечена «Главное». По умолчанию — как `ordered` */
  cover?: boolean;
}

let counter = 0;

const tileButton =
  "inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-black/10 px-2 text-xs transition hover:bg-accent-soft/60 disabled:opacity-40 disabled:hover:bg-transparent";

export function MediaListField({
  id,
  label,
  hint,
  items,
  onChange,
  fallbackAlt,
  max,
  altMax,
  problem,
  onBusyChange,
  texts = SERVICE_TEXTS,
  confirmRemove = false,
  ordered = true,
  cover = ordered,
}: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  // Фото, у которого сейчас спрашивают «Убрать?» (только при confirmRemove)
  const [confirming, setConfirming] = useState<number | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  // Плитка, у которой раскрыто поле описания
  const [altOpen, setAltOpen] = useState<number | null>(null);
  const [announce, setAnnounce] = useState("");
  const addInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<number | null>(null);

  // Актуальные значения для асинхронных обработчиков: очередь живёт в ref, jobs — её отражение для показа
  const itemsRef = useRef(items);
  const queue = useRef<Job[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  });

  const notify = (kind: Notice["kind"], text: string) => setNotices((current) => [...current, { key: ++counter, kind, text }]);
  const setQueue = (next: Job[]) => {
    queue.current = next;
    setJobs(next);
  };

  useEffect(() => onBusyChange?.(jobs.length > 0), [jobs.length, onBusyChange]);

  // Список ушёл с экрана (убрали пункт, закрыли окно): родитель не должен остаться с «идёт загрузка»
  const busyRef = useRef(onBusyChange);
  useEffect(() => {
    busyRef.current = onBusyChange;
  });
  useEffect(() => () => busyRef.current?.(false), []);

  // Уход со страницы отменяет незаконченные загрузки: сервер снимет их и уберёт временные файлы
  useEffect(
    () => () => {
      for (const job of queue.current) job.controller.abort();
    },
    []
  );

  /** Результат загрузки — в список фото (или понятное сообщение, почему не добавлено) */
  function applyUploaded(job: Job, media: { id: number; path: string }) {
    const list = itemsRef.current;
    if (job.replaceId === media.id) {
      notify("info", `«${job.name}»: это то же самое фото — ничего не изменилось.`);
      return;
    }
    if (list.some((photo) => photo.mediaId === media.id)) {
      notify("info", `«${job.name}»: такое фото уже есть в списке — второй раз не добавлено.`);
      return;
    }
    const replaceable = job.replaceId !== undefined && list.some((photo) => photo.mediaId === job.replaceId);
    if (!replaceable && list.length >= max) {
      notify("error", `«${job.name}»: в списке уже ${max} фото — больше нельзя.`);
      return;
    }
    onChange((current) => {
      if (replaceable) return current.map((photo) => (photo.mediaId === job.replaceId ? { mediaId: media.id, path: media.path, alt: photo.alt } : photo));
      return current.some((photo) => photo.mediaId === media.id) ? current : [...current, { mediaId: media.id, path: media.path, alt: "" }];
    });
  }

  async function run(job: Job) {
    const result = await uploadImage(job.file, job.controller.signal);
    setQueue(queue.current.filter((other) => other.key !== job.key));
    if (result.ok) applyUploaded(job, result.media);
    else if (!result.aborted) notify("error", result.message);
    pump();
  }

  /** Очередь: одна загрузка за раз */
  function pump() {
    if (queue.current.some((job) => job.status === "uploading")) return;
    const next = queue.current.find((job) => job.status === "queued");
    if (!next) return;
    setQueue(queue.current.map((job) => (job.key === next.key ? { ...job, status: "uploading" } : job)));
    void run(next);
  }

  function enqueue(files: FileList | null, replaceId?: number) {
    if (!files || files.length === 0) return;
    const picked = [...files];
    const queuedAdds = queue.current.filter((job) => job.replaceId === undefined).length;
    let room = replaceId === undefined ? max - items.length - queuedAdds : picked.length;
    const accepted: Job[] = [];
    for (const file of picked) {
      const problemText = preflightProblem(file);
      if (problemText) {
        notify("error", problemText);
        continue;
      }
      if (replaceId === undefined) {
        if (room <= 0) {
          notify("error", `«${file.name}»: ${texts.limit(max)}`);
          continue;
        }
        room--;
      }
      accepted.push({ key: ++counter, name: file.name, file, status: "queued", replaceId, controller: new AbortController() });
    }
    if (accepted.length === 0) return;
    setQueue([...queue.current, ...accepted]);
    pump();
  }

  function cancel(key: number) {
    const job = queue.current.find((other) => other.key === key);
    if (!job) return;
    job.controller.abort();
    // Идущая загрузка уберётся сама, когда запрос завершится отменой; ожидающая — сразу
    if (job.status === "queued") setQueue(queue.current.filter((other) => other.key !== key));
  }

  const move = (index: number, delta: -1 | 1) =>
    onChange((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const copy = [...current];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });

  const remove = (mediaId: number) => {
    setConfirming(null);
    onChange((current) => current.filter((photo) => photo.mediaId !== mediaId));
    // Убранная строка уносит фокус с собой — возвращаем его на «Добавить фото», а не в начало страницы
    if (confirmRemove) setTimeout(() => addButton.current?.focus(), 0);
  };
  // Перетаскивание плитки: порядок меняется в черновике родителя, запроса нет
  const drag = useDragReorder({
    listId: id,
    ids: items.map((photo) => String(photo.mediaId)),
    disabled: false,
    grid: true,
    onReorder: (next) => {
      onChange((current) => reorderByIds(current, next, (photo) => String(photo.mediaId)));
      setAnnounce("Порядок фото изменён");
    },
  });

  /** Меню «Переместить»: на одно место, фокус возвращается на кнопку меню (плитка переехала) */
  const moveVia = (index: number, delta: -1 | 1, buttonId: string) => {
    move(index, delta);
    setAnnounce(`Фото ${index + 1} — теперь ${index + delta + 1}-е из ${items.length}`);
    requestAnimationFrame(() => document.getElementById(buttonId)?.focus());
  };
  const openAlt = (mediaId: number) => {
    setAltOpen((current) => (current === mediaId ? null : mediaId));
    requestAnimationFrame(() => document.getElementById(`${id}-alt-${mediaId}`)?.focus());
  };
  const setAlt = (mediaId: number, alt: string) => onChange((current) => current.map((photo) => (photo.mediaId === mediaId ? { ...photo, alt } : photo)));

  const uploading = jobs.filter((job) => job.status === "uploading");
  const waiting = jobs.filter((job) => job.status === "queued");
  const full = items.length + jobs.filter((job) => job.replaceId === undefined).length >= max;

  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-2 outline-none scroll-mt-6" aria-describedby={`${hint ? `${id}-hint ` : ""}${id}-problem`}>
      <p id={`${id}-label`} className="text-sm font-medium">
        {label}
      </p>
      {hint && (
        <p id={`${id}-hint`} className="text-xs opacity-60 max-w-3xl">
          {hint}
        </p>
      )}

      {/* Ошибка списка фото — красная обводка пустого места (без текста и без смены высоты); пояснение — для скринридера */}
      {items.length === 0 && <p className={`text-xs opacity-60 ${problem ? "rounded outline outline-2 outline-offset-2 outline-[var(--field-invalid)]" : ""}`}>Фото нет.</p>}
      <FieldProblem id={`${id}-problem`} text={problem} />

      {items.length > 0 && (
        <ul aria-labelledby={`${id}-label`} className={`grid gap-3 ${max > 1 ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" : "grid-cols-1 max-w-[14rem]"}`}>
          {items.map((photo, index) => {
            const key = String(photo.mediaId);
            const menuId = `${id}-menu-${photo.mediaId}`;
            const position = index + 1;
            const asking = confirmRemove && confirming === photo.mediaId;
            const menu: MenuItem[] = [
              { label: altOpen === photo.mediaId ? "Скрыть описание" : "Изменить описание", onSelect: () => openAlt(photo.mediaId) },
              {
                label: "Заменить",
                onSelect: () => {
                  replaceTarget.current = photo.mediaId;
                  replaceInput.current?.click();
                },
              },
              ...(ordered && index > 0 ? [{ label: "Переместить выше", onSelect: () => moveVia(index, -1, menuId) }] : []),
              ...(ordered && index < items.length - 1 ? [{ label: "Переместить ниже", onSelect: () => moveVia(index, 1, menuId) }] : []),
              { label: "Убрать", onSelect: () => (confirmRemove ? setConfirming(photo.mediaId) : remove(photo.mediaId)) },
            ];
            return (
              <li
                key={photo.mediaId}
                {...(ordered ? drag.rowProps(key) : {})}
                className={`flex min-w-0 flex-col gap-2 rounded-xl border border-black/10 bg-card p-2 ${ordered ? drag.rowClass(key) : ""}`}
              >
                <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-black/5">
                  <Image src={photo.path} alt="" fill sizes="(min-width: 1024px) 160px, 45vw" unoptimized={photo.path.endsWith(".svg")} className="object-cover" />
                  {cover && index === 0 && (
                    <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">Главное</span>
                  )}
                </div>
                <div role="group" aria-label={`Фото ${position}`} className="flex items-center gap-1.5">
                  {ordered && <DragHandle label={`фото ${position}`} props={drag.handleProps(key)} grid />}
                  {ordered && <span className="w-5 shrink-0 text-xs tabular-nums opacity-60">{position}</span>}
                  {photo.alt.trim() && <span className="truncate text-xs opacity-60" title="Описание задано">Описание ✓</span>}
                  <span className="ml-auto">
                    <RowMenu buttonId={menuId} label={`фото ${position}`} items={menu} icon="⋯" compact />
                  </span>
                </div>
                {asking && (
                  <span role="group" aria-label={`Убрать фото ${position}?`} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-medium">Убрать?</span>
                    <button
                      type="button"
                      ref={(el) => el?.focus()}
                      onClick={() => setConfirming(null)}
                      aria-label={`Нет, оставить фото ${position}`}
                      className={tileButton}
                    >
                      Нет
                    </button>
                    <button type="button" onClick={() => remove(photo.mediaId)} aria-label={`Да, убрать фото ${position}`} className={`${tileButton} text-red-700`}>
                      Да
                    </button>
                  </span>
                )}
                <div id={`${id}-alt-box-${photo.mediaId}`} hidden={altOpen !== photo.mediaId}>
                  <label className="flex flex-col gap-1 text-xs" htmlFor={`${id}-alt-${photo.mediaId}`}>
                    <span className="font-medium">Описание фото для незрячих</span>
                    <input
                      id={`${id}-alt-${photo.mediaId}`}
                      value={photo.alt}
                      maxLength={altMax}
                      placeholder={fallbackAlt}
                      onChange={(e) => setAlt(photo.mediaId, e.target.value)}
                      className={fieldClass}
                    />
                    <span className="opacity-60">Пусто — «{fallbackAlt}». {texts.altScope}</span>
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button ref={addButton} type="button" onClick={() => addInput.current?.click()} disabled={full} className={secondaryButton}>
          Добавить фото
        </button>
        <span className="text-xs opacity-60">
          {items.length} из {max}. JPEG, PNG, WebP. {texts.primaryNote}
        </span>
      </div>
      <input
        ref={addInput}
        type="file"
        accept={UPLOAD_ACCEPT}
        multiple={max > 1}
        hidden
        data-testid="photo-add-input"
        onChange={(e) => {
          enqueue(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={replaceInput}
        type="file"
        accept={UPLOAD_ACCEPT}
        hidden
        data-testid="photo-replace-input"
        onChange={(e) => {
          const target = replaceTarget.current;
          replaceTarget.current = null;
          if (target !== null) enqueue(e.target.files, target);
          e.target.value = "";
        }}
      />

      <div aria-live="polite" className="flex flex-col gap-1">
        {uploading.map((job) => (
          <p key={job.key} className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Загружается «{job.name}»…{waiting.length > 0 ? ` (ещё в очереди: ${waiting.length})` : ""}
            </span>
            <button type="button" onClick={() => cancel(job.key)} className="underline text-xs">
              Отменить
            </button>
          </p>
        ))}
        {uploading.length === 0 &&
          waiting.map((job) => (
            <p key={job.key} className="flex flex-wrap items-center gap-2 text-sm opacity-70">
              <span>В очереди: «{job.name}»</span>
              <button type="button" onClick={() => cancel(job.key)} className="underline text-xs">
                Убрать из очереди
              </button>
            </p>
          ))}
      </div>
      {notices.length > 0 && (
        <div className="flex flex-col gap-1">
          {notices.map((notice) => (
            <p key={notice.key} role={notice.kind === "error" ? "alert" : "status"} className={`flex flex-wrap items-start gap-2 text-sm ${notice.kind === "error" ? "text-red-700" : "opacity-80"}`}>
              <span>{notice.text}</span>
              <button type="button" onClick={() => setNotices((current) => current.filter((n) => n.key !== notice.key))} className="underline text-xs">
                Закрыть
              </button>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
