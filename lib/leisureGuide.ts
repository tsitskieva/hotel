import type { ResolvedDepartmentChannels } from "@/lib/departmentChannels";
import type { HotelMessengerLink } from "@/lib/hotelContactLinks";

/**
 * Канал связи «экскурсий с гидом». Привязка к подразделению — студийная, по стабильному id контакта
 * (`leisureConfig.guideDepartmentId`); здесь только правило, что считать собственным каналом гида.
 *
 * «Связаться с гидом» допустимо, лишь когда найден именно заданный контакт и у него есть СОБСТВЕННЫЙ канал — свой телефон или
 * своя почта. Основной телефон отеля, подставленный общим разрешителем как запасной, — это контакт отеля, а не гида: такой
 * результат (`source: "hotel"`), а также `not_assigned` и `missing` дают null, и подпись становится «Уточнить экскурсию».
 * Мессенджеры — глобальные каналы отеля, у подразделений своих нет, поэтому собственным каналом не считаются.
 */
export function ownGuideHref(channels: Pick<ResolvedDepartmentChannels, "lookup" | "phone" | "email">): string | null {
  if (channels.lookup !== "found") return null;
  if (channels.phone?.source === "department") return channels.phone.href;
  if (channels.email?.source === "department") return channels.email.href;
  return null;
}

/** Прямые действия блока «Экскурсии с гидом»: отсутствующий канал — null / пустой список, а не пустая кнопка */
export interface GuideContacts {
  /** Телефон подразделения, иначе основной телефон отеля (общее правило lib/departmentChannels.ts); `source` — чей это номер */
  phone: { value: string; href: string; source: "department" | "hotel" } | null;
  /** Telegram и WhatsApp отеля для связи — не публичные каналы (соцсети отеля сюда не попадают) */
  messengers: HotelMessengerLink[];
}

/**
 * Каналы блока без отдельной карточки гида: это не личный контакт гида. Телефон отеля остаётся телефоном отеля
 * (`source: "hotel"`), подпись кнопки «Позвонить» ничего не обещает про гида; мессенджеры — глобальные каналы отеля.
 */
export function guideContacts(channels: Pick<ResolvedDepartmentChannels, "phone" | "messengers">): GuideContacts {
  return { phone: channels.phone, messengers: channels.messengers };
}
