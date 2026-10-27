/**
 * Поле ссылки с автоматическим префиксом сервиса («https://t.me/»): чистая логика без React, её читают
 * components/ui/PrefixedLinkInput.tsx, редакторы админки и проверка (`npm run check:field-input`).
 *
 * Значение поля — полный адрес («https://t.me/hotel») либо пустая строка: один префикс без введённого
 * значения пустым и считается, как «+7 (» в телефоне. Что вставлено — полный адрес или идентификатор без
 * префикса — определяется по тексту; префикс не дублируется. Ссылка не переписывается: хвост, запрос,
 * ссылки-приглашения остаются как ввёл человек, а допустимость решают правила сервера (lib/socialLinkFields.ts
 * и др.) при проверке на blur и на сервере.
 */

export interface LinkPrefix {
  /** Префикс с завершающим «/» */
  prefix: string;
  /** Имена узла сервиса без схемы: по ним вставка «t.me/name» узнаётся как адрес, а не как идентификатор */
  hosts: readonly string[];
  /** Какие знаки допустимы в идентификаторе при наборе; без поля — любые (проверит правило сервиса) */
  idChar?: RegExp;
  /** «@имя» — привычная запись; «@» не часть адреса */
  stripAt?: boolean;
}

const SCHEME = /^https?:\/\//i;

function startsWithHost(text: string, hosts: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return hosts.some((host) => lower.startsWith(`${host}/`) || lower === host);
}

/** Текст похож на адрес (со схемой или с узлом сервиса), а не на идентификатор */
function looksLikeAddress(text: string, config: LinkPrefix): boolean {
  return SCHEME.test(text) || startsWithHost(text, config.hosts);
}

function withScheme(text: string): string {
  return SCHEME.test(text) ? text : `https://${text}`;
}

/** Идентификатор → префикс + идентификатор; пустой идентификатор — пустое значение */
function fromIdentifier(raw: string, config: LinkPrefix, filter: boolean): string {
  let id = raw.replace(/^\/+/, "");
  if (config.stripAt) id = id.replace(/^@+/, "");
  if (config.idChar && filter) id = [...id].filter((char) => config.idChar!.test(char)).join("");
  return id ? config.prefix + id : "";
}

/** Привести текст поля к значению: убрать пробелы, не дублировать префикс, достроить схему адресу без неё */
export function normalizeLinkText(text: string, config: LinkPrefix, filter = true): string {
  const raw = text.replace(/\s+/g, "");
  if (!raw) return "";
  if (raw.toLowerCase().startsWith(config.prefix.toLowerCase())) {
    const rest = raw.slice(config.prefix.length);
    // Вставили адрес после префикса: «https://t.me/https://t.me/name» → один адрес
    if (looksLikeAddress(rest, config)) return normalizeLinkText(rest, config, filter);
    return fromIdentifier(rest, config, filter);
  }
  if (looksLikeAddress(raw, config)) return withScheme(raw);
  return fromIdentifier(raw, config, filter);
}

export interface LinkEdit {
  value: string;
  caret: number;
}

/**
 * Правка в поле ссылки (событие input). `deleting` — это удаление: стёртый до префикса адрес даёт пустое
 * значение, а не идентификатор из остатка префикса.
 */
export function applyLinkInput(
  next: string,
  caret: number,
  config: LinkPrefix,
  options: { deleting?: boolean; maxLength?: number } = {}
): LinkEdit | null {
  const raw = next.replace(/\s+/g, "");
  let value: string;
  if (options.deleting && config.prefix.toLowerCase().startsWith(raw.toLowerCase())) {
    value = "";
  } else {
    value = normalizeLinkText(raw, config);
  }
  if (options.maxLength !== undefined && value.length > options.maxLength) return null;
  // Адрес не менялся — курсор остаётся там, где его оставил браузер (минус убранные пробелы); иначе — в конец
  if (value !== raw) return { value, caret: (value || config.prefix).length };
  return { value, caret: Math.max(config.prefix.length, caret - (next.length - raw.length)) };
}

/** Вставка из буфера: полный адрес заменяет значение, идентификатор встаёт на место выделения */
export function applyLinkPaste(
  prevDisplay: string,
  text: string,
  selectionStart: number,
  selectionEnd: number,
  config: LinkPrefix,
  options: { maxLength?: number } = {}
): LinkEdit | null {
  const pasted = text.replace(/\s+/g, "");
  if (!pasted) return null;
  let value: string;
  if (looksLikeAddress(pasted, config) || pasted.toLowerCase().startsWith(config.prefix.toLowerCase())) {
    // Вставленный адрес не фильтруется: если он не подходит сервису, это покажет проверка, а не молчаливая правка
    value = normalizeLinkText(pasted, config, false);
  } else {
    const base = prevDisplay.startsWith(config.prefix) ? prevDisplay : config.prefix;
    const start = Math.max(selectionStart, config.prefix.length);
    const end = Math.max(selectionEnd, start);
    value = normalizeLinkText(base.slice(0, start) + pasted + base.slice(end), config);
  }
  if (!value) return null;
  if (options.maxLength !== undefined && value.length > options.maxLength) return null;
  return { value, caret: value.length };
}

/** Сохранённое значение → значение поля: идентификатор или адрес без схемы получают префикс, готовый адрес остаётся */
export function toLinkValue(stored: string | null | undefined, config: LinkPrefix): string {
  return normalizeLinkText((stored ?? "").trim(), config);
}

/** Платформы соцсетей отеля (lib/socialPlatforms.ts) и мессенджеры контактов: префикс и узлы каждого сервиса */
export const LINK_PREFIXES = {
  vk: { prefix: "https://vk.com/", hosts: ["vk.com", "www.vk.com", "m.vk.com", "vk.ru", "www.vk.ru", "m.vk.ru"] },
  telegram: {
    prefix: "https://t.me/",
    hosts: ["t.me", "www.t.me", "telegram.me", "www.telegram.me", "telegram.dog", "www.telegram.dog"],
    stripAt: true,
  },
  max: { prefix: "https://max.ru/", hosts: ["max.ru", "www.max.ru", "web.max.ru"] },
  ok: { prefix: "https://ok.ru/", hosts: ["ok.ru", "www.ok.ru", "m.ok.ru"] },
  youtube: { prefix: "https://youtube.com/", hosts: ["youtube.com", "www.youtube.com", "m.youtube.com"] },
  // Rutube: только канал по номеру (rutube.ru/channel/<номер>) — набирается номер, остальные знаки не принимаются
  rutube: { prefix: "https://rutube.ru/channel/", hosts: ["rutube.ru", "www.rutube.ru"], idChar: /\d/ },
} as const satisfies Record<string, LinkPrefix>;

export type LinkService = keyof typeof LINK_PREFIXES;
