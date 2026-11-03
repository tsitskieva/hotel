import Link from "next/link";
import { unpublishedConsentDocuments } from "@/lib/siteDocuments";

/** Форма заявки закрыта, пока не опубликованы условия бронирования и согласие. Гость видит контакты отеля, поэтому владелец должен узнать сам */
export function BookingFormClosedNotice({ className = "" }: { className?: string }) {
  const missing = unpublishedConsentDocuments();
  if (missing.length === 0) return null;
  return (
    <p role="note" className={`max-w-3xl rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ${className}`}>
      Форма заявки на сайте выключена: не опубликовано — {missing.map((title) => `«${title}»`).join(", ")}. Пока документа нет, гости видят контакты отеля вместо формы.{" "}
      <Link href="/admin/legal#documents-heading" className="underline underline-offset-2">
        Открыть документы
      </Link>
    </p>
  );
}
