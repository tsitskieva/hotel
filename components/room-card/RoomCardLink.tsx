"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { StayCarryLink } from "@/components/booking/StayCarryLink";

/**
 * Ссылка карточки на страницу категории. `carryStay` — дописать даты и гостей из адреса текущей
 * страницы в момент клика (там, где `href` их не содержит: «Другие номера»). В каталоге `href` уже
 * собран с датами — там обычная ссылка, иначе параметры задвоились бы. Без `href` (страница заявки:
 * переход сбросил бы выбор номеров) — не ссылка, а простой блок с тем же содержимым.
 */
export function RoomCardLink({
  carryStay,
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string | undefined; carryStay: boolean }) {
  if (href === undefined) {
    const { className, children } = props;
    return <span className={className}>{children}</span>;
  }
  return carryStay ? <StayCarryLink href={href} {...props} /> : <Link href={href} {...props} />;
}
