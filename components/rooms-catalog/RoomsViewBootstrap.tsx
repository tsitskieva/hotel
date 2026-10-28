import { CATALOG_VIEW_STORAGE_KEY } from "@/lib/roomsCatalogView";

/**
 * Выбор гостя из `sessionStorage` применяется к списку ДО первой отрисовки, а не после гидратации:
 * сервер не знает выбора, и без этого гость с сеткой при обновлении страницы увидел бы сначала
 * вид владельца. Серверный компонент (скрипт внутри клиентского React 19 не исполняет) с одной
 * строкой, которая ставит `data-view` на список; разметку и состояние не создаёт. Ошибка
 * хранилища ничего не ломает — остаётся вид владельца. Страница передаёт его в каталог слотом,
 * и он стоит сразу за списком.
 *
 * Код — обычный текст скрипта, без `dangerouslySetInnerHTML`: React экранирует в тексте `& < > " '`,
 * поэтому строки в нём записаны обратными кавычками, а `&&` не используется. Содержимое константа,
 * данных пользователя в нём нет.
 */
const CODE =
  `try{var v=window.sessionStorage.getItem(\`${CATALOG_VIEW_STORAGE_KEY}\`);` +
  "if(v===`list`||v===`grid`){var e=document.querySelector(`[data-rooms-list]`);if(e)e.setAttribute(`data-view`,v)}}catch(_){}";

export function RoomsViewBootstrap() {
  return <script>{CODE}</script>;
}
