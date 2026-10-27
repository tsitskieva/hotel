/**
 * Фото блока «Прямое бронирование» — один источник для полного блока главной (`DirectBooking`) и компактного варианта внутренних
 * страниц (`DirectBookingCompact`): горизонтальная картинка с lg, портретная ниже, браузер грузит одну. Родитель позиционирует слой и
 * задаёт затемнение; обычный <img> внутри <picture>: next/image не выбирает файл по ширине окна.
 */
export function DirectBookingPhoto() {
  return (
    <picture>
      <source media="(min-width: 1024px)" srcSet="/images/booking/direct-booking-desktop.webp" />
      {/* Обычный <img> внутри <picture>: next/image не выбирает файл по ширине окна */}
      <img
        src="/images/booking/direct-booking-mobile.webp"
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover object-[75%_center] lg:object-[70%_center]"
      />
    </picture>
  );
}
