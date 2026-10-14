import { lookup } from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import nodemailer from "nodemailer";
import { siteConfig } from "@/config/site.config";
import { getHotelContacts } from "@/lib/hotelContacts";

/**
 * Единственное место в проекте, которое разговаривает с почтовым сервером.
 *
 * Почта — единственный канал уведомлений (раздел 9 файла состояния), и добавлять второй
 * пока не нужно. Но вся отправка собрана здесь именно затем, чтобы такой разговор шёл из
 * одной точки: появится другой канал — он встанет рядом, а не размажется по роутам.
 */

export type MailOutcome = "sent" | "failed" | "unconfigured" | "demo";

/**
 * Домены, зарезервированные под документацию (RFC 2606) — на них в принципе не бывает
 * настоящего почтового ящика. Демо-заявки используют только их: адрес есть, а живому
 * человеку письмо в любом случае не дойдёт.
 */
const DEMO_EMAIL_DOMAINS = ["example.com", "example.org", "example.net"];

/** Только точное совпадение домена — не любой адрес, который на example.com «похож» */
function isDemoAddress(address: string): boolean {
  const domain = address.split("@")[1]?.trim().toLowerCase();
  return domain !== undefined && DEMO_EMAIL_DOMAINS.includes(domain);
}

export interface MailMessage {
  to: string;
  subject: string;
  /** Текстовая версия — обязательна: письмо должно читаться и без оформления */
  text: string;
  /** Оформленная версия; без неё уходит только текст */
  html?: string;
}

/**
 * Сколько ждём TCP-подключения к ОДНОМУ адресу почтового сервера.
 *
 * Раньше здесь стояло 20 секунд на всё, и это оказалось миной. Хостинги часто режут
 * исходящие соединения на почтовые порты по одному типу адресов: пакеты не отвергаются,
 * а молча отбрасываются. Сокет висит до таймаута, и письмо уходит на двадцатой секунде —
 * далеко за бюджетом гостя, хотя по второму типу адресов сервер отвечает за 11 мс.
 * Обнаружено на VPS студии 22 сентября 2026 (IPv4 зарезан, IPv6 работает), но это
 * свойство хостинга, а не конкретного сервера: у следующего клиента будет так же.
 *
 * Поэтому ждём мало и быстро идём к следующему адресу.
 */
const SMTP_CONNECT_TIMEOUT_MS = 1_500;

/**
 * Потолок на ВЕСЬ перебор адресов. Держится внутри бюджета гостя
 * (GUEST_EMAIL_BUDGET_MS = 5 с, lib/notifications/index.ts): даже если не отвечает ни один
 * адрес, гость получает честное «не удалось» вовремя, а не ждёт неизвестно чего.
 */
const SMTP_CONNECT_BUDGET_MS = 4_000;

/** Приветствие сервера — уже после установленного соединения, поэтому отдельно и короче */
const SMTP_GREETING_TIMEOUT_MS = 3_000;

/** Передача письма. Здесь спешить некуда: соединение живое, и заявка этого уже не ждёт */
const SMTP_SOCKET_TIMEOUT_MS = 20_000;

/**
 * Адрес, с которого письмо ушло в прошлый раз. Живёт в памяти процесса и нужен ровно
 * затем, чтобы не платить таймаутом за мёртвые адреса на каждом письме: со второго письма
 * перебора обычно нет вовсе. Адрес перестал отвечать — забываем его и запоминаем новый.
 */
let lastGoodAddress: string | null = null;

/**
 * Коды nodemailer, означающие «соединиться не удалось». Только при них имеет смысл
 * пробовать следующий адрес.
 *
 * Всё остальное — EAUTH, EENVELOPE, EMESSAGE — означает, что соединение состоялось и
 * разговор с сервером шёл. Повторять такую отправку на другом адресе нельзя: сервер мог
 * уже принять письмо, и гость получил бы его дважды.
 */
const CONNECT_ERROR_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"]);

/**
 * Адреса почтового сервера в том порядке, в котором их стоит пробовать.
 *
 * Семьи адресов **чередуются**, а не идут блоками: если у сервера несколько адресов одного
 * типа и зарезан именно этот тип, перебор блоками съел бы весь бюджет ещё до того, как
 * дошёл бы до рабочего типа. Первой идёт та семья, которую система назвала первой, —
 * её предпочтение мы не переопределяем.
 *
 * Пустой список означает «резолв не дал ничего»; вызывающая сторона тогда работает по
 * имени, как раньше.
 */
async function smtpAddresses(host: string): Promise<string[]> {
  if (net.isIP(host)) return [host];

  let resolved: { address: string; family: number }[];
  try {
    resolved = await lookup(host, { all: true });
  } catch {
    return [];
  }
  if (!resolved.length) return [];

  const v6 = resolved.filter((a) => a.family === 6).map((a) => a.address);
  const v4 = resolved.filter((a) => a.family === 4).map((a) => a.address);
  const [first, second] = resolved[0].family === 4 ? [v4, v6] : [v6, v4];

  const order: string[] = [];
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    if (first[i]) order.push(first[i]);
    if (second[i]) order.push(second[i]);
  }

  // Запомненный рабочий адрес — первым, остальные сохраняют чередование
  if (lastGoodAddress && order.includes(lastGoodAddress)) {
    return [lastGoodAddress, ...order.filter((a) => a !== lastGoodAddress)];
  }
  return order;
}

/** Адрес отправителя из SMTP_FROM: строка может быть и «Имя <адрес>», и голым адресом */
function senderAddress(): string | null {
  const { SMTP_FROM, SMTP_USER } = process.env;
  const declared = SMTP_FROM?.trim();
  if (!declared) return SMTP_USER?.trim() || null;
  return declared.match(/<([^>]+)>/)?.[1]?.trim() ?? declared;
}

function fileName(subject: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = subject
    .toLocaleLowerCase("ru-RU")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${stamp}--${slug || "pismo"}`;
}

/**
 * Режим разработки: письмо не уходит никуда, а ложится на диск двумя файлами — `.html`
 * открывается в браузере (в том числе в мобильной ширине), `.txt` показывает версию без
 * оформления. Так вид письма можно проверить, не рассылая ничего на настоящие адреса.
 *
 * На рабочем сервере переменная должна быть пуста: иначе письма тихо складываются в папку
 * и ни одно не доходит до гостя.
 */
async function writePreview(message: MailMessage, from: string, replyTo: string): Promise<MailOutcome> {
  const dir = process.env.MAIL_PREVIEW_DIR!.trim();
  try {
    await fs.mkdir(dir, { recursive: true });
    const base = path.join(dir, fileName(message.subject));
    const headers = [
      `От: ${from}`,
      `Кому: ${message.to}`,
      `Ответ на: ${replyTo}`,
      `Тема: ${message.subject}`,
      "",
      "",
    ].join("\n");

    await fs.writeFile(`${base}.txt`, headers + message.text, "utf8");
    if (message.html) await fs.writeFile(`${base}.html`, message.html, "utf8");

    console.warn(
      `[notifications] MAIL_PREVIEW_DIR задан — письмо не отправлено, а записано в ${base}.*`
    );
    return "sent";
  } catch (err) {
    console.error("[notifications] Не удалось записать письмо для просмотра:", err);
    return "failed";
  }
}

export async function sendMail(message: MailMessage): Promise<MailOutcome> {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  const from = { name: siteConfig.business.name, address: senderAddress() ?? "" };
  // Гость отвечает на письмо — ответ должен прийти в отель (почта из контактов отеля), а не на
  // служебный ящик отправки
  const replyTo = getHotelContacts().email;

  if (process.env.MAIL_PREVIEW_DIR?.trim()) {
    // Отправителя в режиме просмотра показываем как есть, включая незаполненный адрес:
    // иначе письмо в файле выглядело бы настроенным, а на рабочем сервере не ушло бы
    const sender = from.address ? `${from.name} <${from.address}>` : `${from.name} <SMTP_FROM не задан>`;
    return writePreview(message, sender, replyTo);
  }

  // Демо-рубильник — тот же, что у страниц-заглушек нереализованных разделов
  // (siteConfig.demoStubs.enabled). Пока он включён, зарезервированные для документации
  // домены не уходят в сеть вовсе: на показе администратор может подтвердить демо-заявку
  // с таким адресом, не рискуя ни реальной отправкой, ни строкой «не удалось» в истории.
  // Любой другой адрес, включая настоящую почту владельца отеля, идёт обычным путём —
  // у реального клиента рубильник выключен, и это условие никогда не сработает.
  if (siteConfig.demoStubs.enabled && isDemoAddress(message.to)) {
    console.warn(`[notifications] Демо-адрес ${message.to} — письмо не отправлено, рубильник demoStubs.enabled`);
    return "demo";
  }

  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !from.address) {
    console.warn("[notifications] SMTP не настроен — пропускаю отправку email (см. .env.example)");
    return "unconfigured";
  }

  const port = Number(SMTP_PORT ?? 587);
  const envelope = {
    from,
    replyTo,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  };

  // Резолв не дал ничего — работаем по имени, пусть адрес выбирает nodemailer
  const resolved = await smtpAddresses(SMTP_HOST);
  const targets = resolved.length ? resolved : [SMTP_HOST];
  const deadline = Date.now() + SMTP_CONNECT_BUDGET_MS;
  let lastError: unknown = null;

  for (const [index, target] of targets.entries()) {
    // Первому адресу даём полный таймаут всегда: иначе при исчерпанном бюджете
    // не была бы предпринята ни одна попытка
    const remaining = deadline - Date.now();
    const connectionTimeout =
      index === 0 ? SMTP_CONNECT_TIMEOUT_MS : Math.min(SMTP_CONNECT_TIMEOUT_MS, remaining);
    if (index > 0 && connectionTimeout < 300) {
      console.warn("[notifications] Бюджет на подключение исчерпан — остальные адреса не пробую");
      break;
    }

    const transporter = nodemailer.createTransport({
      host: target,
      port,
      secure: port === 465,
      // Подключаемся к адресу, а имя для проверки сертификата передаём отдельно:
      // без servername TLS сверял бы сертификат с IP и разваливался.
      // Если в настройках сам SMTP_HOST задан адресом, а не именем, подставлять нечего:
      // RFC 6066 запрещает IP в servername, и Node это игнорирует с предупреждением.
      ...(net.isIP(target) && !net.isIP(SMTP_HOST) ? { tls: { servername: SMTP_HOST } } : {}),
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    });

    try {
      await transporter.sendMail(envelope);
      lastGoodAddress = net.isIP(target) ? target : null;
      return "sent";
    } catch (err) {
      lastError = err;
      const code = (err as { code?: string }).code ?? "";

      // Соединение состоялось — повторять на другом адресе нельзя: письмо могло уйти
      if (!CONNECT_ERROR_CODES.has(code)) {
        console.error("[notifications] Не удалось отправить email:", err);
        return "failed";
      }

      // Запомненный адрес перестал отвечать — забываем, дальше запомнится рабочий
      if (lastGoodAddress === target) lastGoodAddress = null;
      console.warn(
        `[notifications] ${target} не отвечает (${code}) — пробую следующий адрес почтового сервера`
      );
    } finally {
      transporter.close();
    }
  }

  // Печатаем код и текст, а не объект ошибки целиком: при ошибке TLS nodemailer
  // прикладывает к ней весь сертификат, и журнал становится нечитаемым
  const { code, message: reason } = (lastError ?? {}) as { code?: string; message?: string };
  console.error(
    `[notifications] Не удалось отправить email: ни один адрес ${SMTP_HOST} не ответил ` +
      `(проверено: ${targets.join(", ")}; последняя ошибка: ${code ?? "нет кода"} — ${reason ?? "без описания"})`
  );
  return "failed";
}

/** Письмо администратору о новой заявке. Адрес получателя — из настроек, не из заявки. */
export async function sendBookingEmail(subject: string, text: string): Promise<boolean> {
  const to = process.env.ADMIN_EMAIL_TO?.trim();
  if (!to) {
    console.warn(
      "[notifications] ADMIN_EMAIL_TO не задан — уведомление администратору не отправляется"
    );
    return false;
  }
  return (await sendMail({ to, subject, text })) === "sent";
}
