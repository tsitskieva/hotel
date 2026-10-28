"use client";

import { useState } from "react";
import { categoriesWord } from "@/components/booking/formatting";
import { sendJson } from "@/components/admin/rooms/roomAdmin";
import { NoticeLine, useDiscreteAction } from "@/components/admin/services/ui";
import { resolveCatalogDefaultView, type CatalogViewSetting } from "@/lib/roomsCatalogView";

const OPTIONS: { value: CatalogViewSetting; label: string; hint: string }[] = [
  { value: "auto", label: "Автоматически", hint: "До 3 категорий — список, от 4 — сетка" },
  { value: "list", label: "Список", hint: "Широкие карточки, по одной в ряд" },
  { value: "grid", label: "Сетка", hint: "Две карточки в ряд" },
];

const VIEW_NAME = { list: "список", grid: "сетка" } as const;

/**
 * «Номера» → «Категории»: вид каталога `/rooms` по умолчанию. Это только начальный вид страницы:
 * гость может переключить его для своей вкладки, а на узком экране каталог всегда в одну колонку.
 * Сохраняется сразу (как «В продаже» в списке ниже) отдельной ручкой; категории, публикацию и продажу не меняет.
 * «Автоматически» считает опубликованные категории в продаже — те же, что видит гость до фильтров и дат.
 */
export function CatalogViewSettingBlock({ setting, roomsCount }: { setting: CatalogViewSetting; roomsCount: number }) {
  const [value, setValue] = useState(setting);
  const { busy, notice, run } = useDiscreteAction();

  async function choose(next: CatalogViewSetting) {
    if (next === value || busy) return;
    const previous = value;
    setValue(next);
    const ok = await run({
      send: () => sendJson("/api/admin/rooms/catalog-view", "POST", { view: next }),
      ok: `Вид каталога сохранён: ${OPTIONS.find((option) => option.value === next)?.label}.`,
      error: () => "Не удалось сохранить. Вид каталога остался прежним — попробуйте ещё раз.",
    });
    if (!ok) setValue(previous);
  }

  const now = resolveCatalogDefaultView(value, roomsCount);

  return (
    <fieldset className="flex flex-col gap-2 rounded-xl border border-black/10 bg-card px-3 py-2.5">
      <legend className="sr-only">Вид каталога по умолчанию</legend>
      <div>
        <h2 className="text-base font-semibold">Вид каталога по умолчанию</h2>
        <p className="mt-0.5 text-xs opacity-60">
          Так страница «Номера» открывается у гостя. Гость может переключить вид для своей вкладки; на телефоне всегда одна колонка.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => (
          <label
            key={option.value}
            className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-sm transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
              value === option.value ? "border-accent bg-accent-soft/60" : "border-black/10 hover:bg-accent-soft/40"
            }`}
          >
            <input
              type="radio"
              name="rooms-catalog-view"
              value={option.value}
              checked={value === option.value}
              onChange={() => void choose(option.value)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>
              <span className="block font-medium">{option.label}</span>
              <span className="block text-xs opacity-60">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="text-xs opacity-60">
        Сейчас в каталоге {roomsCount} {categoriesWord(roomsCount)} (опубликованные, в продаже) — на сайте откроется{" "}
        {value === "auto" ? `как «${VIEW_NAME[now]}»` : `«${VIEW_NAME[now]}»`}.
      </p>
      <NoticeLine notice={notice} />
    </fieldset>
  );
}
