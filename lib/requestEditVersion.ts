/**
 * Отпечаток заявки для правки (задача 11, этап 3): ровно те данные, которые форма «Изменить
 * данные» присылает целиком и, значит, способна перезаписать. Форма открывается, берёт отпечаток
 * того, из чего собрана, и отправляет его с правкой; сервер внутри той же транзакции IMMEDIATE,
 * что и запись, сравнивает его с отпечатком текущих строк (lib/requestWrites.ts, updateRequest).
 * Не совпал — правку из другого окна не затираем: 409 `edit_conflict`, ничего не записано.
 *
 * Статус, срок и история удержания, заметка, моменты, `updated_at` и суммы в отпечаток не
 * входят: форма их не пишет, а продление или подтверждение между открытием формы и сохранением
 * не должны давать ложный конфликт. Что можно делать при текущем статусе, сервер проверяет
 * отдельно в момент записи.
 *
 * Сравнение — поле за полем по фиксированной структуре, без склейки в строку. Модуль чистый
 * (без базы): его подключает и форма в браузере.
 */

export interface RequestEditVersion {
  request: {
    checkIn: string;
    checkOut: string;
    guestName: string;
    contact: string;
    contactEmail: string | null;
  };
  /** Строки заявки по возрастанию `id` — в этом порядке их показывают карточка и форма */
  rooms: {
    rowId: number;
    roomId: string;
    guests: number;
    /** null — «не записано» (строка принята прежним телом, где было только общее число гостей) */
    children: number | null;
    /** Отсортированы: порядок услуг данных не несёт */
    upsellIds: string[];
  }[];
}

interface VersionRequestSource {
  checkIn: string;
  checkOut: string;
  guestName: string;
  contact: string;
  contactEmail?: string | null;
}

interface VersionRowSource {
  id: number;
  roomId: string;
  guests: number;
  children: number | null;
  upsellIds: string[];
}

/** Пустая почта и её отсутствие — одно и то же: запись хранит `null`, форма шлёт «» */
const email = (value: string | null | undefined) => value || null;

/**
 * Отпечаток из общих полей заявки и её строк. Форма передаёт то, из чего собрала свои поля,
 * сервер — якорь и строки из базы.
 */
export function requestEditVersion(request: VersionRequestSource, rows: VersionRowSource[]): RequestEditVersion {
  return {
    request: {
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      guestName: request.guestName,
      contact: request.contact,
      contactEmail: email(request.contactEmail),
    },
    rooms: [...rows]
      .sort((a, b) => a.id - b.id)
      .map((row) => ({
        rowId: row.id,
        roomId: row.roomId,
        guests: row.guests,
        children: row.children,
        upsellIds: [...row.upsellIds].sort(),
      })),
  };
}

/** Совпадают ли два отпечатка. Присланный разбирается схемой, но сравнивается без доверия к порядку */
export function sameEditVersion(a: RequestEditVersion, b: RequestEditVersion): boolean {
  const ra = a.request;
  const rb = b.request;
  if (
    ra.checkIn !== rb.checkIn ||
    ra.checkOut !== rb.checkOut ||
    ra.guestName !== rb.guestName ||
    ra.contact !== rb.contact ||
    email(ra.contactEmail) !== email(rb.contactEmail)
  ) {
    return false;
  }
  const roomsA = [...a.rooms].sort((x, y) => x.rowId - y.rowId);
  const roomsB = [...b.rooms].sort((x, y) => x.rowId - y.rowId);
  if (roomsA.length !== roomsB.length) return false;
  return roomsA.every((x, index) => {
    const y = roomsB[index];
    const servicesA = [...x.upsellIds].sort();
    const servicesB = [...y.upsellIds].sort();
    return (
      x.rowId === y.rowId &&
      x.roomId === y.roomId &&
      x.guests === y.guests &&
      x.children === y.children &&
      servicesA.length === servicesB.length &&
      servicesA.every((id, i) => id === servicesB[i])
    );
  });
}
