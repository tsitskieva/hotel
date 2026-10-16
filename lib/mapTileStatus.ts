/**
 * Итог загрузки тайлов карты: `unavailable` — не загрузился ни один тайл. Чистая логика без Leaflet и DOM, чтобы
 * её проверяла `npm run check:contacts-page`; components/map/yandexLeaflet.ts лишь подключает к ней события слоя.
 *
 * Правило: частичный сбой (потерян один или несколько тайлов, остальные пришли) — карта остаётся. «Недоступна»
 * — только когда пачка видимых тайлов закончилась, а загружено ноль при попытках, либо когда за `timeoutMs`
 * не пришёл ни один тайл. Сообщение приходит не больше одного раза.
 */
export type TileStatus = "ok" | "unavailable";

/** Сколько ждём первый тайл, прежде чем считать карту недоступной */
export const TILE_TIMEOUT_MS = 10_000;

/** Планировщик: запускает `run` через `ms`, возвращает отмену. Подменяется в проверках */
export type Schedule = (run: () => void, ms: number) => () => void;

const defaultSchedule: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function createTileStatusTracker(
  report: (status: TileStatus) => void,
  schedule: Schedule = defaultSchedule,
  timeoutMs: number = TILE_TIMEOUT_MS
) {
  let loaded = 0;
  let errors = 0;
  let done = false;
  const finish = (status: TileStatus) => {
    if (done) return;
    done = true;
    cancel();
    report(status);
  };
  const cancel = schedule(() => {
    if (loaded === 0) finish("unavailable");
  }, timeoutMs);

  return {
    /** Тайл загружен: карта работает */
    tileLoaded() {
      loaded += 1;
      finish("ok");
    },
    /** Тайл не загрузился (один сам по себе ничего не решает) */
    tileFailed() {
      errors += 1;
    },
    /** Все видимые тайлы закончили загрузку (успехом или отказом) */
    batchFinished() {
      if (loaded === 0 && errors > 0) finish("unavailable");
    },
    /** Карту убрали — сообщений больше не будет */
    dispose() {
      done = true;
      cancel();
    },
  };
}
