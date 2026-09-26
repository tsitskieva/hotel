import { siteConfig } from "@/config/site.config";

/**
 * Прямой контакт отеля: телефон, а если его нет в данных — почта. Один выбор на все сообщения
 * «позвоните нам», чтобы при адаптации под другой отель они не разошлись.
 */
export type HotelContact = { kind: "phone" | "email"; label: string; href: string };

export function hotelContact(): HotelContact | null {
  const { phone, email } = siteConfig.contact;
  if (phone.trim()) return { kind: "phone", label: phone, href: `tel:${phone.replace(/[^+\d]/g, "")}` };
  if (email.trim()) return { kind: "email", label: email, href: `mailto:${email}` };
  return null;
}

/**
 * Текст из конфига с меткой `{phone}` или `{email}`: метка становится ссылкой, а не текстом
 * внутри строки (тот же приём, что у contactHint в BookingSummaryCard). Нет такого контакта
 * в данных — метка вместе с хвостом фразы после неё не выводится.
 */
export function HotelContactText({
  text,
  contact = hotelContact(),
  linkClassName = "text-accent-deep font-medium underline underline-offset-2",
}: {
  text: string;
  contact?: HotelContact | null;
  linkClassName?: string;
}) {
  const marker = text.includes("{phone}") ? "{phone}" : text.includes("{email}") ? "{email}" : null;
  if (!marker) return <>{text}</>;

  const [before, after = ""] = text.split(marker);
  // Почта вместо телефона после «позвоните нам:» была бы неправдой — ссылку не подставляем
  const wanted = marker === "{phone}" ? "phone" : "email";
  if (!contact || contact.kind !== wanted) return <>{before.replace(/[\s:—-]+$/, "")}.</>;

  return (
    <>
      {before}
      <a href={contact.href} className={linkClassName}>
        {contact.label}
      </a>
      {after}
    </>
  );
}
