import { RestaurantCtaButton } from "@/components/restaurant/RestaurantCtaButton";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import type { RestaurantView } from "@/lib/restaurantPage";

/**
 * Финальное приглашение — компактный функциональный блок без фото, фонового изображения и разделения на колонки с картинкой. Визуальный
 * язык тот же, что у существующих блоков связи (ContactCta): спокойная подложка, умеренные отступы, небольшая высота. С md текст слева,
 * действие справа; на мобильном по порядку чтения: заголовок → описание → кнопка → телефон.
 *
 * Действие связи — тот же результат разрешения канала, что в первом экране (один контакт, один источник; запасной контакт отеля работает
 * внутри resolver): нет подходящего канала — блока нет (его не получает страница). Это не бронирование столов: подтверждения, календаря и
 * оплаты на сайте нет. У звонка номер выводится текстом — `tel:` на компьютере может не открыться; у мессенджера телефона нет.
 */
export function RestaurantCta({ cta }: { cta: NonNullable<RestaurantView["cta"]> }) {
  return (
    <section aria-labelledby="restaurant-cta-heading" className={`px-6 md:px-12 ${SECTION_GAP_WIDE}`}>
      <div className="mx-auto max-w-[var(--container-width)]">
        <div className="flex flex-col gap-5 rounded-2xl bg-accent-soft/45 px-5 py-6 md:flex-row md:items-center md:justify-between md:gap-8 md:px-8 md:py-7">
          <div className="min-w-0 md:max-w-xl">
            <h2 id="restaurant-cta-heading" className="text-2xl font-semibold leading-tight text-balance md:text-3xl">
              {cta.heading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed opacity-75 md:text-base">{cta.text}</p>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
            <RestaurantCtaButton button={cta.button} />
            {cta.button.phone && <p className="text-sm opacity-70">{cta.button.phone}</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
