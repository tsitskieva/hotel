"use client";

import { useEffect } from "react";
import { useAdminLive } from "@/components/admin/live/AdminLiveProvider";

const COUNT_PREFIX = /^\(\d+\)\s*/;

/**
 * Число заявок, ждущих ответа, — перед заголовком вкладки: «(3) Шахматка — Отель «Панорама» ·
 * Админ». Название страницы и бренда не хардкодит: берёт то, что Next уже поставил в
 * `document.title` по метаданным страницы (app/admin/layout.tsx + export const metadata на
 * каждой странице) — только добавляет счётчик перед ним.
 *
 * Следит не за сменой маршрута (`usePathname`), а за самим `<head>` через `MutationObserver`.
 * Смена страницы — не единственный момент, когда Next переписывает заголовок: `router.refresh()`
 * (кнопка «Обновить список», подтверждение заявки в карточке и другие действия админки) делает
 * то же самое, не меняя URL, — эффект, завязанный только на `pathname`, эту перезапись бы
 * пропустил, и счётчик молча слетал бы с заголовка вкладки после любого такого действия.
 * Наблюдаем именно `document.head`, а не сам узел `<title>`: на `router.refresh()` Next
 * заменяет узел `<title>` целиком (удаляет старый, вставляет новый), а не правит его текст —
 * наблюдатель за конкретным узлом эту замену не увидел бы, потому что старый узел, за которым
 * он следит, к этому моменту уже не в документе.
 *
 * Компонент без разметки: вся работа — побочный эффект над document.title.
 */
export function AdminTabTitle() {
  const { data } = useAdminLive();
  const newRequests = data?.newRequests ?? 0;

  useEffect(() => {
    function apply() {
      // Регэксп снимает уже применённый счётчик — иначе он накапливался бы в самом заголовке
      // при каждой правке, включая ту, что вызывает эта же функция.
      const base = document.title.replace(COUNT_PREFIX, "");
      // Пустой заголовок — Next меняет страницу: старый <title> уже убран, метаданные новой
      // приходят отдельно. Счётчик сейчас не пишем: из записанного «(3) » браузер при чтении
      // document.title отрезает пробел, получается «(3)», регэксп снимает его целиком, и запись
      // повторялась бы бесконечно — вкладка зависала (PANORAMA-PROJECT-STATE.md, раздел 14).
      // Настоящий заголовок сам вызовет наблюдатель, когда появится.
      if (!base) return;
      const next = newRequests > 0 ? `(${newRequests}) ${base}` : base;
      // Без этой проверки запись ниже сама стала бы мутацией, на которую реагирует тот же
      // наблюдатель, — бесконечный цикл записи одного и того же значения.
      if (next !== document.title) document.title = next;
    }

    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    apply();

    return () => {
      observer.disconnect();
      // При выходе наблюдатель успевает дописать счётчик к заголовку страницы входа раньше,
      // чем React снимает этот компонент, — снимаем его сами. При смене числа новый эффект
      // сразу поставит счётчик обратно.
      document.title = document.title.replace(COUNT_PREFIX, "");
    };
  }, [newRequests]);

  return null;
}
