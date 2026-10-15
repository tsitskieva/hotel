"use client";

import { useId, useState } from "react";
import { GuestIcon } from "@/components/guests/GuestIcons";
import type { ResolvedQuestion } from "@/lib/guestsPage";

/**
 * Accordion страницы «Гостям» (бронирование и оплата, заселение и проживание, частые вопросы). Один уровень,
 * пункты раскрываются независимо — можно открыть несколько сразу.
 *
 * Шрифт названий пунктов — основной текстовый шрифт сайта (`font-sans`), тот же, что у ответа: глобальное правило
 * `h1–h4 { font-family: heading }` в app/globals.css не слойное и перебивает класс на самом `h3`, а кнопка наследует
 * шрифт от него, поэтому `font-sans` стоит на кнопке и на названии (дочерних элементах), а не на `h3`. Вес — semibold:
 * вопрос отличается от ответа без чрезмерной жирности.
 *
 * Доступность: заголовок — одна большая кнопка внутри h3 с aria-expanded и aria-controls, панель — region,
 * названная этой же кнопкой; Tab, Enter и пробел — стандартные для button; фокус виден. Закрытая панель
 * скрыта из дерева доступности (visibility), а не только по высоте. Анимация высоты — только при
 * `prefers-reduced-motion: no-preference`. Длинные ответы не обрезаются: высота панели по содержимому,
 * слова переносятся (`break-words`).
 *
 * Открытый пункт слегка выделен (фон страницы вместо белого и более заметная рамка) — без яркого акцента; состояние
 * не зависит от цвета: его же говорят aria-expanded и повёрнутая стрелка.
 *
 * Под ответом может стоять блок контактов (телефон и мессенджеры из глобальных контактов отеля) и ссылка — они
 * приходят готовыми из lib/guestsPage.ts, компонент ничего не решает сам.
 *
 * Две колонки с lg: первая половина пунктов слева, вторая справа (1–4 | 5–8) — порядок чтения совпадает с
 * порядком в разметке, а раскрытие пункта не растягивает строку соседней колонки. Ниже lg — одна колонка в
 * том же порядке.
 */
export function GuestsAccordion({ items }: { items: ResolvedQuestion[] }) {
  const baseId = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const half = Math.ceil(items.length / 2);
  const columns = items.length > 1 ? [items.slice(0, half), items.slice(half)] : [items];

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start lg:gap-x-6">
      {columns.map((column, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-3">
          {column.map((item) => {
            const isOpen = open.has(item.id);
            const triggerId = `${baseId}-${item.id}-trigger`;
            const panelId = `${baseId}-${item.id}-panel`;
            return (
              <div
                key={item.id}
                className={`min-w-0 rounded-xl border transition-colors motion-reduce:transition-none ${
                  isOpen ? "border-foreground/25 bg-background" : "border-foreground/10 bg-card"
                }`}
              >
                <h3 className="text-base">
                  <button
                    type="button"
                    id={triggerId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggle(item.id)}
                    className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-left font-sans transition-colors hover:bg-accent-soft/40
                      focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                  >
                    <GuestIcon name={item.icon} className="h-5 w-5 text-accent" />
                    <span className="min-w-0 flex-1 break-words font-sans text-[0.95rem] font-semibold leading-snug">
                      {item.title}
                    </span>
                    <GuestIcon
                      name="chevron"
                      className={`h-5 w-5 text-foreground/60 transition-transform duration-300 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  className={`grid motion-reduce:[transition:none] ${
                    isOpen
                      ? "visible grid-rows-[1fr] [transition:grid-template-rows_0.3s,visibility_0s]"
                      : "invisible grid-rows-[0fr] [transition:grid-template-rows_0.3s,visibility_0s_0.3s]"
                  }`}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex flex-col gap-3 px-4 pb-4 pl-[3.25rem] text-[0.95rem] leading-relaxed text-foreground/75">
                      {item.paragraphs.map((paragraph, i) => (
                        <p key={i} className="break-words">
                          {paragraph}
                        </p>
                      ))}
                      {item.contacts && (
                        <ul className="flex flex-col gap-1.5">
                          <li>
                            <a href={item.contacts.phone.href} className="font-medium text-accent-deep underline underline-offset-4 break-words">
                              {item.contacts.phone.label}
                            </a>
                          </li>
                          {item.contacts.channels.map((channel) => (
                            <li key={channel.label}>
                              <a
                                href={channel.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-accent-deep underline underline-offset-4"
                              >
                                {channel.label}
                                <span className="sr-only"> (откроется в новой вкладке)</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                      {item.link && (
                        <p>
                          <a href={item.link.href} className="font-medium text-accent-deep underline underline-offset-4">
                            {item.link.label}
                          </a>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
