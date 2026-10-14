"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { LIST_CONTEXT_KEY } from "@/components/admin/services/AllServicesView";

/**
 * Ссылка «← Все услуги» в редакторе: ведёт на список с теми фильтрами, с которыми его покинули
 * (память вкладки; нет её или она недоступна — обычный список). Браузерная «Назад» возвращает
 * тот же вид и без неё — фильтры лежат в адресе списка.
 */
function saved(): string {
  try {
    const value = window.sessionStorage.getItem(LIST_CONTEXT_KEY);
    // Только то, что записал сам список: ?q=…&status=…&type=…
    return value && /^\?[^#]*$/.test(value) ? value : "";
  } catch {
    // нет доступа к памяти вкладки — обычный список
    return "";
  }
}

const noSubscription = () => () => {};

export function BackToList({ className }: { className?: string }) {
  // На сервере и при гидратации — обычный список; в браузере — сохранённый вид
  const query = useSyncExternalStore(noSubscription, saved, () => "");
  return (
    <Link href={`/admin/services${query}`} className={className}>
      ← Все услуги
    </Link>
  );
}
