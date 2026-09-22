import fs from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";
import { siteConfig } from "@/config/site.config";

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
 * Соединение не должно висеть вечно, если сервер не отвечает. Это предохранитель, а не
 * то время, которое ждёт гость: у него свой общий потолок (lib/notifications/index.ts),
 * и он короче — заявка не ждёт письма.
 */
const SMTP_TIMEOUT_MS = 20_000;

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
  // Гость отвечает на письмо — ответ должен прийти в отель, а не на служебный ящик отправки
  const replyTo = siteConfig.contact.email;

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

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT ?? 587),
      secure: Number(SMTP_PORT) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });

    await transporter.sendMail({
      from,
      replyTo,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return "sent";
  } catch (err) {
    console.error("[notifications] Не удалось отправить email:", err);
    return "failed";
  }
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
