import { Reveal } from "@/components/about/Reveal";
import { RestaurantIcon } from "@/components/restaurant/RestaurantIcons";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import { RESTAURANT_MENU_ANCHOR, menuColumns, type RestaurantView } from "@/lib/restaurantPage";

/**
 * Раскладка по ФАКТИЧЕСКОМУ числу доступных PDF (пустых слотов нет): три — три равные карточки (с lg; ниже — одна колонка), две —
 * две равные карточки на всю ширину (с md), одна — компактная горизонтальная панель на всю ширину секции. На mobile всегда одна
 * колонка. Карточки в строке одинаковой высоты (grid stretch + h-full), действия прижаты к низу и стоят на одном уровне. Полные
 * строки классов — Tailwind находит их в исходнике только целиком.
 */
const GRID_BY_COLUMNS: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 md:grid-cols-2",
  3: "grid-cols-1 lg:grid-cols-3",
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const ACTION = `inline-flex h-10 items-center justify-center rounded-lg border border-foreground/20 text-sm font-medium transition-colors hover:bg-accent-soft/50 ${FOCUS}`;

/**
 * «Меню»: до трёх PDF в порядке студии, единый вид — светлая поверхность, тонкая рамка, небольшое скругление, значок документа,
 * название, фактический размер файла. Два независимых действия без вложенных ссылок и без ссылки на всю карточку: контурная кнопка
 * «Открыть меню» (PDF в новой вкладке, без принудительного скачивания) и отдельный значок скачивания (тот же адрес, режим attachment,
 * подпись для чтения с экрана). Одна позиция — горизонтальная панель (описание слева, действия справа; на mobile действия под
 * названием); две и три — карточки (значок рядом с названием сверху, действия снизу). Нет ни одного PDF — секции нет (её не получает
 * страница). Заголовок получает фокус при переходе по кнопке «Посмотреть меню» из первого экрана (`tabIndex=-1`, без обводки у
 * программного фокуса).
 */
export function RestaurantMenu({ menu }: { menu: NonNullable<RestaurantView["menu"]> }) {
  const single = menu.items.length === 1;
  return (
    <section id={RESTAURANT_MENU_ANCHOR} aria-labelledby="restaurant-menu-heading" className={`scroll-mt-4 px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="mx-auto max-w-[var(--container-width)]">
        <h2 id="restaurant-menu-heading" tabIndex={-1} className="text-3xl font-semibold focus:outline-none md:text-4xl">
          {menu.heading}
        </h2>
        <p className="mt-2 text-base opacity-70">{menu.intro}</p>
        <ul className={`mt-5 grid gap-3 md:mt-6 md:gap-4 ${GRID_BY_COLUMNS[menuColumns(menu.items.length) ?? 3]}`}>
          {menu.items.map((item, index) => (
            <li key={item.slot} className="min-w-0">
              <Reveal delay={index * 0.06} className="h-full">
                <div className={`flex h-full min-w-0 flex-col gap-4 rounded-lg border border-foreground/10 bg-card p-4 md:p-5 ${single ? "sm:flex-row sm:items-center sm:gap-6" : ""}`}>
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center text-accent-deep">
                      <RestaurantIcon name="file" className="h-6 w-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-base font-medium leading-snug">{item.label}</span>
                      <span className="mt-0.5 block text-xs text-foreground/60">PDF · {item.sizeText}</span>
                    </span>
                  </div>
                  <div className={`flex shrink-0 items-center gap-2 ${single ? "" : "mt-auto"}`}>
                    <a href={item.href} target="_blank" rel="noopener noreferrer" className={`${ACTION} gap-2 px-4`}>
                      {menu.openLabel}
                      <RestaurantIcon name="external" className="h-4 w-4" />
                      <span className="sr-only">
                        : {item.label} (PDF, откроется в новой вкладке)
                      </span>
                    </a>
                    <a href={item.downloadHref} download className={`${ACTION} w-10 shrink-0 text-foreground/70 hover:text-accent-deep`}>
                      <RestaurantIcon name="download" className="h-5 w-5" />
                      <span className="sr-only">
                        {menu.downloadLabel}: {item.label} (PDF, {item.sizeText})
                      </span>
                    </a>
                  </div>
                </div>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
