"use client";

import Image from "next/image";
import { fieldClass } from "@/components/admin/rooms/roomAdmin";
import { LEISURE_LIMITS, creditIsEmpty, creditProblems } from "@/lib/leisureFields";
import type { PhotoForm } from "@/lib/serviceMedia";
import type { LeisureCredit } from "@/types/leisure";

export const EMPTY_CREDIT: LeisureCredit = { author: "", license: "", licenseUrl: "", sourceUrl: "", changes: "" };

/**
 * Авторство фото — свойство файла, а не пути: лицензированный снимок (в том числе загруженный владельцем) требует подписи везде,
 * где показан. Здесь по файлу вносят автора, лицензию, ссылки на лицензию и источник и сведения об изменениях; заполненное
 * показывается гостям у фото в окне и в «Источниках фотографий». Пусто — подписи нет. Частично заполненное сохранить нельзя:
 * автор и лицензия идут вместе, ссылки — только https. Один файл, использованный в другом объекте, делит это авторство.
 */
export function LeisureCreditsEditor({
  photos,
  credits,
  disabled,
  onChange,
}: {
  photos: PhotoForm[];
  credits: Record<number, LeisureCredit>;
  disabled: boolean;
  onChange: (mediaId: number, credit: LeisureCredit) => void;
}) {
  if (photos.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">Авторство фото</h3>
      <p className="max-w-3xl text-xs opacity-60">
        Заполните, если лицензия фото требует указать автора (CC BY, CC BY-SA и др.). Пустые поля — фото без подписи. Подпись показывается гостям под фото в окне объекта и в разделе «Источники фотографий» страницы.
      </p>
      <ul className="flex flex-col gap-2">
        {photos.map((photo, index) => {
          const credit = credits[photo.mediaId] ?? EMPTY_CREDIT;
          const problems = creditProblems(credit);
          const filled = !creditIsEmpty(credit);
          const set = (change: Partial<LeisureCredit>) => onChange(photo.mediaId, { ...credit, ...change });
          return (
            <li key={photo.mediaId}>
              <details className="rounded-xl border border-black/10 p-3" open={problems.length > 0}>
                <summary className="flex cursor-pointer items-center gap-3 text-sm">
                  <Image src={photo.path} alt="" width={48} height={36} className="h-9 w-12 rounded object-cover" />
                  <span className="font-medium">Фото {index + 1}</span>
                  <span className="text-xs opacity-60">{filled ? `${credit.author || "автор не указан"}, ${credit.license || "лицензия не указана"}` : "авторство не указано"}</span>
                </summary>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Автор
                    <input value={credit.author} maxLength={LEISURE_LIMITS.author} disabled={disabled} onChange={(event) => set({ author: event.target.value })} className={fieldClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Лицензия (например, CC BY-SA 4.0)
                    <input value={credit.license} maxLength={LEISURE_LIMITS.license} disabled={disabled} onChange={(event) => set({ license: event.target.value })} className={fieldClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Ссылка на текст лицензии (https)
                    <input value={credit.licenseUrl} maxLength={LEISURE_LIMITS.url} disabled={disabled} onChange={(event) => set({ licenseUrl: event.target.value })} className={fieldClass} inputMode="url" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Страница источника (https)
                    <input value={credit.sourceUrl} maxLength={LEISURE_LIMITS.url} disabled={disabled} onChange={(event) => set({ sourceUrl: event.target.value })} className={fieldClass} inputMode="url" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium md:col-span-2">
                    Что изменено (необязательно)
                    <input value={credit.changes} maxLength={LEISURE_LIMITS.changes} disabled={disabled} onChange={(event) => set({ changes: event.target.value })} className={fieldClass} placeholder="Например: уменьшено, пережато" />
                  </label>
                </div>
                {problems.length > 0 && (
                  <ul role="alert" className="mt-2 list-disc pl-5 text-xs text-red-700">
                    {problems.map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                  </ul>
                )}
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
