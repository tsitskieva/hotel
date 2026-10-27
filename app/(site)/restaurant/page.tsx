import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { restaurantConfig } from "@/config/restaurant.config";
import { siteConfig } from "@/config/site.config";
import { CompactBooking } from "@/components/booking/CompactBooking";
import { Footer } from "@/components/landing/Footer";
import { ContactBlock } from "@/components/layout/ContactBlock";
import { RestaurantAbout } from "@/components/restaurant/RestaurantAbout";
import { RestaurantBreakfast } from "@/components/restaurant/RestaurantBreakfast";
import { RestaurantGallery } from "@/components/restaurant/RestaurantGallery";
import { RestaurantHero } from "@/components/restaurant/RestaurantHero";
import { RestaurantMenu } from "@/components/restaurant/RestaurantMenu";
import { SECTION_GAP_WIDE } from "@/components/restaurant/spacing";
import { getRestaurantPage, isRestaurantAvailable } from "@/lib/restaurant";

// Расписания, меню и контакты меняются без сборки: страница собирается на каждый запрос
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${restaurantConfig.meta.title} — ${siteConfig.business.name}`,
  description: restaurantConfig.meta.description,
};

/**
 * «Ресторан» — информационная страница: познакомиться с рестораном, узнать о завтраке и времени работы (текст часов владельца — в первом экране), посмотреть PDF-меню и фотографии, связаться, чтобы занять стол. Это не система бронирования столов: календаря, выбора стола, оплаты и подтверждения
 * на сайте нет. Содержимое студийное (config/restaurant.config.ts); владелец ведёт только PDF-меню и расписания (админка
 * «Ресторан»). Порядок блоков фиксирован, блок без данных не оставляет ни заголовка, ни отступа (lib/restaurantPage.ts):
 * нет PDF — нет меню и кнопки «Посмотреть меню», но ресторан остаётся; нет канала связи — нет кнопки «Забронировать стол» и
 * блока связи. Раздел можно отключить в siteConfig.sections — тогда страницы нет (404).
 */
export default function RestaurantPage() {
  if (!isRestaurantAvailable()) notFound();

  const view = getRestaurantPage();
  const { gallery } = restaurantConfig;

  return (
    <>
      <main className="pb-12 md:pb-16">
        <RestaurantHero hero={view.hero} crumbLabel={restaurantConfig.breadcrumbLabel} />
        {view.about && <RestaurantAbout about={view.about} />}
        {view.breakfast && <RestaurantBreakfast breakfast={view.breakfast} />}
        {view.menu && <RestaurantMenu menu={view.menu} />}
        {view.gallery && <RestaurantGallery heading={gallery.heading} allLabel={gallery.allLabel} view={view.gallery} />}
        {/* Общий блок связи: телефон подразделения, иначе основной телефон отеля, и мессенджеры отеля. Бронирования столика нет */}
        {view.contact && (
          <ContactBlock {...siteConfig.contactBlocks.restaurant} channels={view.contact} headingId="restaurant-contact-heading" className={SECTION_GAP_WIDE} />
        )}
        <CompactBooking className="mt-8 md:mt-10" />
      </main>
      <Footer />
    </>
  );
}
