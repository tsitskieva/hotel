import { PinIcon } from "@/components/landing/LocationIcons";
import { CalendarIcon, ConciergeBellIcon } from "@/components/about/AboutIcons";
import { SECTION_GAP } from "@/components/about/spacing";
import { bindShortWords } from "@/components/landing/typography";
import { BedIcon } from "@/components/rooms/RoomIcons";
import type { AboutFactIcon, AboutFactView } from "@/lib/aboutPage";

/**
 * Четыре значка — один размер, одна толщина линии, один акцентный цвет. Календарь и звонок нарисованы на сетке 24
 * с линией 1.5, а кровать и метка карты — системные значки на сетке 16 с линией 1.7: при одном размере их линия вышла
 * бы вдвое толще. Поэтому системным значкам линия задана 1 (1 / 16 = 1.5 / 24): на любом размере толщина совпадает.
 */
function FactIcon({ icon, className }: { icon: AboutFactIcon; className: string }) {
  if (icon === "calendar") return <CalendarIcon className={className} />;
  if (icon === "bell") return <ConciergeBellIcon className={className} />;
  if (icon === "bed") return <BedIcon className={className} strokeWidth={1} aria-hidden />;
  return <PinIcon className={className} strokeWidth={1} aria-hidden />;
}

/*
 * Сетка по числу фактов — равные колонки без пустых ячеек, разделители только между ячейками (внешних линий нет).
 * Четыре: на lg+ ровно четыре в одной строке с вертикальными разделителями; ниже lg — 2×2, разделитель между колонками
 * и между строками. Два: всегда два рядом. Три: список на мобильном, три в строке с sm. Один — одна колонка.
 * Полные строки классов — Tailwind находит их в исходнике только целиком.
 */
const LAYOUT: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2 [&>li:nth-child(2)]:border-l",
  3: "grid-cols-1 sm:grid-cols-3 [&>li+li]:border-t sm:[&>li+li]:border-t-0 sm:[&>li+li]:border-l",
  4: "grid-cols-2 lg:grid-cols-4 [&>li:nth-child(even)]:border-l [&>li:nth-child(n+3)]:border-t lg:[&>li:nth-child(n+3)]:border-t-0 lg:[&>li+li]:border-l",
};

/**
 * Полоса фактов об объекте в общем светлом контейнере: слева значок, рядом группа «значение + подпись под ним».
 * Значения не хранятся здесь: их собирает lib/aboutPage.ts из общих источников (год, число номеров — главная; время до
 * главной площади — ориентир) и из утверждённого значения конфига страницы (24/7). Подпись с заглавной буквы — только
 * в показе (`first-letter:uppercase`), данные источников не меняются. Слова из двух-трёх букв («В центре») связаны
 * неразрывным пробелом — значение не ломается на две строки и не раздувает колонку.
 */
export function AboutFacts({ facts }: { facts: AboutFactView[] }) {
  return (
    <section aria-label="Об отеле в цифрах" className={`px-6 md:px-12 ${SECTION_GAP}`}>
      <div className="max-w-[var(--container-width)] mx-auto">
        <ul
          className={`grid rounded-2xl bg-accent-soft/45 p-1.5 md:p-2 [&>li]:border-foreground/10 ${LAYOUT[facts.length] ?? LAYOUT[4]}`}
        >
          {facts.map((fact) => (
            <li
              key={`${fact.value}-${fact.caption}`}
              className="flex min-w-0 items-center gap-3 px-3.5 py-3.5 md:gap-3.5 md:px-6 md:py-5"
            >
              <FactIcon icon={fact.icon} className="h-6 w-6 shrink-0 text-accent-deep md:h-7 md:w-7" />
              <div className="min-w-0">
                <p className="font-heading text-xl leading-none md:text-2xl">{bindShortWords(fact.value)}</p>
                <p className="mt-1.5 text-sm leading-snug text-foreground/70 first-letter:uppercase">
                  {bindShortWords(fact.caption)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
