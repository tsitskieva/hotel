"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { primaryButton, secondaryButton, sendJson } from "@/components/admin/rooms/roomAdmin";

/**
 * Подтверждение удаления объекта с объяснением влияния: на главной он будет убран из выбора (остальные сохранят порядок), страница
 * «Чем заняться» перестанет его показывать, фото останутся в хранилище и уйдут обычной очисткой неиспользуемых. Удалить нельзя,
 * если объект правили в другой вкладке (версия не совпала) — ничего не удаляется. Чтобы лишь убрать с сайта, объект скрывают.
 */
export function LeisureDeleteDialog({
  place,
  onClose,
  afterDelete,
}: {
  place: { id: string; title: string; revision: number; onHome: boolean; published: boolean };
  onClose: () => void;
  /** Куда вести после удаления (из редактора — в каталог); не задано — обновить страницу списка */
  afterDelete?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson(`/api/admin/leisure/places/${place.id}`, "DELETE", { expectedRevision: place.revision });
      if (!res) return;
      if (res.status === 200) {
        if (afterDelete) router.push(afterDelete);
        else {
          onClose();
          router.refresh();
        }
        return;
      }
      setError(res.data.error === "stale" ? "Объект изменили в другой вкладке. Ничего не удалено — обновите страницу." : res.data.error === "not_found" ? "Объекта уже нет — обновите страницу." : "Не удалось удалить. Ничего не изменилось.");
    } catch {
      setError("Нет связи с сервером. Ничего не изменилось — попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => event.target === ref.current && ref.current?.close()}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="flex flex-col gap-3 p-5">
        <h2 id={titleId} className="text-lg font-semibold">
          Удалить «{place.title}»?
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
          <li>Объект исчезнет из каталога и со страницы «Чем заняться»; восстановить его будет нельзя.</li>
          <li>
            {place.onHome
              ? "Объект выбран на главной: он будет убран оттуда, остальные выбранные сохранят порядок."
              : "На главной объект не выбран — блок «Идеи для вашего отдыха» не изменится."}
          </li>
          <li>Фотографии останутся в хранилище и будут убраны обычной очисткой неиспользуемых.</li>
          {place.published && <li>Чтобы только убрать объект с сайта, не удаляя, снимите публикацию в редакторе.</li>}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} className={secondaryButton}>
            Отмена
          </button>
          <button type="button" disabled={busy} onClick={() => void confirm()} className={`${primaryButton} bg-red-700 hover:bg-red-800`}>
            {busy ? "Удаляем…" : "Удалить"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
