"use client";

import type { MouseEvent } from "react";
import { Button } from "@/components/ui/Button";

interface Props {
  /** `id` секции на этой же странице */
  targetId: string;
  label: string;
  /** Отличия места показа (например, цвет фокуса на фото); побеждает собственные классы кнопки */
  className?: string;
}

/**
 * «Посмотреть меню» — плавный переход к секции меню этой же страницы. Без JavaScript это обычная ссылка-якорь. С JavaScript:
 * прокрутка плавная, а при `prefers-reduced-motion: reduce` — мгновенная ("instant", а не "auto": глобальный
 * `html { scroll-behavior: smooth }` из globals.css безусловный, и "auto" оставил бы плавную прокрутку). Шапку учитывает
 * глобальный `scroll-padding-top: var(--header-height)` у html; секция добавляет к нему только небольшой воздух (`scroll-mt-4`),
 * высоту шапки в `scroll-margin` класть нельзя: отступы суммируются. В адрес дописывается якорь, фокус переходит на заголовок
 * секции (программно, без второй прокрутки). Та же логика, что у AboutAnchorButton, но кнопка главная (accent) и без отступа.
 */
export function MenuAnchorButton({ targetId, label, className = "" }: Props) {
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    const target = document.getElementById(targetId);
    if (!target) return;
    event.preventDefault();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
    window.history.replaceState(null, "", `#${targetId}`);
    target.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }

  return (
    <Button href={`#${targetId}`} onClick={onClick} className={`group gap-3 ${className}`}>
      {label}
      <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">
        →
      </span>
    </Button>
  );
}
