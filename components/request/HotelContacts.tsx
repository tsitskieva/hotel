import { telHref, telegramHandle, telegramHref } from "@/lib/hotelContactLinks";
import { getHotelContacts } from "@/lib/hotelContacts";

/**
 * Единственное действие страницы. Ссылки внешние — `rel="noreferrer"` ставится и здесь,
 * хотя `referrer: "no-referrer"` в метаданных уже покрывает весь документ: правило,
 * записанное в одном месте, легко потерять при правке соседнего файла.
 */
export function HotelContacts() {
  const { phone, email, telegram, address } = getHotelContacts();

  return (
    <dl className="text-sm flex flex-col gap-2">
      <div className="flex justify-between gap-4">
        <dt className="opacity-65">Телефон</dt>
        <dd className="text-right">
          <a
            href={telHref(phone)}
            className="font-medium text-accent underline underline-offset-2"
          >
            {phone}
          </a>
        </dd>
      </div>
      {telegram && (
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Telegram</dt>
          <dd className="text-right">
            <a
              href={telegramHref(telegram)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent underline underline-offset-2"
            >
              {telegramHandle(telegram)}
            </a>
          </dd>
        </div>
      )}
      {email && (
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Почта</dt>
          <dd className="text-right">
            <a
              href={`mailto:${email}`}
              className="font-medium text-accent underline underline-offset-2 break-all"
            >
              {email}
            </a>
          </dd>
        </div>
      )}
      <div className="flex justify-between gap-4">
        <dt className="opacity-65">Адрес</dt>
        <dd className="text-right font-medium">
          {address.street}, {address.city}
        </dd>
      </div>
    </dl>
  );
}
