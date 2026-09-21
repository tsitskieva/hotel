import { siteConfig } from "@/config/site.config";

/**
 * Единственное действие страницы. Ссылки внешние — `rel="noreferrer"` ставится и здесь,
 * хотя `referrer: "no-referrer"` в метаданных уже покрывает весь документ: правило,
 * записанное в одном месте, легко потерять при правке соседнего файла.
 */
export function HotelContacts() {
  const { contact, location } = siteConfig;
  const telegram = contact.telegram?.replace(/^@/, "");

  return (
    <dl className="text-sm flex flex-col gap-2">
      <div className="flex justify-between gap-4">
        <dt className="opacity-65">Телефон</dt>
        <dd className="text-right">
          <a
            href={`tel:${contact.phone.replace(/[^+\d]/g, "")}`}
            className="font-medium text-accent underline underline-offset-2"
          >
            {contact.phone}
          </a>
        </dd>
      </div>
      {telegram && (
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Telegram</dt>
          <dd className="text-right">
            <a
              href={`https://t.me/${telegram}`}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent underline underline-offset-2"
            >
              {contact.telegram}
            </a>
          </dd>
        </div>
      )}
      {contact.email && (
        <div className="flex justify-between gap-4">
          <dt className="opacity-65">Почта</dt>
          <dd className="text-right">
            <a
              href={`mailto:${contact.email}`}
              className="font-medium text-accent underline underline-offset-2 break-all"
            >
              {contact.email}
            </a>
          </dd>
        </div>
      )}
      <div className="flex justify-between gap-4">
        <dt className="opacity-65">Адрес</dt>
        <dd className="text-right font-medium">
          {location.address.street}, {location.address.city}
        </dd>
      </div>
    </dl>
  );
}
