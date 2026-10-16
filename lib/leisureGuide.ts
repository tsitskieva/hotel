import type { ResolvedDepartmentChannels } from "@/lib/departmentChannels";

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
