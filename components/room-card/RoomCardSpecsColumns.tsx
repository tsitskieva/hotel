"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { roomCardSpecIcons } from "@/components/room-card/RoomCardIcons";
import type { ResolvedRoom } from "@/types";

type Spec = ResolvedRoom["cardSpecs"][number];

/**
 * Сколько колонок пробуем, от большего к меньшему. Четыре характеристики — 4, 2 или 1 (три плюс
 * одна в строке выглядели бы случайно, как и раньше: 4 или 2×2); остальные — не больше их числа.
 */
function candidateColumns(count: number): number[] {
  if (count >= 4) return [4, 2, 1];
  const result: number[] = [];
  for (let n = count; n >= 1; n--) result.push(n);
  return result;
}

/**
 * Характеристики первого уровня каталога /rooms: компактные колонки по содержимому с фиксированным
 * промежутком. Ширину колонки задаёт самый широкий факт в ней среди всех строк (иконка, значение,
 * подпись), следующая колонка начинается после неё плюс промежуток — как у `max-content`-дорожек
 * сетки. Порядок чтения — слева направо, затем следующая строка.
 *
 * Сколько колонок помещается, зависит от содержимого, а CSS этого не знает, поэтому число колонок
 * подбирается измерением: берём наибольшее, при котором сетка не шире своего контейнера. Ничего не
 * помещается — одна колонка, где длинные значения переносятся по словам. До измерения (сервер,
 * первый кадр) стоит одна колонка: она никогда не вылезает за карточку.
 *
 * `variant="home"` — тот же расчёт колонок и тот же промежуток для карточки главной
 * (components/landing/RoomCollectionCard.tsx): оформление факта там прежнее — значок 16 px,
 * только значение (подпись типа — для скринридера), `text-foreground/75`, `gap-y-1.5`.
 */
export function RoomCardSpecsColumns({ specs, variant = "catalog" }: { specs: readonly Spec[]; variant?: "catalog" | "home" }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [columns, setColumns] = useState(1);
  const count = specs.length;
  const signature = specs.map((spec) => `${spec.key}:${spec.value}`).join("|");

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const parent = list.parentElement;
    if (!parent) return;

    const measure = () => {
      const previous = list.style.gridTemplateColumns;
      let picked = 1;
      for (const n of candidateColumns(count)) {
        if (n === 1) break;
        list.style.gridTemplateColumns = `repeat(${n}, max-content)`;
        // +1: scrollWidth округляется до целых пикселей
        if (list.scrollWidth <= list.clientWidth + 1) {
          picked = n;
          break;
        }
      }
      list.style.gridTemplateColumns = previous;
      setColumns(picked);
    };

    measure();
    // Меняется ширина колонки с текстом (окно, раскладка карточки) или подгрузились шрифты
    let lastWidth = parent.clientWidth;
    const observer = new ResizeObserver(() => {
      if (parent.clientWidth === lastWidth) return;
      lastWidth = parent.clientWidth;
      measure();
    });
    observer.observe(parent);
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [count, signature]);

  return (
    <ul
      ref={listRef}
      // Промежуток между колонками фиксирован (2.5rem = 40 px) и не растёт с шириной карточки;
      // колонка с одним столбцом тянется на всю ширину, чтобы длинное значение переносилось
      className={`grid justify-start gap-x-10 ${variant === "home" ? "mt-2 gap-y-1.5 text-sm text-foreground/75" : "gap-y-3"}`}
      style={{ gridTemplateColumns: columns === 1 ? "minmax(0, 1fr)" : `repeat(${columns}, max-content)` }}
    >
      {specs.map((spec) => {
        const Icon = roomCardSpecIcons[spec.key];
        if (variant === "home") {
          return (
            <li key={spec.key} className="flex min-w-0 items-start gap-1.5">
              <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <span className="min-w-0 break-words leading-snug">
                <span className="sr-only">{spec.label}: </span>
                {spec.value}
              </span>
            </li>
          );
        }
        return (
          <li key={spec.key} className="flex min-w-0 items-start gap-2">
            <Icon aria-hidden className="mt-0.5 h-[18px] w-[18px] shrink-0 text-accent" />
            <span className="min-w-0">
              {/* Перенос по словам, без слогов («рас-кладной»); break-words — только для слова шире колонки */}
              <span className="block break-words text-sm font-medium leading-snug">{spec.value}</span>
              <span className="block text-xs text-foreground/60">{spec.label}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
