import { siteConfig } from "@/config/site.config";
import type { BookingRecord, ContactType } from "@/types";

const CONTACT_LABELS: Record<ContactType, string> = {
  phone: "Телефон",
  telegram: "Telegram",
};

/**
 * Контакты, которые гость оставил в заявке, — одна из главных задач страницы.
 *
 * Телефон показывается целиком, без маскирования. Ошибка в номере — самый частый способ,
 * которым заявка тихо умирает: администратор звонит не туда, гость ждёт звонка, и оба
 * считают, что дело за другим. Скрытые цифры не дали бы это заметить, а защищать здесь
 * нечего: страница и так открывается только по ссылке самого гостя.
 *
 * По той же причине показывается и почта, если гость её оставил: на неё уходят письма
 * о заявке, и опечатку в адресе гость иначе не заметит — он просто не дождётся письма.
 */
export function GuestContacts({ booking }: { booking: BookingRecord }) {
  return (
    <section className="bg-card rounded-2xl shadow-sm p-5 md:p-6">
      <h2 className="font-sans! text-sm font-medium opacity-65 mb-3">Ваши контакты</h2>
      <dl className="text-sm flex flex-col gap-2">
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Имя</dt>
          <dd className="font-medium text-right">{booking.guestName}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">{CONTACT_LABELS[booking.contactType]}</dt>
          <dd className="font-medium text-right break-all">{booking.contact}</dd>
        </div>
        {booking.contactEmail && (
          <div className="flex justify-between gap-4">
            <dt className="opacity-65">Почта</dt>
            <dd className="font-medium text-right break-all">{booking.contactEmail}</dd>
          </div>
        )}
      </dl>
      <p className="mt-3 text-sm opacity-65">
        Проверьте, что здесь всё верно. Если в данных ошибка — позвоните нам:{" "}
        <a
          href={`tel:${siteConfig.contact.phone.replace(/[^+\d]/g, "")}`}
          className="text-accent font-medium underline underline-offset-2 whitespace-nowrap"
        >
          {siteConfig.contact.phone}
        </a>
        , и мы поправим.
      </p>
    </section>
  );
}
